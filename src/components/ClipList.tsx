import React, { useState } from 'react';
import {
  Clock,
  Subtitles,
  Plus,
  Trash2,
  FileText,
  ChevronDown,
  ChevronUp,
  Eye,
  FileCode2,
  BookOpen,
  MessageSquareQuote,
  ExternalLink,
} from 'lucide-react';
import { CalloutCue, ClipSegment, ExportSettings, SubtitleCue } from '../types';
import {
  formatSecondsToTime,
  generateSrtForClip,
  parseTimeStringToSeconds,
  resolveClipSubtitles,
} from '../services/timeUtils';
import {
  generateColabNotebookJson,
  generateColabPythonScript,
} from '../services/colabGenerator';
import { parseGeminiJson } from '../services/jsonParser';

interface ClipListProps {
  clips: ClipSegment[];
  youtubeUrl: string;
  selectedClipIndex: number;
  exportSettings: ExportSettings;
  onSelectClip: (index: number) => void;
  onUpdateClip: (index: number, updated: ClipSegment) => void;
  onDeleteClip: (index: number) => void;
}

const CALLOUT_PRESETS: Array<{ emoji: string; text: string }> = [
  { emoji: '👀', text: 'Olha isso!' },
  { emoji: '✍️', text: 'Anota essa aí!' },
  { emoji: '🤔', text: 'Quem é ele(a)?' },
  { emoji: '🛑', text: 'Para tudo!' },
  { emoji: '😱', text: 'É sério isso mesmo?' },
  { emoji: '🤯', text: 'Wowww!!!' },
  { emoji: '🔥', text: 'Inacreditável!' },
  { emoji: '🚨', text: 'Presta atenção!' },
];

const QUICK_EMOJIS = ['👀', '✍️', '🤔', '🛑', '😱', '🤯', '🔥', '🚨', '💡', '❓', '😮', '⚡', '🎯', '👏', '📌', '💀'];

