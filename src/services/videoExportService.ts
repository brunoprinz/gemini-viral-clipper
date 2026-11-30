import * as Mp4Muxer from "mp4-muxer";
import { ExportSettings, ResolvedSubtitleCue } from "../types";
import {
  drawSubtitleOverlay,
  getTargetDimensions,
  renderVideoFrameToCanvas,
} from "./subtitleRenderer";

declare class AudioEncoder {
  constructor(init: {
    output: (chunk: any, meta?: any) => void;
    error: (e: any) => void;
  });
  configure(config: {
    codec: string;
    sampleRate: number;
    numberOfChannels: number;
    bitrate?: number;
  }): void;
  encode(data: any): void;
  flush(): Promise<void>;
  close(): void;
}

declare class AudioData {
  constructor(init: {
    format: string;
    sampleRate: number;
    numberOfFrames: number;
    numberOfChannels: number;
    timestamp: number;
    data: BufferSource;
  });
  close(): void;
}

interface ExportOptions {
  sourceFile: File;
  startTime: number;
  endTime: number;
  exportSettings: ExportSettings;
  subtitles: ResolvedSubtitleCue[];
  onProgress: (progress: number) => void;
}

const selectSupportedVideoCodec = async (
  width: number,
  height: number,
  bitrate: number,
  framerate: number
): Promise<string> => {
  // Higher resolutions (like 1080x1920) require H.264 Level 4.0 / 4.2 (avc1.*.2a),
  // whereas 720x1280 works on Level 3.1+ (avc1.*.1f).
  const candidates = [
    "avc1.4d002a", // Main Profile Level 4.2
    "avc1.42002a", // Baseline Profile Level 4.2
    "avc1.64002a", // High Profile Level 4.2
    "avc1.4d0028", // Main Profile Level 4.0
    "avc1.42001f", // Baseline Profile Level 3.1
  ];

  if (typeof VideoEncoder !== "undefined" && typeof VideoEncoder.isConfigSupported === "function") {
    for (const codec of candidates) {
      try {
        const support = await VideoEncoder.isConfigSupported({
          codec,
          width,
          height,
          bitrate,
          framerate,
        });
        if (support.supported) {
          return codec;
        }
      } catch {
        // Try next codec candidate
      }
    }
  }

  return width * height > 1280 * 720 ? "avc1.4d002a" : "avc1.42001f";
};

