import React, { useMemo, useState } from 'react';
import { Copy, ExternalLink, Check, Subtitles, Sparkles, MessageSquarePlus } from 'lucide-react';
import { ClipSegment } from '../types';

interface GeminiIntegrationProps {
  clips: ClipSegment[];
  youtubeUrl: string;
}

type PromptMode = 'full' | 'subtitles-only';
type CaptionPacing = 'youtube-strict' | 'short' | 'sentence';
type CaptionLanguage = 'pt' | 'original';

export const GeminiIntegration: React.FC<GeminiIntegrationProps> = ({
  clips,
  youtubeUrl,
}) => {
  const [copied, setCopied] = useState(false);
  const [promptMode, setPromptMode] = useState<PromptMode>('full');
  const [pacing, setPacing] = useState<CaptionPacing>('youtube-strict');
  const [language, setLanguage] = useState<CaptionLanguage>('pt');
  const [includeCallouts, setIncludeCallouts] = useState<boolean>(true);

  const promptText = useMemo(() => {
    const hasYoutube = youtubeUrl.trim().length > 0;
    const sourceLine = hasYoutube
      ? `Link do vídeo no YouTube: ${youtubeUrl.trim()}\n`
      : '';

    const langRule =
      language === 'pt'
        ? 'Write all titles, descriptions, and subtitle text in natural Brazilian Portuguese (PT-BR).'
        : 'Keep subtitle text in the exact original spoken language of the video, while titles/descriptions can be in Portuguese.';

    const sourceSyncRule = hasYoutube
      ? 'CRITICAL SYNC RULE (YOUTUBE TRANSCRIPT): Because this video comes from YouTube, DO NOT watch the video to estimate timestamps manually. Base every clip timestamp and every subtitle "start"/"end" STRICTLY on the official YouTube transcript/captions timestamps.'
      : 'If this video comes from YouTube, DO NOT watch the video to estimate timestamps manually — base every timestamp STRICTLY on the YouTube transcript/captions timestamps. Only transcribe by listening if no YouTube transcript exists.';

    const pacingRule =
      pacing === 'youtube-strict'
        ? 'Preserve the exact timestamps and natural segment boundaries from the YouTube transcript/captions directly, WITHOUT imposing an artificial word-count or line-count limit per cue (never re-split or shift timestamps arbitrarily; keep exact transcript timing so audio and text stay 100% synced even past 1:15+).'
        : pacing === 'short'
        ? 'Split subtitles into short captions of 2 to 5 words per cue, anchored to the exact YouTube transcript timestamps without drifting over time.'
        : 'Split subtitles into readable phrases aligned directly with the YouTube transcript timestamps.';

    const calloutRule = includeCallouts
      ? `\nOPTIONAL TOP-LEFT VIRAL CALLOUTS ("callouts"):
- For each clip, identify 1 to 3 strategic moments (2 to 4 seconds each) where a short reaction popup in the top-left corner will boost curiosity, surprise, or retention.
- You have full creative freedom to craft original, short, context-specific Portuguese attention hooks (2 to 5 words max) that fit the exact moment in the video. As inspiration/examples only (do NOT limit yourself to these): "Olha isso!", "Anota essa aí!", "Quem é ele(a)?", "Para tudo!", "É sério isso mesmo?", "Wowww!!!", "Inacreditável!", "Ninguém percebeu isso!", "Espera o final!", "Que virada!".
- Pair each callout with 1 matching expressive emoji (e.g. "👀", "✍️", "🤔", "🛑", "😱", "🤯", "🔥", "🚨", "💡", "⚡").`
      : '';

    const calloutJsonSnippet = includeCallouts
      ? `,
    "callouts": [
      { "start": "MM:SS.d", "end": "MM:SS.d", "emoji": "🤯", "text": "Olha isso!" }
    ]`
      : '';

    if (promptMode === 'subtitles-only') {
      const clipRangesText =
        clips.length > 0
          ? clips
              .map(
                (c, i) =>
                  `${i + 1}. "${c.title}" -> start: "${c.start}", end: "${c.end}"`
              )
              .join('\n')
          : '1. "Corte 1" -> start: "00:10", end: "00:45"';

      return `${sourceLine}${sourceSyncRule}

Generate synchronized subtitles ONLY for the specific time intervals listed below:

${clipRangesText}

CRITICAL RULES FOR SUBTITLES:
- ${pacingRule}
- ${langRule}
- Use EXACT video timeline timestamps in "MM:SS.d" or "HH:MM:SS.d" format (example: "01:14.2" to "01:17.8") copied strictly from the YouTube transcript without drift.
- Ensure zero overlapping timestamps.${calloutRule}
- NEVER use unescaped double quotes (") inside any string value; use single quotes (') if quoting speech.
- Return ONLY a valid JSON array (no markdown fences, no code blocks, no extra commentary).

Exact JSON structure:
[
  {
    "clipIndex": 0,
    "title": "Clip Title",
    "subtitles": [
      { "start": "00:10.0", "end": "00:13.4", "text": "Trecho exato conforme a legenda do YouTube" }
    ]${calloutJsonSnippet}
  }
]`;
    }

    return `${sourceLine}${sourceSyncRule}

Analyze the YouTube transcript (and content) for viral potential and behavioral engagement. Identify 3 to 7 standalone segments that work perfectly as Shorts, Reels, or horizontal 16:9 highlights.

CRITICAL RULE FOR CLIP TIMESTAMPS:
- Every segment MUST have a complete, self-contained narrative arc.
- The "end" timestamp MUST coincide strictly with the complete end of a full sentence, a concluded thought, or a natural thematic resolution.
- NEVER cut a sentence mid-way or leave a phrase hanging before its payoff.

CRITICAL RULE FOR SUBTITLES (NO DRIFT):
- ${sourceSyncRule}
- ${pacingRule}
- ${langRule}
- The VERY FIRST subtitle of each clip MUST start right at the clip's "start" timestamp with the exact words spoken at that moment (never skip the opening sentence to the next transcript block).
- Subtitle timestamps MUST match the exact YouTube transcript timeline in "MM:SS.d" or "HH:MM:SS.d" format between the clip's "start" and "end".${calloutRule}

For each segment, identify:
1. A high "Retenção Inicial" hook in the first 3 seconds.
2. A "Social Gap" or curiosity factor driving comments and shares.
3. A complete, provocative thought that stands alone without prior context.

Return strictly a valid JSON array with no markdown formatting, no code blocks, and no extra text outside the JSON structure.
NEVER use unescaped double quotes (") inside any "title", "description", or "text" field — use single quotes (') instead.

Exact JSON structure:
[
  {
    "title": "Catchy Click-Ready Viral Headline in Portuguese",
    "start": "MM:SS",
    "end": "MM:SS",
    "description": "Explicação detalhada: 1. Gatilho psicológico. 2. Por que gera retenção. 3. Sugestão de gancho visual.",
    "subtitles": [
      { "start": "MM:SS.d", "end": "MM:SS.d", "text": "Trecho exato da legenda do YouTube" }
    ]${calloutJsonSnippet}
  }
]`;
  }, [promptMode, pacing, language, includeCallouts, clips, youtubeUrl]);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(promptText);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <section
      id="prompt-gemini"
      className="bg-[#0F1933] rounded-xl p-6 border border-blue-900/60"
    >
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-4">
        <div>
          <h2 className="text-lg font-semibold text-white">
            02. Gerar Prompt para o Gemini (Sem Uso de API)
          </h2>
          <p className="text-sm text-slate-200 mt-1">
            Copie o prompt, envie o link do YouTube (ou vídeo) direto no chat do Gemini e cole o JSON gerado abaixo.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#091024] border border-blue-900/70 rounded-lg self-start">
          <button
            type="button"
            onClick={() => setPromptMode('full')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 text-white ${
              promptMode === 'full'
                ? 'bg-blue-600'
                : 'hover:bg-blue-900/50'
            }`}
          >
            <Sparkles size={14} />
            Cortes + Legendas
          </button>
          <button
            type="button"
            onClick={() => setPromptMode('subtitles-only')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 text-white ${
              promptMode === 'subtitles-only'
                ? 'bg-blue-600'
                : 'hover:bg-blue-900/50'
            }`}
          >
            <Subtitles size={14} />
            Apenas Legendas
          </button>
        </div>
      </div>

      {/* Prompt Customization Bar */}
      <div className="flex flex-wrap items-center gap-4 mb-4 text-xs text-white">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-slate-200">Sincronização:</span>
          <div className="flex flex-wrap items-center gap-1 p-0.5 bg-[#091024] border border-blue-900/70 rounded-md">
            <button
              type="button"
              onClick={() => setPacing('youtube-strict')}
              className={`px-2.5 py-1 rounded transition-colors whitespace-nowrap text-white ${
                pacing === 'youtube-strict'
                  ? 'bg-blue-600 font-semibold'
                  : 'hover:bg-blue-900/50'
              }`}
            >
              Fiel à Legenda do YouTube (Sem Delay)
            </button>
            <button
              type="button"
              onClick={() => setPacing('short')}
              className={`px-2.5 py-1 rounded transition-colors whitespace-nowrap text-white ${
                pacing === 'short'
                  ? 'bg-blue-600 font-semibold'
                  : 'hover:bg-blue-900/50'
              }`}
            >
              Dinâmica (2-5 palavras)
            </button>
            <button
              type="button"
              onClick={() => setPacing('sentence')}
              className={`px-2.5 py-1 rounded transition-colors whitespace-nowrap text-white ${
                pacing === 'sentence'
                  ? 'bg-blue-600 font-semibold'
                  : 'hover:bg-blue-900/50'
              }`}
            >
              Frases completas
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-slate-200">Idioma:</span>
          <div className="flex items-center gap-1 p-0.5 bg-[#091024] border border-blue-900/70 rounded-md">
            <button
              type="button"
              onClick={() => setLanguage('pt')}
              className={`px-2.5 py-1 rounded transition-colors whitespace-nowrap text-white ${
                language === 'pt'
                  ? 'bg-blue-600 font-semibold'
                  : 'hover:bg-blue-900/50'
              }`}
            >
              Português (PT-BR)
            </button>
            <button
              type="button"
              onClick={() => setLanguage('original')}
              className={`px-2.5 py-1 rounded transition-colors whitespace-nowrap text-white ${
                language === 'original'
                  ? 'bg-blue-600 font-semibold'
                  : 'hover:bg-blue-900/50'
              }`}
            >
              Original do vídeo
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setIncludeCallouts((v) => !v)}
          className={`px-3 py-1.5 rounded-md border text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap text-white ${
            includeCallouts
              ? 'bg-blue-600 border-blue-400'
              : 'bg-[#091024] border-blue-900/70 hover:bg-[#162347]'
          }`}
        >
          <MessageSquarePlus size={14} />
          Ganchos Topo Esquerdo: {includeCallouts ? 'Incluídos' : 'Opcional (Desativado)'}
        </button>
      </div>

      <div className="space-y-4">
        <div className="bg-[#091024] p-4 rounded-lg border border-blue-900/60 relative">
          <pre className="text-xs text-white whitespace-pre-wrap font-mono break-words max-h-60 overflow-y-auto pr-10 leading-relaxed">
            {promptText}
          </pre>
          <button
            type="button"
            onClick={handleCopy}
            className="absolute top-3 right-3 p-2 bg-[#162347] hover:bg-blue-700 border border-blue-800 rounded-md transition-colors text-white"
            title="Copiar Prompt"
          >
            {copied ? <Check size={16} className="text-emerald-300" /> : <Copy size={16} />}
          </button>
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          <button
            type="button"
            onClick={handleCopy}
            className="flex-1 flex items-center justify-center gap-2 bg-[#162347] hover:bg-blue-800 border border-blue-800 text-white font-semibold py-2.5 px-4 rounded-lg transition-colors whitespace-nowrap"
          >
            {copied ? <Check size={18} className="text-emerald-300" /> : <Copy size={18} />}
            {copied ? 'Prompt Copiado!' : 'Copiar Prompt'}
          </button>

          <a
            href="https://gemini.google.com/app"
            target="_blank"
            rel="noreferrer"
            className="flex-1 flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-500 text-white font-semibold py-2.5 px-4 rounded-lg transition-colors whitespace-nowrap"
          >
            <ExternalLink size={18} />
            Abrir Gemini Chat
          </a>
        </div>
      </div>
    </section>
  );
};
