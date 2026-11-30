import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import {
  AspectRatioMode,
  DEFAULT_SUBTITLE_STYLE,
  SubtitleCue,
  SubtitleStyleConfig,
  VerticalFramingMode,
} from '../types';
import { drawSubtitleOverlay, drawVideoFrameToCanvas } from './subtitleRenderer';

// Type declarations for WebCodecs AudioEncoder / AudioData where TS DOM lib lacks them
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

export interface ExportOptions {
  sourceFile: File;
  startTime: number;
  endTime: number;
  aspectRatio?: AspectRatioMode;
  framingMode?: VerticalFramingMode;
  cropX?: number;
  cues?: SubtitleCue[];
  subtitleStyle?: SubtitleStyleConfig;
  onProgress: (progress: number) => void;
}

const resolveVideoEncoderConfig = async (
  targetWidth: number,
  targetHeight: number,
  fps: number,
  bitrate: number
): Promise<{ codec: string; width: number; height: number; bitrate: number }> => {
  const codecsToTry = ['avc1.4d002a', 'avc1.420028', 'avc1.42001f'];

  if (typeof VideoEncoder !== 'undefined' && typeof VideoEncoder.isConfigSupported === 'function') {
    for (const codec of codecsToTry) {
      try {
        const support = await VideoEncoder.isConfigSupported({
          codec,
          width: targetWidth,
          height: targetHeight,
          bitrate,
          framerate: fps,
        });
        if (support.supported) {
          return { codec, width: targetWidth, height: targetHeight, bitrate };
        }
      } catch {
        // Try next codec profile
      }
    }

    // Fallback to 720p vertical if 1080x1920 isn't supported by hardware encoder
    if (targetWidth === 1080 && targetHeight === 1920) {
      for (const codec of codecsToTry) {
        try {
          const support = await VideoEncoder.isConfigSupported({
            codec,
            width: 720,
            height: 1280,
            bitrate: 3_500_000,
            framerate: fps,
          });
          if (support.supported) {
            return { codec, width: 720, height: 1280, bitrate: 3_500_000 };
          }
        } catch {
          // Try next
        }
      }
    }
  }

  return {
    codec: targetWidth * targetHeight > 1280 * 720 ? 'avc1.420028' : 'avc1.42001f',
    width: targetWidth,
    height: targetHeight,
    bitrate,
  };
};

