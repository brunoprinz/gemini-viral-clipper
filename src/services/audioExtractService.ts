/**
 * Extracts a compact 16kHz Mono 16-bit PCM WAV segment from a local video File
 * and encodes it as base64 so Gemini can transcribe it accurately without
 * uploading the full multi-hundred-MB video file.
 */
const encodeWavFromFloat32 = (samples: Float32Array, sampleRate: number): ArrayBuffer => {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true);  // PCM format
  view.setUint16(22, 1, true);  // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate
  view.setUint16(32, 2, true);  // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeString(36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return buffer;
};

const arrayBufferToBase64 = (buffer: ArrayBuffer): string => {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
};

export const extractClipAudioWavBase64 = async (
  sourceFile: File,
  startTime: number,
  endTime: number
): Promise<{ base64: string; mimeType: string; duration: number }> => {
  const duration = Math.max(0.5, endTime - startTime);
  const targetSampleRate = 16000;

  const audioContext = new AudioContext();
  try {
    const fileBuffer = await sourceFile.arrayBuffer();
    const decoded = await audioContext.decodeAudioData(fileBuffer);

    const safeStart = Math.max(0, Math.min(startTime, decoded.duration));
    const safeDuration = Math.max(0.5, Math.min(duration, decoded.duration - safeStart));
    const frameCount = Math.ceil(safeDuration * targetSampleRate);

    const offlineCtx = new OfflineAudioContext(1, frameCount, targetSampleRate);
    const source = offlineCtx.createBufferSource();
    source.buffer = decoded;
    source.connect(offlineCtx.destination);
    source.start(0, safeStart, safeDuration);

    const rendered = await offlineCtx.startRendering();
    const monoSamples = rendered.getChannelData(0);
    const wavBuffer = encodeWavFromFloat32(monoSamples, targetSampleRate);

    return {
      base64: arrayBufferToBase64(wavBuffer),
      mimeType: 'audio/wav',
      duration: safeDuration,
    };
  } finally {
    await audioContext.close();
  }
};

/**
 * Samples representative JPEG keyframes from [startTime, endTime] so Gemini
 * can visually observe the scene, speaker, and on-screen text while transcribing.
 */
export const extractClipKeyframesBase64 = async (
  sourceFile: File,
  startTime: number,
  endTime: number,
  maxFrames = 6
): Promise<Array<{ timestampSec: number; base64: string; mimeType: string }>> => {
  const video = document.createElement('video');
  const url = URL.createObjectURL(sourceFile);
  video.src = url;
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error('Falha ao carregar metadados do vídeo'));
    });

    const duration = Math.max(0.5, Math.min(endTime, video.duration) - startTime);
    const count = Math.max(1, Math.min(maxFrames, Math.ceil(duration / 4)));
    const targetWidth = 360;
    const scale = targetWidth / (video.videoWidth || 360);
    const targetHeight = Math.max(180, Math.round((video.videoHeight || 202) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return [];

    const frames: Array<{ timestampSec: number; base64: string; mimeType: string }> = [];

    for (let i = 0; i < count; i++) {
      const relTime = count === 1 ? duration * 0.5 : (i / (count - 1)) * Math.max(0.1, duration - 0.2);
      const absTime = Math.min(video.duration - 0.05, startTime + relTime);

      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve();
        };
        video.addEventListener('seeked', finish, { once: true });
        setTimeout(finish, 800);
        video.currentTime = absTime;
      });

      ctx.drawImage(video, 0, 0, targetWidth, targetHeight);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
      const base64 = dataUrl.split(',')[1];
      if (base64) {
        frames.push({
          timestampSec: Number(relTime.toFixed(2)),
          base64,
          mimeType: 'image/jpeg',
        });
      }
    }

    canvas.remove();
    return frames;
  } finally {
    URL.revokeObjectURL(url);
    video.remove();
  }
};
