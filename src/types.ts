export interface SubtitleCue {
  start: string; // Format "MM:SS", "MM:SS.mmm", or "HH:MM:SS.mmm"
  end: string;
  text: string;
}

export interface ResolvedSubtitleCue {
  startSec: number;
  endSec: number;
  text: string;
}

export interface CalloutCue {
  start: string;
  end: string;
  text: string;
  emoji?: string;
}

export interface ResolvedCalloutCue {
  startSec: number;
  endSec: number;
  text: string;
  emoji?: string;
}

export interface ClipSegment {
  title: string;
  start: string; // Format "MM:SS" or "HH:MM:SS"
  end: string;   // Format "MM:SS" or "HH:MM:SS"
  description: string;
  subtitles?: SubtitleCue[];
  callouts?: CalloutCue[];
  subtitleTimingMode?: 'auto' | 'absolute' | 'relative';
}

export interface ProcessingStatus {
  isProcessing: boolean;
  progress: number; // 0 to 100
  currentTask: string;
  error?: string;
}

export interface VideoMetadata {
  duration: number;
  width: number;
  height: number;
  name: string;
}

export type AspectRatioMode = '9:16' | '16:9';
export type VerticalCropMode = 'cover' | 'blur-fit' | 'letterbox';
export type SubtitleStylePreset = 'viral' | 'boxed' | 'classic';
export type SubtitlePosition = 'bottom' | 'lower-third' | 'center';
export type SubtitleFontSize = 'sm' | 'md' | 'lg';
export type SubtitleMaxLines = 0 | 4 | 6;
export type ExportResolution = '720p' | '1080p';
export type CalloutStylePreset = 'amber' | 'dark' | 'alert';

export interface SubtitleSettings {
  enabled: boolean;
  style: SubtitleStylePreset;
  position: SubtitlePosition;
  fontSize: SubtitleFontSize;
  maxLines: SubtitleMaxLines;
  highlightWords: boolean;
}

export interface CalloutSettings {
  enabled: boolean;
  style: CalloutStylePreset;
  fontSize: SubtitleFontSize;
}

export interface ExportSettings {
  aspectRatio: AspectRatioMode;
  resolution: ExportResolution;
  cropMode: VerticalCropMode;
  panX: number; // -1 (left) to 1 (right), 0 = center
  subtitles: SubtitleSettings;
  callouts: CalloutSettings;
}
