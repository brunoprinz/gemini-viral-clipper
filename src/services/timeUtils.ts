import {
  CalloutCue,
  ClipSegment,
  ResolvedCalloutCue,
  ResolvedSubtitleCue,
  SubtitleCue,
} from '../types';

/**
 * Converts a time string (HH:MM:SS, HH:MM:SS.mmm, MM:SS, MM:SS.mmm, or SS) to seconds.
 */
export const parseTimeStringToSeconds = (timeInput: string | number): number => {
  if (typeof timeInput === 'number') {
    return Number.isFinite(timeInput) ? Math.max(0, timeInput) : 0;
  }
  if (!timeInput) return 0;

  const normalized = String(timeInput).trim().replace(',', '.');
  const parts = normalized.split(':').map((part) => parseFloat(part));

  if (parts.some((p) => Number.isNaN(p))) {
    return 0;
  }

  if (parts.length === 3) {
    return Math.max(0, parts[0] * 3600 + parts[1] * 60 + parts[2]);
  } else if (parts.length === 2) {
    return Math.max(0, parts[0] * 60 + parts[1]);
  } else if (parts.length === 1) {
    return Math.max(0, parts[0]);
  }

  return 0;
};

/**
 * Converts seconds to MM:SS or MM:SS.d format.
 */
export const formatSecondsToTime = (seconds: number, includeTenths = false): string => {
  const safe = Math.max(0, seconds);
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);

  const base =
    hours > 0
      ? `${hours.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}:${secs
          .toString()
          .padStart(2, '0')}`
      : `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;

  return includeTenths ? `${base}.${tenths}` : base;
};

/**
 * Converts seconds to SRT timestamp format (HH:MM:SS,mmm).
 */
export const formatSecondsToSrtTime = (seconds: number): string => {
  const safe = Math.max(0, seconds);
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);

  return `${hours.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}:${secs
    .toString()
    .padStart(2, '0')},${Math.min(999, ms).toString().padStart(3, '0')}`;
};

/**
 * Resolves a clip's subtitle cues into absolute video timeline seconds,
 * automatically handling whether Gemini emitted timestamps relative to the clip start
 * or absolute to the full video timeline.
 */
export const resolveClipSubtitles = (
  clip: ClipSegment
): { cues: ResolvedSubtitleCue[]; detectedMode: 'absolute' | 'relative' } => {
  const rawCues = clip.subtitles || [];
  if (rawCues.length === 0) {
    return { cues: [], detectedMode: 'absolute' };
  }

  const clipStart = parseTimeStringToSeconds(clip.start);
  const clipEnd = parseTimeStringToSeconds(clip.end);
  const clipDuration = Math.max(0.5, clipEnd - clipStart);

  const parsed = rawCues
    .map((cue: SubtitleCue) => ({
      startSec: parseTimeStringToSeconds(cue.start),
      endSec: parseTimeStringToSeconds(cue.end),
      text: (cue.text || '').trim(),
    }))
    .filter((cue) => cue.text.length > 0 && cue.endSec > cue.startSec);

  if (parsed.length === 0) {
    return { cues: [], detectedMode: 'absolute' };
  }

  let mode: 'absolute' | 'relative' = 'absolute';
  const explicitMode = clip.subtitleTimingMode || 'auto';

  if (explicitMode === 'relative') {
    mode = 'relative';
  } else if (explicitMode === 'absolute') {
    mode = 'absolute';
  } else {
    // Auto-detect: if clip starts after 3s, and all cues end within clipDuration + 2s
    // while starting before clipStart - 2s, treat them as relative to clipStart.
    const minStart = Math.min(...parsed.map((c) => c.startSec));
    const maxEnd = Math.max(...parsed.map((c) => c.endSec));
    if (clipStart >= 3 && minStart < clipStart - 2 && maxEnd <= clipDuration + 2.5) {
      mode = 'relative';
    }
  }

  const offset = mode === 'relative' ? clipStart : 0;
  const cues = parsed
    .map((c) => ({
      startSec: c.startSec + offset,
      endSec: c.endSec + offset,
      text: c.text,
    }))
    .sort((a, b) => a.startSec - b.startSec);

  return { cues, detectedMode: mode };
};

/**
 * Generates an .srt file string for a clip (timestamps relative to the exported clip start = 00:00:00,000).
 */
export const generateSrtForClip = (clip: ClipSegment): string => {
  const clipStart = parseTimeStringToSeconds(clip.start);
  const clipEnd = parseTimeStringToSeconds(clip.end);
  const { cues } = resolveClipSubtitles(clip);

  const inRange = cues.filter((c) => c.endSec > clipStart && c.startSec < clipEnd);

  return inRange
    .map((cue, idx) => {
      const relStart = Math.max(0, cue.startSec - clipStart);
      const relEnd = Math.max(relStart + 0.2, Math.min(clipEnd - clipStart, cue.endSec - clipStart));
      return `${idx + 1}\n${formatSecondsToSrtTime(relStart)} --> ${formatSecondsToSrtTime(relEnd)}\n${cue.text}\n`;
    })
    .join('\n');
};

/**
 * Resolves a clip's top-left viral callouts into absolute video timeline seconds.
 */
export const resolveClipCallouts = (
  clip: ClipSegment
): { cues: ResolvedCalloutCue[]; detectedMode: 'absolute' | 'relative' } => {
  const rawCues = clip.callouts || [];
  if (rawCues.length === 0) {
    return { cues: [], detectedMode: 'absolute' };
  }

  const clipStart = parseTimeStringToSeconds(clip.start);
  const clipEnd = parseTimeStringToSeconds(clip.end);
  const clipDuration = Math.max(0.5, clipEnd - clipStart);

  const parsed = rawCues
    .map((cue: CalloutCue) => ({
      startSec: parseTimeStringToSeconds(cue.start),
      endSec: parseTimeStringToSeconds(cue.end),
      text: (cue.text || '').trim(),
      emoji: (cue.emoji || '').trim() || undefined,
    }))
    .filter((cue) => (cue.text.length > 0 || Boolean(cue.emoji)) && cue.endSec > cue.startSec);

  if (parsed.length === 0) {
    return { cues: [], detectedMode: 'absolute' };
  }

  let mode: 'absolute' | 'relative' = 'absolute';
  const explicitMode = clip.subtitleTimingMode || 'auto';

  if (explicitMode === 'relative') {
    mode = 'relative';
  } else if (explicitMode === 'absolute') {
    mode = 'absolute';
  } else {
    const minStart = Math.min(...parsed.map((c) => c.startSec));
    const maxEnd = Math.max(...parsed.map((c) => c.endSec));
    if (clipStart >= 3 && minStart < clipStart - 2 && maxEnd <= clipDuration + 2.5) {
      mode = 'relative';
    }
  }

  const offset = mode === 'relative' ? clipStart : 0;
  const cues = parsed
    .map((c) => ({
      startSec: c.startSec + offset,
      endSec: c.endSec + offset,
      text: c.text,
      emoji: c.emoji,
    }))
    .sort((a, b) => a.startSec - b.startSec);

  return { cues, detectedMode: mode };
};

