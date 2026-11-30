import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AspectRatioMode,
  ClipSegment,
  SubtitleCue,
  SubtitleFontSize,
  SubtitlePosition,
  SubtitleStyleConfig,
  SubtitleStylePreset,
  VerticalFramingMode,
} from '../types';
import {
  formatSecondsToPreciseTime,
  generateSrtContent,
  parseTimeStringToSeconds,
} from '../services/timeUtils';
import {
  chunkTranscriptSegmentsToCues,
  parseSubtitlesInput,
} from '../services/subtitleParser';
import {
  drawSubtitleOverlay,
  drawVideoFrameToCanvas,
} from '../services/subtitleRenderer';
import {
  AlertCircle,
  Captions,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Pause,
  Play,
  Plus,
  Trash2,
  X,
  Youtube,
} from 'lucide-react';

interface ClipPreviewModalProps {
  clip: ClipSegment;
  clipIndex: number;
  videoFile: File | null;
  youtubeUrl: string;
  subtitleStyle: SubtitleStyleConfig;
  defaultAspectRatio: AspectRatioMode;
  defaultFramingMode: VerticalFramingMode;
  onUpdateClip: (index: number, updated: Partial<ClipSegment>) => void;
  onUpdateSubtitleStyle: (updated: Partial<SubtitleStyleConfig>) => void;
  onExportClip: (clip: ClipSegment, index: number) => void;
  onClose: () => void;
}