export const exportClip = async ({
  sourceFile,
  startTime,
  endTime,
  aspectRatio = '9:16',
  framingMode = 'crop',
  cropX = 50,
  cues = [],
  subtitleStyle = DEFAULT_SUBTITLE_STYLE,
  onProgress,
}: ExportOptions): Promise<Blob> => {
  if (typeof VideoEncoder === 'undefined') {
    throw new Error(
      'Seu navegador não suporta WebCodecs (VideoEncoder). Use Chrome, Edge ou Brave atualizado, ou utilize a exportação via Google Colab.'
    );
  }

  // 1. Setup Video Element for Frame Extraction
  const tempVideo = document.createElement('video');
  const videoObjectUrl = URL.createObjectURL(sourceFile);
  tempVideo.src = videoObjectUrl;
  tempVideo.muted = true;
  tempVideo.playsInline = true;
  tempVideo.crossOrigin = 'anonymous';
  tempVideo.preload = 'auto';

  await new Promise<void>((resolve, reject) => {
    tempVideo.onloadedmetadata = () => resolve();
    tempVideo.onerror = () => reject(new Error('Falha ao carregar os metadados do vídeo.'));
  });

  const srcWidth = tempVideo.videoWidth;
  const srcHeight = tempVideo.videoHeight;
  const videoDuration = tempVideo.duration;
  const FPS = 30;

  // Determine target export resolution
  let desiredWidth: number;
  let desiredHeight: number;
  let desiredBitrate: number;

  if (aspectRatio === '9:16') {
    desiredWidth = 1080;
    desiredHeight = 1920;
    desiredBitrate = 5_000_000;
  } else {
    desiredWidth = srcWidth % 2 === 0 ? srcWidth : srcWidth - 1;
    desiredHeight = srcHeight % 2 === 0 ? srcHeight : srcHeight - 1;
    desiredBitrate = 3_500_000;
  }

  if (desiredWidth <= 0 || desiredHeight <= 0) {
    throw new Error('Dimensões de vídeo inválidas.');
  }

  const clampedStart = Math.max(0, Math.min(startTime, Math.max(0, videoDuration - 0.5)));
  const clampedEnd = Math.min(endTime, videoDuration);
  const requestedDuration = clampedEnd - clampedStart;
  if (requestedDuration <= 0) {
    throw new Error('Duração de corte inválida (tempo final deve ser maior que o inicial).');
  }

  const encoderConfig = await resolveVideoEncoderConfig(
    desiredWidth,
    desiredHeight,
    FPS,
    desiredBitrate
  );
  const displayWidth = encoderConfig.width;
  const displayHeight = encoderConfig.height;

  // Add 15 frames (0.5s) of end padding so players never cut off the final phrase
  const paddingFrames = 15;
  const contentFrames = Math.ceil(requestedDuration * FPS);
  const totalFrames = contentFrames + paddingFrames;

  const canvas = document.createElement('canvas');
  canvas.width = displayWidth;
  canvas.height = displayHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Falha ao criar contexto de renderização Canvas.');

  // 2. Muxer Setup
  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: 'avc', width: displayWidth, height: displayHeight },
    audio: { codec: 'aac', numberOfChannels: 2, sampleRate: 44100 },
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
  });

  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => console.error('Video Encoder error:', e),
  });

  videoEncoder.configure({
    codec: encoderConfig.codec,
    width: displayWidth,
    height: displayHeight,
    bitrate: encoderConfig.bitrate,
    framerate: FPS,
    latencyMode: 'quality',
  });

  // 3. Process Video Frames (with 9:16 framing + burned-in subtitles)
  let frameIndex = 0;

  const extractFrame = async (absTime: number, relTime: number): Promise<VideoFrame> => {
    const seekTime = Math.min(absTime, videoDuration);

    return new Promise((resolve) => {
      if (absTime > clampedEnd || absTime > videoDuration) {
        // Padding zone: keep last rendered video frame, still render subtitle if active
        const timestamp = Math.round(frameIndex * (1e6 / FPS));
        const frame = new VideoFrame(canvas, { timestamp });
        resolve(frame);
        return;
      }

      const drawAndResolve = () => {
        try {
          if (tempVideo.readyState >= 2) {
            drawVideoFrameToCanvas(
              ctx,
              tempVideo,
              displayWidth,
              displayHeight,
              aspectRatio,
              framingMode,
              cropX
            );
          } else if (frameIndex === 0) {
            ctx.fillStyle = '#05070B';
            ctx.fillRect(0, 0, displayWidth, displayHeight);
          }

          // Burn-in real-time synchronized subtitles
          drawSubtitleOverlay(
            ctx,
            cues,
            relTime,
            displayWidth,
            displayHeight,
            subtitleStyle
          );

          const timestamp = Math.round(frameIndex * (1e6 / FPS));
          const frame = new VideoFrame(canvas, { timestamp });
          resolve(frame);
        } catch (e) {
          console.error('Frame capture failed', e);
          const timestamp = Math.round(frameIndex * (1e6 / FPS));
          ctx.fillStyle = '#05070B';
          ctx.fillRect(0, 0, displayWidth, displayHeight);
          resolve(new VideoFrame(canvas, { timestamp }));
        }
      };

      let isResolved = false;
      const resolveSeek = () => {
        if (isResolved) return;
        isResolved = true;
        tempVideo.removeEventListener('seeked', onSeeked);
      };

      const onSeeked = () => {
        resolveSeek();
        drawAndResolve();
      };

      tempVideo.addEventListener('seeked', onSeeked, { once: true });

      if ('requestVideoFrameCallback' in tempVideo) {
        (tempVideo as HTMLVideoElement & {
          requestVideoFrameCallback: (cb: () => void) => void;
        }).requestVideoFrameCallback(() => {
          resolveSeek();
          drawAndResolve();
        });
      }

      tempVideo.currentTime = seekTime;

      setTimeout(() => {
        if (!isResolved) {
          resolveSeek();
          drawAndResolve();
        }
      }, 1000);
    });
  };

  // Pre-seek
  tempVideo.currentTime = clampedStart;
  await new Promise((r) => setTimeout(r, 350));

  for (let i = 0; i < totalFrames; i++) {
    frameIndex = i;
    const relTime = i / FPS;
    const absTime = clampedStart + relTime;

    if (i % 5 === 0) await new Promise((r) => setTimeout(r, 0));

    const progressPercent = Math.min(80, Math.round((i / contentFrames) * 80));
    onProgress(progressPercent);

    const frame = await extractFrame(absTime, relTime);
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
    source.start(0, clampedStart, totalExportDuration);

    const renderedBuffer = await offlineCtx.startRendering();

    const audioEncoder = new AudioEncoder({
      output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
      error: (e) => console.error('Audio encoder error:', e),
    });

    audioEncoder.configure({
      codec: 'mp4a.40.2',
      numberOfChannels: 2,
      sampleRate: targetSampleRate,
      bitrate: 128_000,
    });

    const samples = renderedBuffer.length;
    const chunkDuration = 0.5;
    const chunkSamples = Math.floor(targetSampleRate * chunkDuration);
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
        format: 'f32',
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
    console.warn('Áudio não encontrado ou falhou ao decodificar:', e);
  }

  onProgress(100);
  await new Promise((r) => setTimeout(r, 150));

  muxer.finalize();

  URL.revokeObjectURL(videoObjectUrl);
  tempVideo.remove();
  canvas.remove();

  return new Blob([muxer.target.buffer], { type: 'video/mp4' });
};
