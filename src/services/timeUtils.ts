import { SubtitleCue } from '../types';

/**
 * Converts a time string (HH:MM:SS, MM:SS, or SS) to seconds.
 */
export const parseTimeStringToSeconds = (timeString: string): number => {
  if (!timeString) return 0;

  const cleaned = timeString.trim().replace(',', '.');
  const parts = cleaned.split(':').map((part) => parseFloat(part));

  if (parts.some((n) => Number.isNaN(n))) return 0;

  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  } else if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  } else if (parts.length === 1) {
    return parts[0];
  }

  return 0;
};

/**
 * Converts seconds to MM:SS format.
 */
export const formatSecondsToTime = (seconds: number): string => {
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
};

/**
 * Converts seconds to MM:SS.d format for subtitle timing editor.
 */
export const formatSecondsToPreciseTime = (seconds: number): string => {
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  const secs = (safe % 60).toFixed(1).padStart(4, '0');
  return `${mins.toString().padStart(2, '0')}:${secs}`;
};

/**
 * Converts seconds to SRT timestamp format (HH:MM:SS,mmm).
 */
export const formatSecondsToSrtTime = (seconds: number): string => {
  const safe = Math.max(0, seconds);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);

  return `${hrs.toString().padStart(2, '0')}:${mins
    .toString()
    .padStart(2, '0')}:${secs.toString().padStart(2, '0')},${ms
    .toString()
    .padStart(3, '0')}`;
};

/**
 * Generates standard .SRT subtitle file content from cues.
 */
export const generateSrtContent = (cues: SubtitleCue[]): string => {
  if (!cues || cues.length === 0) return '';
  return cues
    .map((cue, index) => {
      const startStr = formatSecondsToSrtTime(cue.start);
      const endStr = formatSecondsToSrtTime(Math.max(cue.end, cue.start + 0.2));
      return `${index + 1}\n${startStr} --> ${endStr}\n${cue.text.trim()}\n`;
    })
    .join('\n');
};