export const exportClip = async ({
  sourceFile,
  startTime,
  endTime,
  exportSettings,
  subtitles,
  onProgress,
}: ExportOptions): Promise<Blob> => {
  if (typeof VideoEncoder === "undefined" || typeof VideoFrame === "undefined") {
    throw new Error(
      "Seu navegador não suporta WebCodecs (VideoEncoder). Use Chrome, Edge ou Opera atualizado."
    );
  }

  // 1. Setup Video Element for Frame Extraction
  const tempVideo = document.createElement("video");
  const objectUrl = URL.createObjectURL(sourceFile);
  tempVideo.src = objectUrl;
  tempVideo.muted = true;
  tempVideo.playsInline = true;
  tempVideo.crossOrigin = "anonymous";
  tempVideo.preload = "auto";

  await new Promise<void>((resolve, reject) => {
    tempVideo.onloadedmetadata = () => resolve();
    tempVideo.onerror = () => reject(new Error("Falha ao carregar metadados do vídeo."));
  });

  const srcWidth = tempVideo.videoWidth;
  const srcHeight = tempVideo.videoHeight;
  const videoDuration = tempVideo.duration;
  const FPS = 30;

  if (srcWidth === 0 || srcHeight === 0) {
    URL.revokeObjectURL(objectUrl);
    throw new Error("Dimensões de vídeo inválidas.");
  }

  const { width: displayWidth, height: displayHeight } = getTargetDimensions(
    srcWidth,
    srcHeight,
    exportSettings
  );
  const requestedDuration = Math.max(0.2, Math.min(endTime, videoDuration) - startTime);

  if (requestedDuration <= 0) {
    URL.revokeObjectURL(objectUrl);
    throw new Error("Duração do corte inválida. Verifique os tempos de início e fim.");
  }

  // Add 15 frames (0.5s) padding at end so players don't clip the final spoken frame
  const paddingFrames = 15;
  const contentFrames = Math.ceil(requestedDuration * FPS);
  const totalFrames = contentFrames + paddingFrames;

  const canvas = document.createElement("canvas");
  canvas.width = displayWidth;
  canvas.height = displayHeight;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    URL.revokeObjectURL(objectUrl);
    throw new Error("Falha ao inicializar contexto Canvas 2D.");
  }

  const bitrate = displayWidth * displayHeight > 1280 * 720 ? 4_500_000 : 2_600_000;
  const selectedCodec = await selectSupportedVideoCodec(
    displayWidth,
    displayHeight,
    bitrate,
    FPS
  );

  // 2. Muxer Setup
  const muxer = new Mp4Muxer.Muxer({
    target: new Mp4Muxer.ArrayBufferTarget(),
    video: { codec: "avc", width: displayWidth, height: displayHeight },
    audio: { codec: "aac", numberOfChannels: 2, sampleRate: 44100 },
    fastStart: "in-memory",
    firstTimestampBehavior: "offset",
  });

  let encoderError: Error | null = null;
  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => {
      console.error("Video Encoder error:", e);
      encoderError = e instanceof Error ? e : new Error("Erro no codificador de vídeo.");
    },
  });

  videoEncoder.configure({
    codec: selectedCodec,
    width: displayWidth,
    height: displayHeight,
    bitrate,
    framerate: FPS,
    latencyMode: "quality",
  });

  // 3. Process Video Frames
  let frameIndex = 0;

  const extractFrame = async (time: number): Promise<VideoFrame> => {
    const seekTime = Math.min(time, videoDuration);

    return new Promise((resolve) => {
      if (time > endTime || time > videoDuration) {
        const timestamp = Math.round(frameIndex * (1e6 / FPS));
        resolve(new VideoFrame(canvas, { timestamp }));
        return;
      }

      const drawAndResolve = () => {
        try {
          if (tempVideo.readyState >= 2) {
            renderVideoFrameToCanvas(
              ctx,
              tempVideo,
              displayWidth,
              displayHeight,
              exportSettings
            );
            drawSubtitleOverlay(
              ctx,
              displayWidth,
              displayHeight,
              time,
              subtitles,
              exportSettings.subtitles
            );
          } else if (frameIndex === 0) {
            ctx.fillStyle = "#000000";
            ctx.fillRect(0, 0, displayWidth, displayHeight);
          }
          const timestamp = Math.round(frameIndex * (1e6 / FPS));
          resolve(new VideoFrame(canvas, { timestamp }));
        } catch (e) {
          console.error("Frame capture failed", e);
          const timestamp = Math.round(frameIndex * (1e6 / FPS));
          ctx.fillStyle = "#000000";
          ctx.fillRect(0, 0, displayWidth, displayHeight);
          resolve(new VideoFrame(canvas, { timestamp }));
        }
      };

      let isResolved = false;
      const onSeeked = () => {
        if (isResolved) return;
        isResolved = true;
        tempVideo.removeEventListener("seeked", onSeeked);
        drawAndResolve();
      };

      tempVideo.addEventListener("seeked", onSeeked, { once: true });
      tempVideo.currentTime = seekTime;

      setTimeout(() => {
        if (!isResolved) {
          isResolved = true;
          tempVideo.removeEventListener("seeked", onSeeked);
          drawAndResolve();
        }
      }, 900);
    });
  };

  // Pre-seek initial frame
  tempVideo.currentTime = startTime;
  await new Promise((r) => setTimeout(r, 350));

  for (let i = 0; i < totalFrames; i++) {
    if (encoderError) throw encoderError;
    frameIndex = i;
    const time = startTime + i / FPS;

    if (i % 5 === 0) await new Promise((r) => setTimeout(r, 0));

    const progressPercent = Math.min(82, Math.round((i / contentFrames) * 82));
    onProgress(progressPercent);

    const frame = await extractFrame(time);
    const keyFrame = i % 30 === 0 || i === totalFrames - 1;
    videoEncoder.encode(frame, { keyFrame });
    frame.close();
  }

  await videoEncoder.flush();
  videoEncoder.close();

  const totalExportDuration = totalFrames / FPS;

  // 4. Process Audio
  try {
    onProgress(85);
    const audioContext = new AudioContext();
    const fileBuffer = await sourceFile.arrayBuffer();
    const audioBuffer = await audioContext.decodeAudioData(fileBuffer);
    const targetSampleRate = 44100;

    const offlineCtx = new OfflineAudioContext(
      2,
      Math.ceil(totalExportDuration * targetSampleRate),
      targetSampleRate
    );

    const source = offlineCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(offlineCtx.destination);
    source.start(0, startTime, totalExportDuration);

    const renderedBuffer = await offlineCtx.startRendering();

    const audioEncoder = new AudioEncoder({
      output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
      error: (e) => console.error("Audio error:", e),
    });

    audioEncoder.configure({
      codec: "mp4a.40.2",
      numberOfChannels: 2,
      sampleRate: targetSampleRate,
      bitrate: 128_000,
    });

    const samples = renderedBuffer.length;
    const chunkSamples = Math.floor(targetSampleRate * 0.5);
    const leftChannel = renderedBuffer.getChannelData(0);
    const rightChannel =
      renderedBuffer.numberOfChannels > 1
        ? renderedBuffer.getChannelData(1)
        : leftChannel;

    for (let i = 0; i < samples; i += chunkSamples) {
      if (i % (chunkSamples * 2) === 0) {
        onProgress(85 + Math.round((i / samples) * 14));
        await new Promise((r) => setTimeout(r, 0));
      }

      const remaining = Math.min(chunkSamples, samples - i);
      const data = new Float32Array(remaining * 2);

      for (let j = 0; j < remaining; j++) {
        data[j * 2] = leftChannel[i + j];
        data[j * 2 + 1] = rightChannel[i + j];
      }

      const audioData = new AudioData({
        format: "f32",
        sampleRate: targetSampleRate,
        numberOfFrames: remaining,
        numberOfChannels: 2,
        timestamp: Math.round((i / targetSampleRate) * 1e6),
        data,
      });

      audioEncoder.encode(audioData);
      audioData.close();
    }

    await audioEncoder.flush();
    audioEncoder.close();
    await audioContext.close();
  } catch (e) {
    console.warn("Audio processing skipped or failed:", e);
  }

  onProgress(100);
  await new Promise((r) => setTimeout(r, 150));

  muxer.finalize();

  URL.revokeObjectURL(objectUrl);
  tempVideo.remove();
  canvas.remove();

  return new Blob([muxer.target.buffer], { type: "video/mp4" });
};