export const ClipList: React.FC<ClipListProps> = ({
  clips,
  youtubeUrl,
  selectedClipIndex,
  exportSettings,
  onSelectClip,
  onUpdateClip,
  onDeleteClip,
}) => {
  const [expandedPanel, setExpandedPanel] = useState<{
    index: number;
    tab: 'subtitles' | 'callouts';
  } | null>(null);
  const [pasteSubtitleText, setPasteSubtitleText] = useState<string>('');
  const [pasteError, setPasteError] = useState<string | null>(null);

  const downloadTextFile = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDownloadPython = (clip: ClipSegment, index: number) => {
    const py = generateColabPythonScript({
      clips: [clip],
      youtubeUrl,
      exportSettings,
    });
    const safeName = clip.title.replace(/[^a-z0-9]/gi, '_');
    downloadTextFile(
      py,
      `corte_${index + 1}_${safeName}_colab.py`,
      'text/x-python;charset=utf-8'
    );
  };

  const handleDownloadNotebook = (clip: ClipSegment, index: number) => {
    const ipynb = generateColabNotebookJson({
      clips: [clip],
      youtubeUrl,
      exportSettings,
    });
    const safeName = clip.title.replace(/[^a-z0-9]/gi, '_');
    downloadTextFile(
      ipynb,
      `corte_${index + 1}_${safeName}_colab.ipynb`,
      'application/x-ipynb+json;charset=utf-8'
    );
  };

  const handleDownloadSrt = (clip: ClipSegment) => {
    const srt = generateSrtForClip(clip);
    if (!srt) return;
    downloadTextFile(
      srt,
      `${clip.title.replace(/[^a-z0-9]/gi, '_')}.srt`,
      'text/plain;charset=utf-8'
    );
  };

  const handleCueChange = (
    clipIndex: number,
    cueIndex: number,
    field: keyof SubtitleCue,
    value: string
  ) => {
    const clip = clips[clipIndex];
    const nextSubs = [...(clip.subtitles || [])];
    nextSubs[cueIndex] = { ...nextSubs[cueIndex], [field]: value };
    onUpdateClip(clipIndex, { ...clip, subtitles: nextSubs });
  };

  const handleAddCue = (clipIndex: number) => {
    const clip = clips[clipIndex];
    const existing = clip.subtitles || [];
    const lastEnd =
      existing.length > 0 ? existing[existing.length - 1].end : clip.start;
    const lastEndSec = parseTimeStringToSeconds(lastEnd);
    const clipEndSec = parseTimeStringToSeconds(clip.end);
    const newEndSec = Math.min(clipEndSec, lastEndSec + 2.5);

    const nextCue: SubtitleCue = {
      start: formatSecondsToTime(lastEndSec, true),
      end: formatSecondsToTime(
        newEndSec > lastEndSec ? newEndSec : lastEndSec + 2,
        true
      ),
      text: 'Nova legenda',
    };
    onUpdateClip(clipIndex, {
      ...clip,
      subtitles: [...existing, nextCue],
    });
  };

  const handleRemoveCue = (clipIndex: number, cueIndex: number) => {
    const clip = clips[clipIndex];
    const nextSubs = (clip.subtitles || []).filter((_, i) => i !== cueIndex);
    onUpdateClip(clipIndex, { ...clip, subtitles: nextSubs });
  };

  const handleImportSubtitleJson = (clipIndex: number) => {
    setPasteError(null);
    try {
      const rawParsed = parseGeminiJson(pasteSubtitleText) as any;
      const parsed = Array.isArray(rawParsed)
        ? rawParsed
        : Array.isArray(rawParsed?.subtitles)
        ? rawParsed.subtitles
        : null;
      if (!Array.isArray(parsed)) {
        setPasteError('O JSON precisa ser uma lista (array).');
        return;
      }

      let cues: SubtitleCue[] = [];
      if (
        parsed.length > 0 &&
        'subtitles' in parsed[0] &&
        Array.isArray(parsed[0].subtitles)
      ) {
        cues = parsed[0].subtitles;
      } else {
        cues = parsed.filter(
          (item) =>
            item && typeof item.start === 'string' && typeof item.text === 'string'
        );
      }

      if (cues.length === 0) {
        setPasteError(
          'Nenhuma legenda válida encontrada com os campos start, end e text.'
        );
        return;
      }

      onUpdateClip(clipIndex, {
        ...clips[clipIndex],
        subtitles: cues,
      });
      setPasteSubtitleText('');
    } catch {
      setPasteError('JSON inválido. Verifique a formatação colada.');
    }
  };

  // Callout handlers
  const handleAddCallout = (
    clipIndex: number,
    preset?: { emoji: string; text: string }
  ) => {
    const clip = clips[clipIndex];
    const existing = clip.callouts || [];
    const clipStartSec = parseTimeStringToSeconds(clip.start);
    const clipEndSec = parseTimeStringToSeconds(clip.end);

    const lastEndSec =
      existing.length > 0
        ? parseTimeStringToSeconds(existing[existing.length - 1].end)
        : clipStartSec;
    const startSec = Math.min(clipEndSec - 1, lastEndSec + (existing.length > 0 ? 1 : 0.5));
    const endSec = Math.min(clipEndSec, Math.max(startSec + 1, startSec + 3.5));

    const nextCallout: CalloutCue = {
      start: formatSecondsToTime(Math.max(clipStartSec, startSec), true),
      end: formatSecondsToTime(endSec, true),
      emoji: preset ? preset.emoji : '👀',
      text: preset ? preset.text : 'Olha isso!',
    };

    onUpdateClip(clipIndex, {
      ...clip,
      callouts: [...existing, nextCallout],
    });
  };

  const handleCalloutChange = (
    clipIndex: number,
    calloutIndex: number,
    field: keyof CalloutCue,
    value: string
  ) => {
    const clip = clips[clipIndex];
    const nextCallouts = [...(clip.callouts || [])];
    nextCallouts[calloutIndex] = { ...nextCallouts[calloutIndex], [field]: value };
    onUpdateClip(clipIndex, { ...clip, callouts: nextCallouts });
  };

  const handleRemoveCallout = (clipIndex: number, calloutIndex: number) => {
    const clip = clips[clipIndex];
    const nextCallouts = (clip.callouts || []).filter((_, i) => i !== calloutIndex);
    onUpdateClip(clipIndex, { ...clip, callouts: nextCallouts });
  };

  const toggleTab = (index: number, tab: 'subtitles' | 'callouts') => {
    onSelectClip(index);
    setPasteError(null);
    if (expandedPanel && expandedPanel.index === index && expandedPanel.tab === tab) {
      setExpandedPanel(null);
    } else {
      setExpandedPanel({ index, tab });
    }
  };

  if (clips.length === 0) return null;

  return (
    <div className="space-y-4">
      {clips.map((clip, index) => {
        const isSelected = selectedClipIndex === index;
        const isSubsExpanded =
          expandedPanel?.index === index && expandedPanel.tab === 'subtitles';
        const isCalloutsExpanded =
          expandedPanel?.index === index && expandedPanel.tab === 'callouts';
        const startSec = parseTimeStringToSeconds(clip.start);
        const endSec = parseTimeStringToSeconds(clip.end);
        const durationSec = Math.max(0, endSec - startSec);
        const subtitleCount = (clip.subtitles || []).length;
        const calloutCount = (clip.callouts || []).length;
        const { detectedMode } = resolveClipSubtitles(clip);

        return (
          <div
            key={index}
            className={`rounded-xl border transition-colors ${
              isSelected
                ? 'bg-[#162347] border-blue-400'
                : 'bg-[#0F1933] border-blue-900/60 hover:border-blue-700'
            }`}
          >
            <div className="p-5">
              {/* Top Row */}
              <div className="flex items-start justify-between gap-4 mb-2">
                <button
                  type="button"
                  onClick={() => onSelectClip(index)}
                  className="text-left group flex-1 min-w-0"
                >
                  <h3 className="font-semibold text-base text-white group-hover:text-blue-200 transition-colors truncate">
                    {index + 1}. {clip.title}
                  </h3>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-200 mt-1 font-mono tabular-nums">
                    <span className="inline-flex items-center gap-1 text-blue-300">
                      <Clock size={12} />
                      {clip.start} – {clip.end}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{formatSecondsToTime(durationSec)}</span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={
                        subtitleCount > 0 ? 'text-emerald-300' : 'text-amber-300'
                      }
                    >
                      {subtitleCount > 0
                        ? `${subtitleCount} legendas`
                        : 'Sem legendas'}
                    </span>
                    {calloutCount > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-amber-300">
                          {calloutCount} gancho(s)
                        </span>
                      </>
                    )}
                  </div>
                </button>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onSelectClip(index)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors flex items-center gap-1 whitespace-nowrap text-white ${
                      isSelected
                        ? 'bg-blue-600 border-blue-400'
                        : 'bg-[#091024] border-blue-900/70 hover:bg-[#1b2b57]'
                    }`}
                  >
                    <Eye size={13} />
                    {isSelected ? 'Na Prévia' : 'Prévia'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteClip(index)}
                    className="p-1.5 rounded-lg text-slate-200 hover:text-red-300 hover:bg-[#091024] transition-colors"
                    title="Remover corte"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>

              {clip.description && (
                <p className="text-slate-200 text-sm mb-4 line-clamp-2 leading-relaxed">
                  {clip.description}
                </p>
              )}

              {/* Action Row: Python Colab Generator + Editors */}
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => handleDownloadPython(clip, index)}
                  className="flex-1 min-w-[175px] flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg text-sm font-semibold bg-blue-600 hover:bg-blue-500 text-white transition-colors whitespace-nowrap"
                >
                  <FileCode2 size={16} />
                  {exportSettings.aspectRatio === '9:16'
                    ? 'Gerar Python (.py) 9:16'
                    : 'Gerar Python (.py) 16:9'}
                </button>

                <button
                  type="button"
                  onClick={() => handleDownloadNotebook(clip, index)}
                  className="flex items-center gap-1.5 py-2.5 px-3 rounded-lg text-xs font-semibold bg-[#091024] hover:bg-[#1b2b57] border border-blue-800 text-white transition-colors whitespace-nowrap"
                  title="Baixar Notebook pronto para abrir no Google Colab"
                >
                  <BookOpen size={14} className="text-blue-300" />
                  Colab (.ipynb)
                </button>

                <button
                  type="button"
                  onClick={() => toggleTab(index, 'subtitles')}
                  className={`flex items-center gap-1.5 py-2.5 px-3 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap text-white ${
                    isSubsExpanded
                      ? 'bg-blue-700 border-blue-400'
                      : 'bg-[#091024] hover:bg-[#1b2b57] border-blue-800'
                  }`}
                >
                  <Subtitles size={15} className="text-blue-300" />
                  Legendas ({subtitleCount})
                  {isSubsExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>

                <button
                  type="button"
                  onClick={() => toggleTab(index, 'callouts')}
                  className={`flex items-center gap-1.5 py-2.5 px-3 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap text-white ${
                    isCalloutsExpanded
                      ? 'bg-blue-700 border-blue-400'
                      : 'bg-[#091024] hover:bg-[#1b2b57] border-blue-800'
                  }`}
                >
                  <MessageSquareQuote size={15} className="text-amber-300" />
                  Ganchos ({calloutCount})
                  {isCalloutsExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>

                {subtitleCount > 0 && (
                  <button
                    type="button"
                    onClick={() => handleDownloadSrt(clip)}
                    className="flex items-center gap-1.5 py-2.5 px-3 rounded-lg text-xs font-medium bg-[#091024] hover:bg-[#1b2b57] border border-blue-800 text-white transition-colors whitespace-nowrap"
                    title="Baixar arquivo de legendas .SRT"
                  >
                    <FileText size={14} />
                    .SRT
                  </button>
                )}
              </div>
            </div>

            {/* Expandable Subtitle Editor & Local JSON Importer */}
            {isSubsExpanded && (
              <div className="border-t border-blue-900/60 bg-[#091024] p-5 rounded-b-xl space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold text-white">
                      Legendas do Corte
                    </h4>
                    <p className="text-xs text-slate-200">
                      Edite cada trecho ou cole um JSON de legendas gerado pelo Gemini.
                    </p>
                  </div>

                  <div className="flex items-center gap-2 text-xs">
                    <span className="text-slate-200">Referência de tempo:</span>
                    <select
                      value={clip.subtitleTimingMode || 'auto'}
                      onChange={(e) =>
                        onUpdateClip(index, {
                          ...clip,
                          subtitleTimingMode: e.target.value as
                            | 'auto'
                            | 'absolute'
                            | 'relative',
                        })
                      }
                      className="bg-[#0F1933] border border-blue-800 text-white rounded-md px-2 py-1 text-xs outline-none focus:border-blue-400"
                    >
                      <option value="auto">
                        Auto ({detectedMode === 'relative' ? 'Relativo' : 'Absoluto'})
                      </option>
                      <option value="absolute">Absoluto (vídeo completo)</option>
                      <option value="relative">Relativo (00:00 do corte)</option>
                    </select>
                  </div>
                </div>

                {/* Cue list */}
                <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                  {(clip.subtitles || []).length === 0 ? (
                    <div className="text-xs text-slate-200 py-4 text-center border border-dashed border-blue-900 rounded-lg">
                      Nenhuma legenda neste corte ainda. Adicione manualmente ou cole o JSON abaixo.
                    </div>
                  ) : (
                    (clip.subtitles || []).map((cue, cueIdx) => (
                      <div
                        key={cueIdx}
                        className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 bg-[#0F1933] p-2 rounded-lg border border-blue-900/60"
                      >
                        <div className="flex items-center gap-1.5 shrink-0">
                          <input
                            type="text"
                            value={cue.start}
                            onChange={(e) =>
                              handleCueChange(index, cueIdx, 'start', e.target.value)
                            }
                            className="w-20 bg-[#091024] border border-blue-800 rounded px-2 py-1 text-xs font-mono tabular-nums text-white outline-none focus:border-blue-400"
                            placeholder="00:10.0"
                          />
                          <span className="text-slate-200 text-xs">→</span>
                          <input
                            type="text"
                            value={cue.end}
                            onChange={(e) =>
                              handleCueChange(index, cueIdx, 'end', e.target.value)
                            }
                            className="w-20 bg-[#091024] border border-blue-800 rounded px-2 py-1 text-xs font-mono tabular-nums text-white outline-none focus:border-blue-400"
                            placeholder="00:12.5"
                          />
                        </div>
                        <input
                          type="text"
                          value={cue.text}
                          onChange={(e) =>
                            handleCueChange(index, cueIdx, 'text', e.target.value)
                          }
                          className="flex-1 bg-[#091024] border border-blue-800 rounded px-2.5 py-1 text-xs text-white outline-none focus:border-blue-400"
                          placeholder="Texto da legenda..."
                        />
                        <button
                          type="button"
                          onClick={() => handleRemoveCue(index, cueIdx)}
                          className="p-1.5 text-slate-200 hover:text-red-300 self-end sm:self-center"
                          title="Remover linha"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => handleAddCue(index)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-300 hover:text-white"
                >
                  <Plus size={14} />
                  Adicionar linha de legenda
                </button>

                {/* Quick Paste JSON for this clip */}
                <div className="pt-3 border-t border-blue-900/60 space-y-2">
                  <label className="block text-xs font-medium text-white">
                    Colar JSON de legendas apenas para este corte:
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <textarea
                      rows={2}
                      value={pasteSubtitleText}
                      onChange={(e) => setPasteSubtitleText(e.target.value)}
                      placeholder='[{"start": "00:10.0", "end": "00:12.2", "text": "Olha esse detalhe"}]'
                      className="flex-1 bg-[#0F1933] border border-blue-800 rounded-lg p-2.5 text-xs font-mono text-white placeholder:text-slate-300 outline-none focus:border-blue-400 resize-y"
                    />
                    <button
                      type="button"
                      onClick={() => handleImportSubtitleJson(index)}
                      className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold rounded-lg transition-colors shrink-0 self-start sm:self-stretch"
                    >
                      Aplicar Legendas
                    </button>
                  </div>
                  {pasteError && (
                    <p className="text-xs text-red-300">{pasteError}</p>
                  )}
                </div>
              </div>
            )}

            {/* Expandable Top-Left Viral Callouts Editor */}
            {isCalloutsExpanded && (
              <div className="border-t border-blue-900/60 bg-[#091024] p-5 rounded-b-xl space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold text-white">
                      Ganchos no Canto Superior Esquerdo (Opcional)
                    </h4>
                    <p className="text-xs text-slate-200">
                      Adicione frases curtas ou emojis em momentos estratégicos para aumentar retenção.
                    </p>
                  </div>

                  <a
                    href="https://clubmartech.com.br/ferramenta/emojis/"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-300 hover:text-white underline"
                  >
                    <ExternalLink size={13} />
                    Biblioteca de Emojis
                  </a>
                </div>

                {/* 1-Click Viral Phrase Presets */}
                <div className="space-y-1.5">
                  <span className="block text-[11px] text-slate-200">
                    Adicionar frase rápida (1 clique):
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {CALLOUT_PRESETS.map((preset) => (
                      <button
                        key={preset.text}
                        type="button"
                        onClick={() => handleAddCallout(index, preset)}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-[#0F1933] hover:bg-blue-600 border border-blue-800 text-white transition-colors whitespace-nowrap"
                      >
                        {preset.emoji} {preset.text}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Quick Emoji Palette */}
                <div className="space-y-1.5">
                  <span className="block text-[11px] text-slate-200">
                    Inserir apenas emoji/reação (ou cole qualquer emoji copiado):
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_EMOJIS.map((em) => (
                      <button
                        key={em}
                        type="button"
                        onClick={() =>
                          handleAddCallout(index, { emoji: em, text: '' })
                        }
                        className="w-8 h-8 rounded-lg text-base bg-[#0F1933] hover:bg-blue-600 border border-blue-800 flex items-center justify-center transition-colors"
                        title={`Inserir ${em}`}
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Callout Cue List */}
                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {(clip.callouts || []).length === 0 ? (
                    <div className="text-xs text-slate-200 py-4 text-center border border-dashed border-blue-900 rounded-lg">
                      Nenhum gancho adicionado ainda. Clique em uma frase rápida acima para inserir.
                    </div>
                  ) : (
                    (clip.callouts || []).map((co, coIdx) => (
                      <div
                        key={coIdx}
                        className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 bg-[#0F1933] p-2 rounded-lg border border-blue-900/60"
                      >
                        <div className="flex items-center gap-1.5 shrink-0">
                          <input
                            type="text"
                            value={co.start}
                            onChange={(e) =>
                              handleCalloutChange(index, coIdx, 'start', e.target.value)
                            }
                            className="w-20 bg-[#091024] border border-blue-800 rounded px-2 py-1 text-xs font-mono tabular-nums text-white outline-none focus:border-blue-400"
                            placeholder="00:10.0"
                          />
                          <span className="text-slate-200 text-xs">→</span>
                          <input
                            type="text"
                            value={co.end}
                            onChange={(e) =>
                              handleCalloutChange(index, coIdx, 'end', e.target.value)
                            }
                            className="w-20 bg-[#091024] border border-blue-800 rounded px-2 py-1 text-xs font-mono tabular-nums text-white outline-none focus:border-blue-400"
                            placeholder="00:13.5"
                          />
                        </div>
                        <input
                          type="text"
                          value={co.emoji || ''}
                          onChange={(e) =>
                            handleCalloutChange(index, coIdx, 'emoji', e.target.value)
                          }
                          className="w-14 text-center bg-[#091024] border border-blue-800 rounded px-2 py-1 text-sm text-white outline-none focus:border-blue-400"
                          placeholder="👀"
                          title="Emoji (cole ou digite)"
                        />
                        <input
                          type="text"
                          value={co.text}
                          onChange={(e) =>
                            handleCalloutChange(index, coIdx, 'text', e.target.value)
                          }
                          className="flex-1 bg-[#091024] border border-blue-800 rounded px-2.5 py-1 text-xs text-white outline-none focus:border-blue-400"
                          placeholder="Ex: Olha isso! / Anota essa aí!"
                        />
                        <button
                          type="button"
                          onClick={() => handleRemoveCallout(index, coIdx)}
                          className="p-1.5 text-slate-200 hover:text-red-300 self-end sm:self-center"
                          title="Remover gancho"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => handleAddCallout(index)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-300 hover:text-white"
                >
                  <Plus size={14} />
                  Adicionar gancho personalizado
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};
