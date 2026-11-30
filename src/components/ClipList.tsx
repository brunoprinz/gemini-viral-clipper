import React, { useState } from 'react';
import {
  AspectRatioMode,
  ClipSegment,
  ProcessingStatus,
  SubtitleFontSize,
  SubtitlePosition,
  SubtitleStyleConfig,
  SubtitleStylePreset,
  VerticalFramingMode,
} from '../types';
import { formatSecondsToTime, parseTimeStringToSeconds } from '../services/timeUtils';
import { chunkTranscriptSegmentsToCues } from '../services/subtitleParser';
import { exportClip } from '../services/videoExportService';
import { ClipPreviewModal } from './ClipPreviewModal';
import {
  AlertCircle,
  Download,
  Loader2,
  SlidersHorizontal,
  Youtube,
} from 'lucide-react';

interface ClipListProps {
  clips: ClipSegment[];
  videoFile: File | null;
  youtubeUrl: string;
  defaultAspectRatio: AspectRatioMode;
  defaultFramingMode: VerticalFramingMode;
  subtitleStyle: SubtitleStyleConfig;
  onUpdateClip: (index: number, updated: Partial<ClipSegment>) => void;
  onUpdateDefaultAspectRatio: (ratio: AspectRatioMode) => void;
  onUpdateDefaultFramingMode: (mode: VerticalFramingMode) => void;
  onUpdateSubtitleStyle: (updated: Partial<SubtitleStyleConfig>) => void;
}