export const ClipPreviewModal: React.FC<ClipPreviewModalProps> = ({
  clip,
  clipIndex,
  videoFile,
  youtubeUrl,
  subtitleStyle,
  defaultAspectRatio,
  defaultFramingMode,
  onUpdateClip,
  onUpdateSubtitleStyle,
  onExportClip,
  onClose,
}) => {
  const startTime = parseTimeStringToSeconds(clip.start);
  const endTime = parseTimeStringToSeconds(clip.end);
  const clipDuration = Math.max(1, endTime - startTime);

  const aspectRatio: AspectRatioMode = clip.aspectRatio || defaultAspectRatio;
  const framingMode: VerticalFramingMode = clip.framingMode || defaultFramingMode;
  const cropX: number = clip.cropX ?? 50;
  const cues: SubtitleCue[] = clip.cues || [];

  const [isPlaying, setIsPlaying] = useState(false);
  const [relTime, setRelTime] = useState(0);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [pasteInput, setPasteInput] = useState('');
  const [subError, setSubError] = useState<string | null>(null);
  const [subSuccess, setSubSuccess] = useState<string | null>(null);
  const [isFetchingYt, setIsFetchingYt] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const animFrameRef = useRef<number | null>(null);

  // Prompt tailored for this exact clip so Gemini watches it (or YouTube URL) without any API key
  const clipSubtitlePrompt = useMemo(() => {
    const ytHint = youtubeUrl.trim()
      ? `\nLink do vídeo no YouTube: ${youtubeUrl.trim()}`
      : '\n(O arquivo do vídeo foi enviado diretamente neste chat)';

    return `Assista exatamente ao trecho entre ${clip.start} e ${clip.end} (duração de ${clipDuration.toFixed(
      1
    )} segundos, título "${clip.title}") do vídeo.${ytHint}

Transcreva tudo o que é falado nesse trecho em TEMPO REAL para legendas de vídeo vertical (9:16 Shorts/Reels).
Regras obrigatórias:
- Divida em frases curtas e dinâmicas de 2 a 5 palavras por legenda.
- Use tempos em SEGUNDOS RELATIVOS ao início do trecho (0.0 até ${clipDuration.toFixed(1)}).
- Retorne ESTRITAMENTE um array JSON válido, sem markdown e sem texto extra:

[
  { "start": 0.0, "end": 1.6, "text": "primeiras palavras faladas" },
  { "start": 1.6, "end": 3.2, "text": "continuação em tempo real" }
]`;
  }, [clip.start, clip.end, clip.title, clipDuration, youtubeUrl]);

  // Manage local video URL lifecycle for preview playback
  useEffect(() => {
    if (!videoFile) return;
    const url = URL.createObjectURL(videoFile);
    const vid = videoRef.current;
    if (vid) {
      vid.src = url;
      vid.onloadedmetadata = () => {
        vid.currentTime = Math.min(startTime, Math.max(0, vid.duration - 0.5));
      };
    }

    return () => {
      URL.revokeObjectURL(url);
    };
  }, [videoFile, startTime]);

  // Render preview frame on canvas whenever state or playback updates
  useEffect(() => {
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = aspectRatio === '9:16' ? 360 : 480;
    const h = aspectRatio === '9:16' ? 640 : 270;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    if (video && video.readyState >= 2) {
      drawVideoFrameToCanvas(ctx, video, w, h, aspectRatio, framingMode, cropX);
    } else {
      ctx.fillStyle = '#0B0F17';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#64748B';
      ctx.font = '500 13px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(
        videoFile ? 'Carregando quadro...' : 'Envie o vídeo local para visualizar quadros',
        w / 2,
        h / 2
      );
    }

    drawSubtitleOverlay(ctx, cues, relTime, w, h, subtitleStyle);
  }, [aspectRatio, framingMode, cropX, cues, relTime, subtitleStyle, videoFile]);

  // Continuous playback loop synced to [startTime, endTime]
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !isPlaying) {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      return;
    }

    const tick = () => {
      if (!video) return;
      const currentRel = Math.max(0, video.currentTime - startTime);

      if (video.currentTime >= endTime || video.ended) {
        video.pause();
        video.currentTime = startTime;
        setRelTime(0);
        setIsPlaying(false);
        return;
      }

      setRelTime(currentRel);

      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (canvas && ctx && video.readyState >= 2) {
        drawVideoFrameToCanvas(
          ctx,
          video,
          canvas.width,
          canvas.height,
          aspectRatio,
          framingMode,
          cropX
        );
        drawSubtitleOverlay(
          ctx,
          cues,
          currentRel,
          canvas.width,
          canvas.height,
          subtitleStyle
        );
      }

      animFrameRef.current = requestAnimationFrame(tick);
    };

    animFrameRef.current = requestAnimationFrame(tick);
    return () => {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    };
  }, [isPlaying, startTime, endTime, aspectRatio, framingMode, cropX, cues, subtitleStyle]);

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video || !videoFile) return;

    if (isPlaying) {
      video.pause();
      setIsPlaying(false);
    } else {
      if (video.currentTime < startTime || video.currentTime >= endTime) {
        video.currentTime = startTime;
        setRelTime(0);
      }
      video.play().catch(() => {});
      setIsPlaying(true);
    }
  };

  const handleSeek = (newRel: number) => {
    const clamped = Math.max(0, Math.min(clipDuration, newRel));
    setRelTime(clamped);
    if (videoRef.current && videoFile) {
      videoRef.current.currentTime = startTime + clamped;
    }
  };

  const handleCopyPrompt = () => {
    navigator.clipboard.writeText(clipSubtitlePrompt);
    setCopiedPrompt(true);
    setTimeout(() => setCopiedPrompt(false), 2000);
  };

  const handleApplyPastedSubtitles = (rawText: string) => {
    setPasteInput(rawText);
    setSubError(null);
    setSubSuccess(null);

    if (!rawText.trim()) return;

    try {
      const parsed = parseSubtitlesInput(rawText, startTime, clipDuration, clip.title);
      if (parsed.length > 0) {
        onUpdateClip(clipIndex, { cues: parsed, subtitleSource: 'video' });
        onUpdateSubtitleStyle({ enabled: true });
        setSubSuccess(`${parsed.length} legendas carregadas e sincronizadas!`);
      }
    } catch (err) {
      // Only show error when user clicks explicit Apply or pastes non-JSON complete text
      if (rawText.trim().endsWith(']') || rawText.includes('-->')) {
        setSubError(err instanceof Error ? err.message : 'Formato inválido.');
      }
    }
  };

  const handleForceParseSubtitles = () => {
    setSubError(null);
    setSubSuccess(null);
    try {
      const parsed = parseSubtitlesInput(pasteInput, startTime, clipDuration, clip.title);
      if (parsed.length === 0) {
        throw new Error('Nenhuma legenda encontrada no texto colado.');
      }
      onUpdateClip(clipIndex, { cues: parsed, subtitleSource: 'video' });
      onUpdateSubtitleStyle({ enabled: true });
      setSubSuccess(`${parsed.length} legendas aplicadas com sucesso!`);
    } catch (err) {
      setSubError(err instanceof Error ? err.message : 'JSON ou SRT inválido.');
    }
  };

  const handlePullYoutubeCaptions = async () => {
    if (!youtubeUrl.trim()) {
      setSubError('Informe o link do YouTube no Passo 01 para puxar a legenda nativa.');
      return;
    }

    setIsFetchingYt(true);
    setSubError(null);
    setSubSuccess(null);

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

      const chunked = chunkTranscriptSegmentsToCues(data.segments, startTime, endTime, 4);
      if (chunked.length === 0) {
        throw new Error('Nenhuma fala encontrada na transcrição do YouTube dentro deste corte.');
      }

      onUpdateClip(clipIndex, { cues: chunked, subtitleSource: 'youtube' });
      onUpdateSubtitleStyle({ enabled: true });
      setSubSuccess(`${chunked.length} legendas importadas do YouTube (sem API)!`);
    } catch (err) {
      setSubError(err instanceof Error ? err.message : 'Erro ao puxar legenda do YouTube.');
    } finally {
      setIsFetchingYt(false);
    }
  };

  const handleDownloadSrt = () => {
    if (cues.length === 0) return;
    const srt = generateSrtContent(cues);
    const blob = new Blob([srt], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${clip.title.replace(/[^a-z0-9]/gi, '_')}.srt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const updateCue = (cueId: string, patch: Partial<SubtitleCue>) => {
    const next = cues.map((c) => (c.id === cueId ? { ...c, ...patch } : c));
    onUpdateClip(clipIndex, { cues: next, subtitleSource: 'manual' });
  };

  const deleteCue = (cueId: string) => {
    onUpdateClip(clipIndex, {
      cues: cues.filter((c) => c.id !== cueId),
    });
  };

  const addCue = () => {
    const lastEnd = cues.length > 0 ? cues[cues.length - 1].end : 0;
    const newStart = Math.min(clipDuration - 0.5, Number(lastEnd.toFixed(1)));
    const newEnd = Math.min(clipDuration, Number((newStart + 2.0).toFixed(1)));
    const next: SubtitleCue[] = [
      ...cues,
      {
        id: `cue-manual-${Date.now()}`,
        start: newStart,
        end: Math.max(newStart + 0.4, newEnd),
        text: 'Nova legenda aqui',
      },
    ];
    onUpdateClip(clipIndex, { cues: next });
    onUpdateSubtitleStyle({ enabled: true });
  };

  const highlightSwatches = [
    { label: 'Amarelo Viral', hex: '#FACC15' },
    { label: 'Ciano Neon', hex: '#22D3EE' },
    { label: 'Verde', hex: '#4ADE80' },
    { label: 'Branco', hex: '#FFFFFF' },
  ];

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
      <div className="bg-[#131924] border border-[#232C3B] rounded-2xl w-full max-w-6xl shadow-2xl overflow-hidden my-auto flex flex-col max-h-[94vh]">
        {/* Modal Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#232C3B] bg-[#0F141E]">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-white truncate">
              Estúdio Vertical 9:16 e Legendas — {clip.title}
            </h3>
            <p className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
              Intervalo: {clip.start} — {clip.end} · Duração: {clipDuration.toFixed(1)}s
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors"
            title="Fechar Estúdio"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body 2-column layout */}
        <div className="grid grid-cols-1 lg:grid-cols-12 flex-1 overflow-y-auto">
          {/* Left: Live Video Preview & Framing Controls */}
          <div className="lg:col-span-5 p-6 border-b lg:border-b-0 lg:border-r border-[#232C3B] bg-[#0B0F17] flex flex-col items-center">
            <video ref={videoRef} className="hidden" playsInline preload="auto" />

            <div className="relative rounded-xl overflow-hidden border border-[#232C3B] bg-black shadow-lg flex items-center justify-center">
              <canvas
                ref={canvasRef}
                className={
                  aspectRatio === '9:16'
                    ? 'w-[250px] h-[444px] sm:w-[270px] sm:h-[480px] object-contain'
                    : 'w-full max-w-[440px] aspect-video object-contain'
                }
              />
            </div>

            {/* Playback & Scrubber */}
            <div className="w-full max-w-sm mt-4 space-y-2">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={togglePlay}
                  disabled={!videoFile}
                  className="p-2.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 transition-colors shrink-0"
                  title={isPlaying ? 'Pausar' : 'Reproduzir trecho'}
                >
                  {isPlaying ? <Pause size={16} /> : <Play size={16} />}
                </button>
                <input
                  type="range"
                  min={0}
                  max={clipDuration}
                  step={0.05}
                  value={relTime}
                  onChange={(e) => handleSeek(parseFloat(e.target.value))}
                  disabled={!videoFile}
                  className="flex-1 accent-cyan-400 cursor-pointer"
                />
                <span className="text-xs font-mono tabular-nums text-slate-300 w-24 text-right shrink-0">
                  {formatSecondsToPreciseTime(relTime)} / {formatSecondsToPreciseTime(clipDuration)}
                </span>
              </div>
            </div>

            {/* Aspect Ratio & Framing Controls */}
            <div className="w-full max-w-sm mt-5 pt-4 border-t border-[#232C3B] space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-300">Formato de Saída</span>
                <div className="flex items-center gap-1 p-1 bg-[#131924] rounded-lg border border-[#232C3B]">
                  {(['9:16', '16:9'] as AspectRatioMode[]).map((ratio) => (
                    <button
                      key={ratio}
                      type="button"
                      onClick={() => onUpdateClip(clipIndex, { aspectRatio: ratio })}
                      className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        aspectRatio === ratio
                          ? 'bg-cyan-500 text-slate-950 font-semibold'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {ratio === '9:16' ? '9:16 Vertical' : '16:9 Original'}
                    </button>
                  ))}
                </div>
              </div>

              {aspectRatio === '9:16' && (
                <>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-300">Enquadramento 9:16</span>
                    <div className="flex items-center gap-1 p-1 bg-[#131924] rounded-lg border border-[#232C3B]">
                      <button
                        type="button"
                        onClick={() => onUpdateClip(clipIndex, { framingMode: 'crop' })}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                          framingMode === 'crop'
                            ? 'bg-slate-200 text-slate-950 font-semibold'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        Preencher (Crop)
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateClip(clipIndex, { framingMode: 'blur-fit' })}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                          framingMode === 'blur-fit'
                            ? 'bg-slate-200 text-slate-950 font-semibold'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        Fundo Desfocado
                      </button>
                    </div>
                  </div>

                  {framingMode === 'crop' && (
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs text-slate-400">
                        <span>Posição Horizontal (Foco)</span>
                        <span className="font-mono tabular-nums text-cyan-400">{cropX}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={1}
                        value={cropX}
                        onChange={(e) =>
                          onUpdateClip(clipIndex, { cropX: parseInt(e.target.value, 10) })
                        }
                        className="w-full accent-cyan-400 cursor-pointer"
                      />
                      <div className="flex justify-between text-[11px] text-slate-500">
                        <span>Esquerda</span>
                        <span>Centro</span>
                        <span>Direita</span>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Right: Zero-API Gemini Web Handshake + YouTube Captions + Style & Timeline Editor */}
          <div className="lg:col-span-7 p-6 space-y-5 overflow-y-auto">
            {/* Zero-API Gemini Web Handshake for this Clip */}
            <div className="bg-[#0B0F17] rounded-xl p-4 border border-[#232C3B] space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold text-white flex items-center gap-2">
                  <Captions size={16} className="text-cyan-400" />
                  Legendar via Gemini Chat (Sem Chave de API)
                </h4>
                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={subtitleStyle.enabled}
                    onChange={(e) => onUpdateSubtitleStyle({ enabled: e.target.checked })}
                    className="rounded accent-cyan-500"
                  />
                  Gravar no MP4
                </label>
              </div>

              <p className="text-xs text-slate-400 leading-relaxed">
                Copie o prompt deste corte, abra o Gemini Chat, envie o vídeo (se &lt; 5 min) ou o link do YouTube e cole o JSON retornado abaixo.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={handleCopyPrompt}
                  className="flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-[#1C2434] hover:bg-slate-800 border border-[#232C3B] text-white font-medium text-xs transition-colors whitespace-nowrap"
                >
                  {copiedPrompt ? (
                    <>
                      <Check size={14} className="text-emerald-400" />
                      Prompt Copiado!
                    </>
                  ) : (
                    <>
                      <Copy size={14} />
                      1. Copiar Prompt
                    </>
                  )}
                </button>

                <a
                  href="https://gemini.google.com/app"
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs transition-colors whitespace-nowrap"
                >
                  <ExternalLink size={14} />
                  2. Abrir Gemini Chat
                </a>

                <button
                  type="button"
                  onClick={handlePullYoutubeCaptions}
                  disabled={!youtubeUrl.trim() || isFetchingYt}
                  className="flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-[#1C2434] hover:bg-slate-800 border border-[#232C3B] disabled:opacity-45 disabled:cursor-not-allowed text-slate-200 font-medium text-xs transition-colors whitespace-nowrap"
                  title="Extrair legenda nativa do YouTube diretamente sem usar API"
                >
                  {isFetchingYt ? (
                    <>
                      <Loader2 size={14} className="animate-spin" />
                      Buscando...
                    </>
                  ) : (
                    <>
                      <Youtube size={14} className="text-rose-400" />
                      Puxar do YouTube
                    </>
                  )}
                </button>
              </div>

              {/* Paste JSON or SRT from Gemini */}
              <div className="space-y-2 pt-1">
                <textarea
                  value={pasteInput}
                  onChange={(e) => handleApplyPastedSubtitles(e.target.value)}
                  placeholder='3. Cole aqui o JSON de legendas do Gemini (ex: [{"start": 0.0, "end": 1.8, "text": "..."}]) ou conteúdo .SRT...'
                  className="w-full h-20 bg-[#131924] border border-[#232C3B] rounded-lg p-2.5 font-mono text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500 resize-y"
                />
                {pasteInput.trim() && (
                  <button
                    type="button"
                    onClick={handleForceParseSubtitles}
                    className="text-xs font-medium text-cyan-400 hover:text-cyan-300 underline"
                  >
                    Aplicar Legendas Coladas
                  </button>
                )}
              </div>

              {subError && (
                <div className="p-2.5 rounded-lg bg-rose-950/40 border border-rose-800/70 text-rose-200 text-xs flex items-start gap-2">
                  <AlertCircle size={14} className="shrink-0 mt-0.5 text-rose-400" />
                  <span>{subError}</span>
                </div>
              )}

              {subSuccess && (
                <div className="p-2.5 rounded-lg bg-emerald-950/40 border border-emerald-800/70 text-emerald-200 text-xs flex items-center gap-2">
                  <Check size={14} className="shrink-0 text-emerald-400" />
                  <span>{subSuccess}</span>
                </div>
              )}
            </div>

            {/* Visual Style Controls */}
            <div className="bg-[#0B0F17] rounded-xl p-4 border border-[#232C3B] space-y-3">
              <div className="text-xs font-semibold text-slate-300">
                Estilo Visual das Legendas
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Modelo</label>
                  <select
                    value={subtitleStyle.preset}
                    onChange={(e) =>
                      onUpdateSubtitleStyle({ preset: e.target.value as SubtitleStylePreset })
                    }
                    className="w-full bg-[#131924] border border-[#232C3B] rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
                  >
                    <option value="viral-bold">Viral Bold (Destaque)</option>
                    <option value="clean-box">Caixa Escura</option>
                    <option value="minimal">Minimalista</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Posição</label>
                  <select
                    value={subtitleStyle.position}
                    onChange={(e) =>
                      onUpdateSubtitleStyle({ position: e.target.value as SubtitlePosition })
                    }
                    className="w-full bg-[#131924] border border-[#232C3B] rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
                  >
                    <option value="top">Superior</option>
                    <option value="middle">Centro</option>
                    <option value="bottom">Inferior (Zona Segura)</option>
                    <option value="lower">Inferior Baixo (Mais abaixo)</option>
                    <option value="lowest">Rodapé (Bem abaixo)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Tamanho</label>
                  <select
                    value={subtitleStyle.fontSize}
                    onChange={(e) =>
                      onUpdateSubtitleStyle({
                        fontSize: e.target.value as SubtitleFontSize,
                      })
                    }
                    className="w-full bg-[#131924] border border-[#232C3B] rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
                  >
                    <option value="xxs">Extra Pequeno (Discreto)</option>
                    <option value="xs">Muito Pequeno (Compacto)</option>
                    <option value="sm">Pequeno</option>
                    <option value="md">Médio</option>
                    <option value="lg">Grande</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-slate-400">Cor de destaque:</span>
                  {highlightSwatches.map((sw) => (
                    <button
                      key={sw.hex}
                      type="button"
                      onClick={() => onUpdateSubtitleStyle({ highlightColor: sw.hex })}
                      title={sw.label}
                      className={`w-5 h-5 rounded-full border-2 transition-transform ${
                        subtitleStyle.highlightColor === sw.hex
                          ? 'border-white scale-110'
                          : 'border-slate-700'
                      }`}
                      style={{ backgroundColor: sw.hex }}
                    />
                  ))}
                </div>

                <label className="flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={subtitleStyle.uppercase}
                    onChange={(e) => onUpdateSubtitleStyle({ uppercase: e.target.checked })}
                    className="rounded accent-cyan-500"
                  />
                  CAIXA ALTA
                </label>
              </div>
            </div>

            {/* Editable Subtitle Cues List */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-300">
                  Linha do Tempo das Legendas ({cues.length})
                </span>
                <div className="flex items-center gap-2">
                  {cues.length > 0 && (
                    <button
                      type="button"
                      onClick={handleDownloadSrt}
                      className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#1C2434] hover:bg-slate-800 border border-[#232C3B] text-xs text-slate-200 transition-colors"
                    >
                      <FileText size={12} />
                      Baixar .SRT
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={addCue}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#1C2434] hover:bg-slate-800 border border-[#232C3B] text-xs text-cyan-400 transition-colors"
                  >
                    <Plus size={12} />
                    Adicionar linha
                  </button>
                </div>
              </div>

              {cues.length === 0 ? (
                <div className="p-5 text-center rounded-xl border border-dashed border-[#232C3B] bg-[#0B0F17] text-xs text-slate-400 space-y-1">
                  <p>Nenhuma legenda carregada para este trecho ainda.</p>
                  <p className="text-slate-500">
                    Use "1. Copiar Prompt" → "2. Abrir Gemini Chat" → cole o JSON acima, ou inclua o campo "cues" no JSON principal.
                  </p>
                </div>
              ) : (
                <div className="max-h-52 overflow-y-auto space-y-2 pr-1">
                  {cues.map((cue) => {
                    const isActive = relTime >= cue.start && relTime <= cue.end;
                    return (
                      <div
                        key={cue.id}
                        className={`flex items-center gap-2 p-2 rounded-lg border transition-colors ${
                          isActive
                            ? 'bg-cyan-950/30 border-cyan-500/60'
                            : 'bg-[#0B0F17] border-[#232C3B]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleSeek(cue.start)}
                          className="text-[11px] font-mono tabular-nums text-cyan-400 hover:underline px-1.5 shrink-0"
                          title="Ir para este momento"
                        >
                          {cue.start.toFixed(1)}s
                        </button>
                        <input
                          type="number"
                          step={0.1}
                          min={0}
                          max={clipDuration}
                          value={cue.start}
                          onChange={(e) =>
                            updateCue(cue.id, {
                              start: Math.max(0, parseFloat(e.target.value) || 0),
                            })
                          }
                          className="w-16 bg-[#131924] border border-[#232C3B] rounded px-1.5 py-1 text-[11px] font-mono tabular-nums text-slate-300"
                          title="Início (s)"
                        />
                        <input
                          type="number"
                          step={0.1}
                          min={0}
                          max={clipDuration}
                          value={cue.end}
                          onChange={(e) =>
                            updateCue(cue.id, {
                              end: Math.min(clipDuration, parseFloat(e.target.value) || 0.2),
                            })
                          }
                          className="w-16 bg-[#131924] border border-[#232C3B] rounded px-1.5 py-1 text-[11px] font-mono tabular-nums text-slate-300"
                          title="Fim (s)"
                        />
                        <input
                          type="text"
                          value={cue.text}
                          onChange={(e) => updateCue(cue.id, { text: e.target.value })}
                          className="flex-1 min-w-0 bg-[#131924] border border-[#232C3B] rounded px-2.5 py-1 text-xs text-white focus:outline-none focus:border-cyan-500"
                        />
                        <button
                          type="button"
                          onClick={() => deleteCue(cue.id)}
                          className="p-1 text-slate-500 hover:text-rose-400 transition-colors"
                          title="Remover legenda"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-6 py-4 border-t border-[#232C3B] bg-[#0F141E]">
          <div className="text-xs text-slate-400">
            Saída configurada: <strong className="text-slate-200">{aspectRatio}</strong>
            {aspectRatio === '9:16' &&
              ` (${framingMode === 'crop' ? `Crop ${cropX}%` : 'Fundo Desfocado'})`}
            {subtitleStyle.enabled && cues.length > 0
              ? ` · ${cues.length} legendas sincronizadas`
              : ' · Sem legendas queimadas'}
          </div>

          <div className="flex items-center gap-3 w-full sm:w-auto justify-end">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-[#1C2434] hover:bg-slate-800 text-slate-200 text-xs font-medium border border-[#232C3B] transition-colors whitespace-nowrap"
            >
              Salvar e Voltar
            </button>
            <button
              type="button"
              disabled={!videoFile}
              onClick={() => {
                onClose();
                onExportClip(clip, clipIndex);
              }}
              className="flex items-center gap-2 px-5 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <Download size={14} />
              Exportar MP4 ({aspectRatio})
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
