export type AspectRatioMode = '9:16' | '16:9';

export type VerticalFramingMode = 'crop' | 'blur-fit';

export type SubtitleStylePreset = 'viral-bold' | 'clean-box' | 'minimal';

export type SubtitlePosition = 'top' | 'middle' | 'bottom' | 'lower' | 'lowest';

export type SubtitleFontSize = 'xxs' | 'xs' | 'sm' | 'md' | 'lg';

export interface SubtitleCue {
  id: string;
  start: number; // Seconds relative to clip start (0.00 ...)
  end: number;   // Seconds relative to clip start
  text: string;
}

export interface SubtitleStyleConfig {
  enabled: boolean;
  preset: SubtitleStylePreset;
  position: SubtitlePosition;
  fontSize: SubtitleFontSize;
  highlightColor: string;
  uppercase: boolean;
}

export interface ClipSegment {
  id?: string;
  title: string;
  start: string; // Format "MM:SS" or "HH:MM:SS"
  end: string;   // Format "MM:SS" or "HH:MM:SS"
  description: string;
  aspectRatio?: AspectRatioMode;
  framingMode?: VerticalFramingMode;
  cropX?: number; // 0 (left) to 100 (right), default 50 (center)
  cues?: SubtitleCue[];
  subtitleSource?: 'video' | 'youtube' | 'manual';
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

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyleConfig = {
  enabled: true,
  preset: 'viral-bold',
  position: 'lower',
  fontSize: 'sm',
  highlightColor: '#FACC15',
  uppercase: true,
};