export const ClipList: React.FC<ClipListProps> = ({
  clips,
  videoFile,
  youtubeUrl,
  defaultAspectRatio,
  defaultFramingMode,
  subtitleStyle,
  onUpdateClip,
  onUpdateDefaultAspectRatio,
  onUpdateDefaultFramingMode,
  onUpdateSubtitleStyle,
}) => {
  const [status, setStatus] = useState<ProcessingStatus>({
    isProcessing: false,
    progress: 0,
    currentTask: '',
  });
  const [activeClipIndex, setActiveClipIndex] = useState<number | null>(null);
  const [previewClipIndex, setPreviewClipIndex] = useState<number | null>(null);
  const [isFetchingAllYt, setIsFetchingAllYt] = useState(false);

  const handleExport = async (clip: ClipSegment, index: number) => {
    if (!videoFile) return;

    const aspectRatio = clip.aspectRatio || defaultAspectRatio;
    const framingMode = clip.framingMode || defaultFramingMode;
    const cropX = clip.cropX ?? 50;

    try {
      setStatus({
        isProcessing: true,
        progress: 0,
        currentTask: `Preparando ${aspectRatio}: ${clip.title}`,
      });
      setActiveClipIndex(index);

      const start = parseTimeStringToSeconds(clip.start);
      const end = parseTimeStringToSeconds(clip.end);

      const blob = await exportClip({
        sourceFile: videoFile,
        startTime: start,
        endTime: end,
        aspectRatio,
        framingMode,
        cropX,
        cues: clip.cues || [],
        subtitleStyle,
        onProgress: (p) =>
          setStatus((prev) => ({
            ...prev,
            progress: p,
            currentTask: `Renderizando ${aspectRatio}... ${p}%`,
          })),
      });

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const suffix = aspectRatio === '9:16' ? 'vertical_9x16' : '16x9';
      a.download = `${clip.title.replace(/[^a-z0-9]/gi, '_')}_${suffix}.mp4`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      setStatus({ isProcessing: false, progress: 100, currentTask: 'Concluído!' });
    } catch (error) {
      console.error(error);
      setStatus({
        isProcessing: false,
        progress: 0,
        currentTask: '',
        error:
          error instanceof Error
            ? error.message
            : 'Falha ao exportar MP4. Verifique o suporte a WebCodecs no navegador.',
      });
    } finally {
      setActiveClipIndex(null);
    }
  };

  const handlePullAllYoutubeCaptions = async () => {
    if (!youtubeUrl.trim()) {
      setStatus((prev) => ({
        ...prev,
        error: 'Informe o link do YouTube no Passo 01 para puxar as legendas nativas.',
      }));
      return;
    }

    setIsFetchingAllYt(true);
    setStatus((prev) => ({ ...prev, error: undefined }));

    try {
      const res = await fetch('/api/youtube/transcript', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ youtubeUrl: youtubeUrl.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Falha ao obter transcrição do YouTube.');
      }

      clips.forEach((clip, idx) => {
        const startSec = parseTimeStringToSeconds(clip.start);
        const endSec = parseTimeStringToSeconds(clip.end);
        const chunked = chunkTranscriptSegmentsToCues(data.segments, startSec, endSec, 4);
        if (chunked.length > 0) {
          onUpdateClip(idx, { cues: chunked, subtitleSource: 'youtube' });
        }
      });

      onUpdateSubtitleStyle({ enabled: true });
    } catch (err) {
      setStatus((prev) => ({
        ...prev,
        error: err instanceof Error ? err.message : 'Erro ao puxar legendas do YouTube.',
      }));
    } finally {
      setIsFetchingAllYt(false);
    }
  };

  if (clips.length === 0) return null;

  return (
    <section
      id="cortes"
      className="bg-[#131924] rounded-xl p-6 border border-[#232C3B] space-y-6"
    >
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-[#232C3B]">
        <div>
          <h2 className="text-lg font-semibold text-white">
            04. Cortes Prontos para Exportação ({clips.length})
          </h2>
          <p className="text-sm text-slate-400 mt-0.5">
            Ajuste o enquadramento vertical 9:16, cole legendas do Gemini ou importe do YouTube e exporte em MP4.
          </p>
        </div>

        {youtubeUrl.trim() && (
          <button
            type="button"
            onClick={handlePullAllYoutubeCaptions}
            disabled={isFetchingAllYt}
            className="flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#1C2434] hover:bg-slate-800 border border-[#232C3B] disabled:opacity-50 text-slate-100 font-medium text-xs transition-colors whitespace-nowrap self-start lg:self-auto"
          >
            {isFetchingAllYt ? (
              <>
                <Loader2 size={14} className="animate-spin text-cyan-400" />
                Importando legendas...
              </>
            ) : (
              <>
                <Youtube size={14} className="text-rose-400" />
                Importar Legendas do YouTube (Sem API)
              </>
            )}
          </button>
        )}
      </div>

      {/* Global Export Configuration Bar */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4 rounded-xl bg-[#0B0F17] border border-[#232C3B]">
        <div className="space-y-1.5">
          <span className="text-xs font-medium text-slate-400">Formato Padrão</span>
          <div className="flex items-center gap-1 p-1 bg-[#131924] rounded-lg border border-[#232C3B]">
            <button
              type="button"
              onClick={() => onUpdateDefaultAspectRatio('9:16')}
              className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                defaultAspectRatio === '9:16'
                  ? 'bg-cyan-500 text-slate-950 font-semibold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              9:16 Vertical
            </button>
            <button
              type="button"
              onClick={() => onUpdateDefaultAspectRatio('16:9')}
              className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                defaultAspectRatio === '16:9'
                  ? 'bg-cyan-500 text-slate-950 font-semibold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              16:9 Original
            </button>
          </div>
        </div>

        <div className="space-y-1.5">
          <span className="text-xs font-medium text-slate-400">Enquadramento 9:16</span>
          <div className="flex items-center gap-1 p-1 bg-[#131924] rounded-lg border border-[#232C3B]">
            <button
              type="button"
              disabled={defaultAspectRatio !== '9:16'}
              onClick={() => onUpdateDefaultFramingMode('crop')}
              className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap disabled:opacity-40 ${
                defaultFramingMode === 'crop'
                  ? 'bg-slate-200 text-slate-950 font-semibold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Preencher (Crop)
            </button>
            <button
              type="button"
              disabled={defaultAspectRatio !== '9:16'}
              onClick={() => onUpdateDefaultFramingMode('blur-fit')}
              className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap disabled:opacity-40 ${
                defaultFramingMode === 'blur-fit'
                  ? 'bg-slate-200 text-slate-950 font-semibold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Fundo Desfocado
            </button>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">Legendas no MP4</span>
            <label className="flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={subtitleStyle.enabled}
                onChange={(e) => onUpdateSubtitleStyle({ enabled: e.target.checked })}
                className="rounded accent-cyan-500"
              />
              Ativadas
            </label>
          </div>
          <select
            value={subtitleStyle.preset}
            onChange={(e) =>
              onUpdateSubtitleStyle({ preset: e.target.value as SubtitleStylePreset })
            }
            disabled={!subtitleStyle.enabled}
            className="w-full bg-[#131924] border border-[#232C3B] rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-cyan-500 disabled:opacity-40"
          >
            <option value="viral-bold">Estilo: Viral Bold (Destaque)</option>
            <option value="clean-box">Estilo: Caixa Escura</option>
            <option value="minimal">Estilo: Minimalista</option>
          </select>
        </div>

        <div className="space-y-1.5">
          <span className="text-xs font-medium text-slate-400">Tamanho da Legenda</span>
          <select
            value={subtitleStyle.fontSize}
            onChange={(e) =>
              onUpdateSubtitleStyle({ fontSize: e.target.value as SubtitleFontSize })
            }
            disabled={!subtitleStyle.enabled}
            className="w-full bg-[#131924] border border-[#232C3B] rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-cyan-500 disabled:opacity-40"
          >
            <option value="xxs">Extra Pequeno (Discreto)</option>
            <option value="xs">Muito Pequeno (Compacto)</option>
            <option value="sm">Pequeno (Padrão)</option>
            <option value="md">Médio</option>
            <option value="lg">Grande</option>
          </select>
        </div>

        <div className="space-y-1.5 md:col-span-2">
          <span className="text-xs font-medium text-slate-400">Posição na Tela</span>
          <select
            value={subtitleStyle.position}
            onChange={(e) =>
              onUpdateSubtitleStyle({ position: e.target.value as SubtitlePosition })
            }
            disabled={!subtitleStyle.enabled}
            className="w-full bg-[#131924] border border-[#232C3B] rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-cyan-500 disabled:opacity-40"
          >
            <option value="top">Superior</option>
            <option value="middle">Centro</option>
            <option value="bottom">Inferior (Zona Segura)</option>
            <option value="lower">Inferior Baixo (Um pouco mais abaixo)</option>
            <option value="lowest">Rodapé (Bem abaixo)</option>
          </select>
        </div>
      </div>

      {status.error && (
        <div className="p-3.5 bg-rose-950/40 border border-rose-800/70 rounded-lg flex items-start gap-2.5 text-rose-200 text-xs">
          <AlertCircle size={16} className="shrink-0 mt-0.5 text-rose-400" />
          <span>{status.error}</span>
        </div>
      )}

      {/* Clips Grid */}
      <div className="grid gap-4 grid-cols-1 lg:grid-cols-2">
        {clips.map((clip, index) => {
          const startSec = parseTimeStringToSeconds(clip.start);
          const endSec = parseTimeStringToSeconds(clip.end);
          const durationSec = Math.max(0, endSec - startSec);
          const ratio = clip.aspectRatio || defaultAspectRatio;
          const framing = clip.framingMode || defaultFramingMode;
          const cueCount = clip.cues?.length ?? 0;
          const isExportingThis = activeClipIndex === index && status.isProcessing;

          return (
            <article
              key={`${clip.title}-${index}`}
              className={`p-5 rounded-xl border transition-colors flex flex-col justify-between gap-4 ${
                isExportingThis
                  ? 'bg-[#161F2E] border-cyan-500/70'
                  : 'bg-[#0B0F17] border-[#232C3B] hover:border-slate-600'
              }`}
            >
              <div>
                <h3 className="font-semibold text-base text-white line-clamp-1" title={clip.title}>
                  {clip.title}
                </h3>

                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 font-mono tabular-nums mt-1.5">
                  <span className="text-cyan-400">
                    {clip.start} - {clip.end}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{formatSecondsToTime(durationSec)}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {ratio === '9:16'
                      ? framing === 'crop'
                        ? `9:16 Crop (${clip.cropX ?? 50}%)`
                        : '9:16 Blur-Fit'
                      : '16:9 Original'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className={cueCount > 0 ? 'text-emerald-400' : 'text-slate-500'}>
                    {cueCount > 0 ? `${cueCount} legendas` : 'Sem legendas'}
                  </span>
                </div>

                <p className="text-slate-400 text-sm mt-3 line-clamp-2 leading-relaxed">
                  {clip.description}
                </p>
              </div>

              {isExportingThis ? (
                <div className="space-y-1.5 pt-2">
                  <div className="flex justify-between text-xs text-cyan-400 font-mono tabular-nums">
                    <span>{status.currentTask}</span>
                    <span>{status.progress}%</span>
                  </div>
                  <div className="h-2 w-full bg-[#131924] rounded-full overflow-hidden border border-[#232C3B]">
                    <div
                      className="h-full bg-cyan-500 transition-all duration-200"
                      style={{ width: `${status.progress}%` }}
                    />
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#232C3B]/70">
                  <button
                    type="button"
                    onClick={() => setPreviewClipIndex(index)}
                    className="flex-1 min-w-[160px] flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-[#131924] hover:bg-slate-800 border border-[#232C3B] text-slate-200 text-xs font-medium transition-colors whitespace-nowrap"
                  >
                    <SlidersHorizontal size={14} />
                    Estúdio 9:16 &amp; Legendas
                  </button>

                  <button
                    type="button"
                    onClick={() => handleExport(clip, index)}
                    disabled={status.isProcessing || !videoFile}
                    className="flex-1 min-w-[140px] flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-white hover:bg-cyan-50 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap"
                  >
                    <Download size={14} />
                    Exportar ({ratio})
                  </button>
                </div>
              )}
            </article>
          );
        })}
      </div>

      {/* Preview & Subtitle Studio Modal */}
      {previewClipIndex !== null && clips[previewClipIndex] && (
        <ClipPreviewModal
          clip={clips[previewClipIndex]}
          clipIndex={previewClipIndex}
          videoFile={videoFile}
          youtubeUrl={youtubeUrl}
          subtitleStyle={subtitleStyle}
          defaultAspectRatio={defaultAspectRatio}
          defaultFramingMode={defaultFramingMode}
          onUpdateClip={onUpdateClip}
          onUpdateSubtitleStyle={onUpdateSubtitleStyle}
          onExportClip={handleExport}
          onClose={() => setPreviewClipIndex(null)}
        />
      )}
    </section>
  );
};
