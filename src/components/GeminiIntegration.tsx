import React, { useMemo, useState } from 'react';
import {
  Copy,
  ExternalLink,
  Check,
  Youtube,
  Loader2,
  AlertCircle,
  Captions,
} from 'lucide-react';

interface GeminiIntegrationProps {
  youtubeUrl: string;
}

export const GeminiIntegration: React.FC<GeminiIntegrationProps> = ({ youtubeUrl }) => {
  const [copied, setCopied] = useState(false);
  const [includeRealTimeCues, setIncludeRealTimeCues] = useState(true);
  const [isFetchingYt, setIsFetchingYt] = useState(false);
  const [ytTranscriptText, setYtTranscriptText] = useState<string | null>(null);
  const [ytError, setYtError] = useState<string | null>(null);

  const promptText = useMemo(() => {
    const ytLine = youtubeUrl.trim()
      ? `\nLINK DO VÍDEO NO YOUTUBE: ${youtubeUrl.trim()}\n`
      : '';

    const ytTranscriptBlock = ytTranscriptText
      ? `\nTRANSCRIÇÃO OFICIAL DO YOUTUBE COM TIMESTAMPS:\n${ytTranscriptText}\n`
      : '';

    if (includeRealTimeCues) {
      return `Assista a este vídeo${
        youtubeUrl.trim() ? ' (via link do YouTube abaixo ou arquivo enviado)' : ''
      } e analise o potencial viral para formato vertical 9:16 (YouTube Shorts, Reels, TikTok). Identifique de 3 a 7 trechos independentes.
${ytLine}${ytTranscriptBlock}
REGRAS CRÍTICAS DE CORTE E LEGENDA EM TEMPO REAL:
1. Cada trecho DEVE ter um arco narrativo completo e terminar exatamente no fim de uma frase ou pensamento concluído.
2. Para cada trecho, gere também o campo "cues" com a transcrição em TEMPO REAL sincronizada com o áudio falado, dividida em blocos curtos de 2 a 5 palavras (ideais para legendas dinâmicas na vertical).
3. Dentro de "cues", os campos "start" e "end" devem estar em SEGUNDOS RELATIVOS ao início do corte (ex: 0.0 até a duração total do corte).
4. Nunca use aspas duplas (") dentro dos textos de "title", "description" ou "text" — use aspas simples (') se precisar citar uma fala.

Retorne ESTRITAMENTE um array JSON válido, sem markdown e sem texto extra fora do JSON:
[
  {
    "title": "Título viral chamativo em português",
    "start": "MM:SS",
    "end": "MM:SS",
    "description": "1. Gatilho psicológico. 2. Motivo de retenção. 3. Melhor gancho inicial.",
    "cues": [
      { "start": 0.0, "end": 1.6, "text": "primeiras palavras do corte" },
      { "start": 1.6, "end": 3.4, "text": "continuação sincronizada" }
    ]
  }
]`;
    }

    return `Assista a este vídeo e analise o potencial viral para formato vertical 9:16 (Shorts, Reels, TikTok). Identifique de 3 a 7 trechos independentes.
${ytLine}${ytTranscriptBlock}
REGRAS CRÍTICAS DE TIMESTAMP:
- Cada segmento DEVE ter um arco narrativo completo.
- O timestamp "end" DEVE coincidir estritamente com o fim completo de uma frase ou pensamento concluído.
- Nunca corte uma frase pela metade.

Retorne ESTRITAMENTE um array JSON válido, sem markdown e sem texto extra fora do JSON:
[
  {
    "title": "Título viral chamativo em português",
    "start": "MM:SS",
    "end": "MM:SS",
    "description": "1. Gatilho psicológico. 2. Motivo de retenção. 3. Melhor gancho inicial."
  }
]`;
  }, [youtubeUrl, includeRealTimeCues, ytTranscriptText]);

  const handleCopy = () => {
    navigator.clipboard.writeText(promptText);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleAttachYoutubeTranscript = async () => {
    if (!youtubeUrl.trim()) {
      setYtError('Informe o link do YouTube no Passo 01 acima primeiro.');
      return;
    }

    setIsFetchingYt(true);
    setYtError(null);

    try {
      const res = await fetch('/api/youtube/transcript', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ youtubeUrl: youtubeUrl.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Não foi possível obter a transcrição do YouTube.');
      }

      const formatted = (data.segments as Array<{ start: number; text: string }>)
        .map((s) => {
          const m = Math.floor(s.start / 60);
          const sec = (s.start % 60).toFixed(1).padStart(4, '0');
          return `[${m.toString().padStart(2, '0')}:${sec}] ${s.text}`;
        })
        .join('\n')
        .slice(0, 45000);

      setYtTranscriptText(formatted);
    } catch (err) {
      setYtError(err instanceof Error ? err.message : 'Falha ao buscar transcrição do YouTube.');
    } finally {
      setIsFetchingYt(false);
    }
  };

  return (
    <section
      id="analise-ia"
      className="bg-[#131924] rounded-xl p-6 border border-[#232C3B] space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-white">
            02. Gerar Prompt para o Gemini (Sem Chave de API)
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            Envie o vídeo (se tiver menos de 5 min) ou o link do YouTube direto no chat do Gemini para ele assistir e gerar o JSON com cortes e legendas em tempo real.
          </p>
        </div>
      </div>

      {/* Options row */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-lg bg-[#0B0F17] border border-[#232C3B]">
        <label className="flex items-center gap-2 text-xs font-medium text-slate-200 cursor-pointer">
          <input
            type="checkbox"
            checked={includeRealTimeCues}
            onChange={(e) => setIncludeRealTimeCues(e.target.checked)}
            className="rounded accent-cyan-500"
          />
          <Captions size={15} className="text-cyan-400" />
          Incluir legendas em tempo real (<span className="font-mono text-cyan-400">cues</span>) no JSON gerado
        </label>

        <div className="flex items-center gap-2">
          {ytTranscriptText && (
            <button
              type="button"
              onClick={() => setYtTranscriptText(null)}
              className="text-xs text-slate-400 hover:text-white underline"
            >
              Remover transcrição anexada
            </button>
          )}
          <button
            type="button"
            onClick={handleAttachYoutubeTranscript}
            disabled={isFetchingYt || !youtubeUrl.trim()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#131924] hover:bg-slate-800 border border-[#232C3B] disabled:opacity-45 disabled:cursor-not-allowed text-xs text-slate-200 transition-colors whitespace-nowrap"
            title="Puxa a transcrição nativa do YouTube (sem API) e anexa no prompt para máxima precisão"
          >
            {isFetchingYt ? (
              <>
                <Loader2 size={13} className="animate-spin text-cyan-400" />
                Buscando transcrição...
              </>
            ) : (
              <>
                <Youtube size={13} className="text-rose-400" />
                {ytTranscriptText ? 'Transcrição YouTube Anexada' : 'Anexar Transcrição do YouTube'}
              </>
            )}
          </button>
        </div>
      </div>

      {ytError && (
        <div className="p-3 rounded-lg bg-rose-950/40 border border-rose-800/70 text-rose-200 text-xs flex items-start gap-2">
          <AlertCircle size={14} className="shrink-0 mt-0.5 text-rose-400" />
          <span>{ytError}</span>
        </div>
      )}

      {/* Prompt Preview */}
      <div className="bg-[#0B0F17] p-4 rounded-lg border border-[#232C3B] relative">
        <pre className="text-xs text-slate-300 whitespace-pre-wrap font-mono break-words pr-10 max-h-60 overflow-y-auto leading-relaxed">
          {promptText}
        </pre>
        <button
          type="button"
          onClick={handleCopy}
          className="absolute top-3 right-3 p-2 bg-[#131924] hover:bg-slate-800 border border-[#232C3B] rounded-md transition-colors text-slate-200"
          title="Copiar Prompt"
        >
          {copied ? <Check size={15} className="text-emerald-400" /> : <Copy size={15} />}
        </button>
      </div>

      {/* Action Buttons: Generate/Copy Prompt + Link to Gemini */}
      <div className="flex flex-col sm:flex-row gap-3">
        <button
          type="button"
          onClick={handleCopy}
          className="flex-1 flex items-center justify-center gap-2 bg-[#1C2434] hover:bg-slate-800 border border-[#232C3B] text-white text-sm font-medium py-2.5 px-4 rounded-lg transition-colors whitespace-nowrap"
        >
          {copied ? <Check size={16} className="text-emerald-400" /> : <Copy size={16} />}
          {copied ? 'Prompt Copiado!' : 'Gerar e Copiar Prompt'}
        </button>

        <a
          href="https://gemini.google.com/app"
          target="_blank"
          rel="noreferrer"
          className="flex-1 flex items-center justify-center gap-2 bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-sm font-semibold py-2.5 px-4 rounded-lg transition-colors whitespace-nowrap"
        >
          <ExternalLink size={16} />
          Abrir Gemini Chat (Assiste o Vídeo)
        </a>
      </div>
    </section>
  );
};
