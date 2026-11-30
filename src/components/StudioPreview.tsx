import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Smartphone,
  Monitor,
  Sliders,
  Subtitles,
  MessageSquareQuote,
} from 'lucide-react';
import {
  CalloutStylePreset,
  ClipSegment,
  ExportSettings,
  SubtitlePosition,
  SubtitleStylePreset,
  VerticalCropMode,
} from '../types';
import {
  formatSecondsToTime,
  parseTimeStringToSeconds,
  resolveClipCallouts,
  resolveClipSubtitles,
} from '../services/timeUtils';
import {
  drawCalloutOverlay,
  drawSubtitleOverlay,
  renderVideoFrameToCanvas,
} from '../services/subtitleRenderer';

interface StudioPreviewProps {
  videoUrl: string | null;
  selectedClip: ClipSegment | null;
  exportSettings: ExportSettings;
  onChangeSettings: (next: ExportSettings) => void;
}

export const StudioPreview: React.FC<StudioPreviewProps> = ({
  videoUrl,
  selectedClip,
  exportSettings,
  onChangeSettings,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);

  const clipStart = useMemo(
    () => (selectedClip ? parseTimeStringToSeconds(selectedClip.start) : 0),
    [selectedClip]
  );
  const clipEnd = useMemo(
    () => (selectedClip ? parseTimeStringToSeconds(selectedClip.end) : 15),
    [selectedClip]
  );
  const clipDuration = Math.max(0.5, clipEnd - clipStart);

  const { cues } = useMemo(
    () =>
      selectedClip
        ? resolveClipSubtitles(selectedClip)
        : { cues: [], detectedMode: 'absolute' as const },
    [selectedClip]
  );

  const { cues: calloutCues } = useMemo(
    () =>
      selectedClip
        ? resolveClipCallouts(selectedClip)
        : { cues: [], detectedMode: 'absolute' as const },
    [selectedClip]
  );

  // Sync video position when clip changes
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !videoUrl) return;
    setIsPlaying(false);
    video.pause();
    video.currentTime = clipStart;
    setCurrentTime(clipStart);
  }, [selectedClip, clipStart, videoUrl]);

  // Draw frame loop onto Canvas (WYSIWYG 9:16/16:9 + Subtitles + Top-Left Callout)
  useEffect(() => {
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const previewWidth = exportSettings.aspectRatio === '9:16' ? 360 : 480;
    const previewHeight = exportSettings.aspectRatio === '9:16' ? 640 : 270;
    if (canvas.width !== previewWidth || canvas.height !== previewHeight) {
      canvas.width = previewWidth;
      canvas.height = previewHeight;
    }

    const renderFrame = () => {
      if (video && videoUrl && video.readyState >= 2) {
        const t = video.currentTime;
        setCurrentTime(t);

        if (isPlaying && t >= clipEnd) {
          video.currentTime = clipStart;
        }

        renderVideoFrameToCanvas(
          ctx,
          video,
          previewWidth,
          previewHeight,
          exportSettings
        );
        drawSubtitleOverlay(
          ctx,
          previewWidth,
          previewHeight,
          t,
          cues,
          exportSettings.subtitles
        );
        drawCalloutOverlay(
          ctx,
          previewWidth,
          previewHeight,
          t,
          calloutCues,
          exportSettings.callouts
        );
      } else {
        ctx.fillStyle = '#091024';
        ctx.fillRect(0, 0, previewWidth, previewHeight);
        ctx.fillStyle = '#E2E8F0';
        ctx.font = '500 13px "DM Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(
          videoUrl ? 'Carregando prévia...' : 'Prévia das legendas e ganchos',
          previewWidth / 2,
          previewHeight / 2 - 12
        );
        drawSubtitleOverlay(
          ctx,
          previewWidth,
          previewHeight,
          cues.length > 0 ? cues[0].startSec + 0.05 : 0,
          cues,
          exportSettings.subtitles
        );
        drawCalloutOverlay(
          ctx,
          previewWidth,
          previewHeight,
          calloutCues.length > 0 ? calloutCues[0].startSec + 0.05 : 0,
          calloutCues,
          exportSettings.callouts
        );
      }

      if (isPlaying) {
        rafRef.current = requestAnimationFrame(renderFrame);
      }
    };

    renderFrame();

    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, [
    videoUrl,
    isPlaying,
    clipStart,
    clipEnd,
    cues,
    calloutCues,
    exportSettings,
    currentTime,
  ]);

  // Redraw when seeked while paused
  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !videoUrl) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const onSeeked = () => {
      setCurrentTime(video.currentTime);
      renderVideoFrameToCanvas(
        ctx,
        video,
        canvas.width,
        canvas.height,
        exportSettings
      );
      drawSubtitleOverlay(
        ctx,
        canvas.width,
        canvas.height,
        video.currentTime,
        cues,
        exportSettings.subtitles
      );
      drawCalloutOverlay(
        ctx,
        canvas.width,
        canvas.height,
        video.currentTime,
        calloutCues,
        exportSettings.callouts
      );
    };

    video.addEventListener('seeked', onSeeked);
    video.addEventListener('loadeddata', onSeeked);
    return () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('loadeddata', onSeeked);
    };
  }, [videoUrl, cues, calloutCues, exportSettings]);

  const togglePlay = async () => {
    const video = videoRef.current;
    if (!video || !videoUrl) return;
    if (isPlaying) {
      video.pause();
      setIsPlaying(false);
    } else {
      if (video.currentTime < clipStart || video.currentTime >= clipEnd) {
        video.currentTime = clipStart;
      }
      try {
        await video.play();
        setIsPlaying(true);
      } catch {
        setIsPlaying(false);
      }
    }
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (video) {
      video.muted = !isMuted;
    }
    setIsMuted(!isMuted);
  };

  const handleScrub = (e: React.ChangeEvent<HTMLInputElement>) => {
    const rel = parseFloat(e.target.value);
    const targetTime = clipStart + rel;
    if (videoRef.current) {
      videoRef.current.currentTime = targetTime;
    }
    setCurrentTime(targetTime);
  };

  const updateSubtitles = (partial: Partial<ExportSettings['subtitles']>) => {
    onChangeSettings({
      ...exportSettings,
      subtitles: { ...exportSettings.subtitles, ...partial },
    });
  };

  const updateCallouts = (partial: Partial<ExportSettings['callouts']>) => {
    onChangeSettings({
      ...exportSettings,
      callouts: { ...exportSettings.callouts, ...partial },
    });
  };

  const relCurrent = Math.max(0, Math.min(clipDuration, currentTime - clipStart));

  return (
    <div className="bg-[#0F1933] border border-blue-900/60 rounded-xl p-5 space-y-5 lg:sticky lg:top-20">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold text-white">
            Prévia ao Vivo & Formato Colab
          </h3>
          <p className="text-xs text-slate-200 truncate max-w-[260px]">
            {selectedClip ? selectedClip.title : 'Selecione um corte'}
          </p>
        </div>

        {/* Aspect Ratio Toggle */}
        <div className="flex items-center gap-1 p-1 bg-[#091024] border border-blue-900/70 rounded-lg shrink-0">
          <button
            type="button"
            onClick={() =>
              onChangeSettings({ ...exportSettings, aspectRatio: '9:16' })
            }
            className={`px-2.5 py-1.5 text-xs font-semibold rounded-md flex items-center gap-1.5 transition-colors whitespace-nowrap text-white ${
              exportSettings.aspectRatio === '9:16'
                ? 'bg-blue-600'
                : 'hover:bg-blue-900/50'
            }`}
          >
            <Smartphone size={13} />
            9:16
          </button>
          <button
            type="button"
            onClick={() =>
              onChangeSettings({ ...exportSettings, aspectRatio: '16:9' })
            }
            className={`px-2.5 py-1.5 text-xs font-semibold rounded-md flex items-center gap-1.5 transition-colors whitespace-nowrap text-white ${
              exportSettings.aspectRatio === '16:9'
                ? 'bg-blue-600'
                : 'hover:bg-blue-900/50'
            }`}
          >
            <Monitor size={13} />
            16:9
          </button>
        </div>
      </div>

      {/* Hidden source video element */}
      {videoUrl && (
        <video
          ref={videoRef}
          src={videoUrl}
          playsInline
          muted={isMuted}
          preload="auto"
          className="hidden"
        />
      )}

      {/* Live Canvas Stage */}
      <div className="flex flex-col items-center bg-[#091024] border border-blue-900/60 rounded-lg p-3">
        <canvas
          ref={canvasRef}
          className={`rounded-md bg-black border border-blue-900/60 ${
            exportSettings.aspectRatio === '9:16'
              ? 'w-[225px] h-[400px]'
              : 'w-full aspect-video max-h-[240px]'
          }`}
        />

        {/* Playback Controls */}
        <div className="w-full mt-3 flex items-center gap-3">
          <button
            type="button"
            onClick={togglePlay}
            disabled={!videoUrl}
            className="p-2 rounded-lg bg-[#162347] hover:bg-blue-700 disabled:opacity-40 text-white transition-colors shrink-0"
            title={isPlaying ? 'Pausar' : 'Reproduzir trecho'}
          >
            {isPlaying ? <Pause size={16} /> : <Play size={16} />}
          </button>

          <div className="flex-1 flex items-center gap-2">
            <span className="text-[11px] font-mono tabular-nums text-white">
              {formatSecondsToTime(relCurrent, true)}
            </span>
            <input
              type="range"
              min={0}
              max={clipDuration}
              step={0.05}
              value={relCurrent}
              onChange={handleScrub}
              disabled={!videoUrl}
              className="w-full accent-blue-500 cursor-pointer"
            />
            <span className="text-[11px] font-mono tabular-nums text-white">
              {formatSecondsToTime(clipDuration)}
            </span>
          </div>

          <button
            type="button"
            onClick={toggleMute}
            disabled={!videoUrl}
            className="p-2 rounded-lg bg-[#162347] hover:bg-blue-700 disabled:opacity-40 text-white transition-colors shrink-0"
            title={isMuted ? 'Ativar áudio' : 'Silenciar'}
          >
            {isMuted ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
        </div>
      </div>

      {/* Resolution & Framing Controls */}
      <div className="space-y-3 pt-2 border-t border-blue-900/60">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-white flex items-center gap-1.5">
            <Sliders size={14} className="text-blue-300" />
            {exportSettings.aspectRatio === '9:16'
              ? 'Enquadramento 9:16'
              : 'Resolução 16:9'}
          </span>
          <div className="flex items-center gap-1 p-0.5 bg-[#091024] border border-blue-900/70 rounded-md">
            {(['720p', '1080p'] as const).map((res) => (
              <button
                key={res}
                type="button"
                onClick={() =>
                  onChangeSettings({ ...exportSettings, resolution: res })
                }
                className={`px-2 py-0.5 text-[11px] font-mono rounded transition-colors text-white ${
                  exportSettings.resolution === res
                    ? 'bg-blue-600 font-semibold'
                    : 'hover:bg-blue-900/50'
                }`}
              >
                {exportSettings.aspectRatio === '9:16'
                  ? res === '720p'
                    ? '720×1280'
                    : '1080×1920'
                  : res === '720p'
                  ? '1280×720'
                  : '1920×1080'}
              </button>
            ))}
          </div>
        </div>

        {exportSettings.aspectRatio === '9:16' && (
          <>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'cover', label: 'Zoom (Cortar)' },
                  { id: 'blur-fit', label: 'Fundo Blur' },
                  { id: 'letterbox', label: 'Fundo Preto' },
                ] as { id: VerticalCropMode; label: string }[]
              ).map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() =>
                    onChangeSettings({ ...exportSettings, cropMode: mode.id })
                  }
                  className={`py-2 px-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap text-white ${
                    exportSettings.cropMode === mode.id
                      ? 'bg-blue-600 border-blue-400 font-semibold'
                      : 'bg-[#091024] border-blue-900/70 hover:bg-[#162347]'
                  }`}
                >
                  {mode.label}
                </button>
              ))}
            </div>

            {exportSettings.cropMode === 'cover' && (
              <div className="space-y-1">
                <div className="flex justify-between text-[11px] text-slate-200">
                  <span>Foco Horizontal</span>
                  <span className="font-mono tabular-nums text-white">
                    {exportSettings.panX === 0
                      ? 'Centro'
                      : exportSettings.panX < 0
                      ? `Esq ${Math.abs(Math.round(exportSettings.panX * 100))}%`
                      : `Dir ${Math.round(exportSettings.panX * 100)}%`}
                  </span>
                </div>
                <input
                  type="range"
                  min={-1}
                  max={1}
                  step={0.05}
                  value={exportSettings.panX}
                  onChange={(e) =>
                    onChangeSettings({
                      ...exportSettings,
                      panX: parseFloat(e.target.value),
                    })
                  }
                  className="w-full accent-blue-500 cursor-pointer"
                />
              </div>
            )}
          </>
        )}
      </div>

      {/* Subtitle Styling Controls */}
      <div className="space-y-3 pt-2 border-t border-blue-900/60">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-white flex items-center gap-1.5">
            <Subtitles size={14} className="text-blue-300" />
            Legendas Automáticas
          </span>
          <button
            type="button"
            onClick={() =>
              updateSubtitles({ enabled: !exportSettings.subtitles.enabled })
            }
            className={`px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors text-white ${
              exportSettings.subtitles.enabled
                ? 'bg-emerald-600 border-emerald-500'
                : 'bg-[#091024] border-blue-900/70'
            }`}
          >
            {exportSettings.subtitles.enabled ? 'Ativadas' : 'Desativadas'}
          </button>
        </div>

        {exportSettings.subtitles.enabled && (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'viral', label: 'Viral Impacto' },
                  { id: 'boxed', label: 'Box Escuro' },
                  { id: 'classic', label: 'Amarelo' },
                ] as { id: SubtitleStylePreset; label: string }[]
              ).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => updateSubtitles({ style: preset.id })}
                  className={`py-1.5 px-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap text-white ${
                    exportSettings.subtitles.style === preset.id
                      ? 'bg-blue-600 border-blue-400 font-semibold'
                      : 'bg-[#091024] border-blue-900/70 hover:bg-[#162347]'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <span className="block text-[11px] text-slate-200 mb-1">
                  Posição
                </span>
                <div className="flex gap-1 p-0.5 bg-[#091024] border border-blue-900/70 rounded-md">
                  {(
                    [
                      { id: 'center', label: 'Meio' },
                      { id: 'lower-third', label: 'Reels' },
                      { id: 'bottom', label: 'Base' },
                    ] as { id: SubtitlePosition; label: string }[]
                  ).map((pos) => (
                    <button
                      key={pos.id}
                      type="button"
                      onClick={() => updateSubtitles({ position: pos.id })}
                      className={`flex-1 py-1 text-[11px] rounded transition-colors text-white ${
                        exportSettings.subtitles.position === pos.id
                          ? 'bg-blue-600 font-semibold'
                          : 'hover:bg-blue-900/50'
                      }`}
                    >
                      {pos.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className="block text-[11px] text-slate-200 mb-1">
                  Tamanho
                </span>
                <div className="flex gap-1 p-0.5 bg-[#091024] border border-blue-900/70 rounded-md">
                  {(
                    [
                      { id: 'sm', label: 'P' },
                      { id: 'md', label: 'M' },
                      { id: 'lg', label: 'G' },
                    ] as const
                  ).map((sz) => (
                    <button
                      key={sz.id}
                      type="button"
                      onClick={() => updateSubtitles({ fontSize: sz.id })}
                      className={`flex-1 py-1 text-[11px] rounded transition-colors text-white ${
                        exportSettings.subtitles.fontSize === sz.id
                          ? 'bg-blue-600 font-semibold'
                          : 'hover:bg-blue-900/50'
                      }`}
                    >
                      {sz.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <label className="flex items-center justify-between text-xs text-white cursor-pointer pt-1">
              <span>Destacar palavra falada em tempo real</span>
              <input
                type="checkbox"
                checked={exportSettings.subtitles.highlightWords}
                onChange={(e) =>
                  updateSubtitles({ highlightWords: e.target.checked })
                }
                className="accent-blue-500 w-4 h-4 rounded cursor-pointer"
              />
            </label>

            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-[11px] text-slate-200">
                Máx. de linhas por vez (Opcional)
              </span>
              <div className="flex gap-1 p-0.5 bg-[#091024] border border-blue-900/70 rounded-md">
                {(
                  [
                    { value: 0, label: 'Livre' },
                    { value: 4, label: '4 linhas' },
                    { value: 6, label: '6 linhas' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => updateSubtitles({ maxLines: opt.value })}
                    className={`px-2 py-1 text-[11px] rounded transition-colors whitespace-nowrap text-white ${
                      exportSettings.subtitles.maxLines === opt.value
                        ? 'bg-blue-600 font-semibold'
                        : 'hover:bg-blue-900/50'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Optional Top-Left Viral Callout Controls */}
      <div className="space-y-3 pt-2 border-t border-blue-900/60">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-white flex items-center gap-1.5">
            <MessageSquareQuote size={14} className="text-blue-300" />
            Ganchos Topo Esquerdo (Opcional)
          </span>
          <button
            type="button"
            onClick={() =>
              updateCallouts({ enabled: !exportSettings.callouts.enabled })
            }
            className={`px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors text-white ${
              exportSettings.callouts.enabled
                ? 'bg-emerald-600 border-emerald-500'
                : 'bg-[#091024] border-blue-900/70'
            }`}
          >
            {exportSettings.callouts.enabled ? 'Ativados' : 'Desativados'}
          </button>
        </div>

        {exportSettings.callouts.enabled && (
          <div className="space-y-2.5">
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'amber', label: 'Amarelo Viral' },
                  { id: 'dark', label: 'Azul Escuro' },
                  { id: 'alert', label: 'Alerta' },
                ] as { id: CalloutStylePreset; label: string }[]
              ).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => updateCallouts({ style: preset.id })}
                  className={`py-1.5 px-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap text-white ${
                    exportSettings.callouts.style === preset.id
                      ? 'bg-blue-600 border-blue-400 font-semibold'
                      : 'bg-[#091024] border-blue-900/70 hover:bg-[#162347]'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-200">Tamanho do Gancho</span>
              <div className="flex gap-1 p-0.5 bg-[#091024] border border-blue-900/70 rounded-md w-36">
                {(
                  [
                    { id: 'sm', label: 'P' },
                    { id: 'md', label: 'M' },
                    { id: 'lg', label: 'G' },
                  ] as const
                ).map((sz) => (
                  <button
                    key={sz.id}
                    type="button"
                    onClick={() => updateCallouts({ fontSize: sz.id })}
                    className={`flex-1 py-1 text-[11px] rounded transition-colors text-white ${
                      exportSettings.callouts.fontSize === sz.id
                        ? 'bg-blue-600 font-semibold'
                        : 'hover:bg-blue-900/50'
                    }`}
                  >
                    {sz.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
