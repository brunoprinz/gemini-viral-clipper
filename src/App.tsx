import React, { useMemo, useState } from 'react';
import { GeminiIntegration } from './components/GeminiIntegration';
import { ClipList } from './components/ClipList';
import {
  AspectRatioMode,
  ClipSegment,
  DEFAULT_SUBTITLE_STYLE,
  SubtitleStyleConfig,
  VerticalFramingMode,
  VideoMetadata,
} from './types';
import { generateSrtContent, parseTimeStringToSeconds } from './services/timeUtils';
import {
  extractJsonCandidates,
  formatFlexibleClipTimestamp,
  normalizeRawCues,
} from './services/subtitleParser';
import {
  AlertTriangle,
  Check,
  Code2,
  Copy,
  Rocket,
  Upload,
  Video,
  X,
} from 'lucide-react';

const extractRawClipObjects = (parsed: unknown): Record<string, unknown>[] => {
  if (Array.isArray(parsed)) {
    return parsed.filter(
      (item): item is Record<string, unknown> => Boolean(item && typeof item === 'object')
    );
  }
  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    const arrayKeys = ['clips', 'cortes', 'segments', 'trechos', 'videos', 'data', 'results'];
    for (const key of arrayKeys) {
      if (Array.isArray(obj[key])) {
        return (obj[key] as unknown[]).filter(
          (item): item is Record<string, unknown> => Boolean(item && typeof item === 'object')
        );
      }
    }
    // Check any array property
    for (const val of Object.values(obj)) {
      if (Array.isArray(val) && val.length > 0 && typeof val[0] === 'object') {
        return val.filter(
          (item): item is Record<string, unknown> => Boolean(item && typeof item === 'object')
        );
      }
    }
    if ('start' in obj || 'inicio' in obj || 'startTime' in obj) {
      return [obj];
    }
  }
  return [];
};

const parseClipsArray = (rawText: string): ClipSegment[] => {
  const candidates = extractJsonCandidates(rawText);
  if (candidates.length === 0) {
    throw new Error(
      'Não foi possível encontrar um JSON válido no texto colado (verifique se o Gemini não cortou o final do JSON).'
    );
  }

  for (const candidate of candidates) {
    const rawItems = extractRawClipObjects(candidate);
    if (rawItems.length === 0) continue;

    // Detect if user accidentally pasted a pure subtitle-only array [{start, end, text}]
    const looksLikeSubtitleOnly = rawItems.every(
      (item) => 'text' in item && !('title' in item) && !('titulo' in item)
    );
    if (looksLikeSubtitleOnly) {
      throw new Error(
        'Esse JSON contém apenas legendas ("text"). Cole-o dentro de "Estúdio 9:16 & Legendas" de um corte específico.'
      );
    }

    const mapped = rawItems
      .filter(
        (item) =>
          'start' in item ||
          'inicio' in item ||
          'startTime' in item ||
          'start_time' in item ||
          'from' in item
      )
      .map((obj, idx) => {
        const startRaw = obj.start ?? obj.inicio ?? obj.startTime ?? obj.start_time ?? obj.from;
        const endRaw = obj.end ?? obj.fim ?? obj.endTime ?? obj.end_time ?? obj.to;

        const startStr = formatFlexibleClipTimestamp(startRaw, '00:00');
        const endStr = formatFlexibleClipTimestamp(endRaw, '00:30');
        const startSec = parseTimeStringToSeconds(startStr);
        const endSec = parseTimeStringToSeconds(endStr);
        const duration = Math.max(1, endSec - startSec);

        const rawCues =
          obj.cues ?? obj.subtitles ?? obj.captions ?? obj.legendas ?? obj.transcript;
        const cues = Array.isArray(rawCues)
          ? normalizeRawCues(rawCues, startSec, duration)
          : undefined;

        return {
          title: String(
            obj.title ?? obj.titulo ?? obj.name ?? obj.nome ?? obj.headline ?? `Corte Viral ${idx + 1}`
          ),
          start: startStr,
          end: endStr,
          description: String(
            obj.description ?? obj.descricao ?? obj.summary ?? obj.motivo ?? obj.reason ?? ''
          ),
          cues,
          subtitleSource: cues && cues.length > 0 ? ('video' as const) : undefined,
        };
      });

    if (mapped.length > 0) return mapped;
  }

  throw new Error(
    'O JSON foi lido, mas não contém campos "start" e "end" de cortes válidos.'
  );
};

export default function App() {
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoMeta, setVideoMeta] = useState<VideoMetadata | null>(null);
  const [jsonInput, setJsonInput] = useState('');
  const [clips, setClips] = useState<ClipSegment[]>([]);
  const [parseError, setParseError] = useState<string | null>(null);

  // Global vertical 9:16 and subtitle settings
  const [defaultAspectRatio, setDefaultAspectRatio] = useState<AspectRatioMode>('9:16');
  const [defaultFramingMode, setDefaultFramingMode] = useState<VerticalFramingMode>('crop');
  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStyleConfig>(DEFAULT_SUBTITLE_STYLE);

  // Cloud Export (Google Colab) state
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [isCopiedPayload, setIsCopiedPayload] = useState(false);
  const [isCopiedStep1, setIsCopiedStep1] = useState(false);
  const [isCopiedScript, setIsCopiedScript] = useState(false);
  const [youtubeUrlInput, setYoutubeUrlInput] = useState('');

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      if (videoUrl) URL.revokeObjectURL(videoUrl);
      const nextUrl = URL.createObjectURL(file);
      setVideoFile(file);
      setVideoUrl(nextUrl);
      setVideoMeta({
        name: file.name,
        duration: 0,
        width: 0,
        height: 0,
      });
    }
  };

  const handleVideoLoadedMetadata = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    const vid = e.currentTarget;
    if (videoFile) {
      setVideoMeta({
        name: videoFile.name,
        duration: vid.duration,
        width: vid.videoWidth,
        height: vid.videoHeight,
      });
    }
  };

  const handleJsonPaste = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    setJsonInput(val);
    setParseError(null);

    if (!val.trim()) {
      setClips([]);
      return;
    }

    try {
      const parsed = parseClipsArray(val);
      if (parsed.length > 0) {
        setClips(parsed);
      }
    } catch {
      // Allow user to finish typing/pasting
    }
  };

  const manualParse = () => {
    try {
      const parsed = parseClipsArray(jsonInput);
      setClips(parsed);
      setParseError(null);
    } catch (err) {
      setParseError(
        err instanceof Error
          ? err.message
          : 'Formato JSON inválido. Verifique se corresponde ao exemplo gerado pelo Gemini.'
      );
    }
  };

  const handleUpdateClip = (index: number, updated: Partial<ClipSegment>) => {
    setClips((prev) =>
      prev.map((clip, idx) => (idx === index ? { ...clip, ...updated } : clip))
    );
  };

  const handleUpdateSubtitleStyle = (updated: Partial<SubtitleStyleConfig>) => {
    setSubtitleStyle((prev) => ({ ...prev, ...updated }));
  };

  // Structured Colab Payload including 9:16 vertical config, subtitle styling & cues/SRT
  const colabPayload = useMemo(() => {
    const fontSizeMap: Record<SubtitleStyleConfig['fontSize'], number> = {
      xxs: 36,
      xs: 44,
      sm: 52,
      md: 62,
      lg: 74,
    };
    const positionMap: Record<
      SubtitleStyleConfig['position'],
      { alignment: number; marginV: number }
    > = {
      top: { alignment: 8, marginV: 240 },
      middle: { alignment: 5, marginV: 0 },
      bottom: { alignment: 2, marginV: 440 },
      lower: { alignment: 2, marginV: 310 },
      lowest: { alignment: 2, marginV: 190 },
    };
    const posCfg = positionMap[subtitleStyle.position] ?? positionMap.lower;

    // Convert #RRGGBB to ASS &HBBGGRR&
    const hex = (subtitleStyle.highlightColor || '#FACC15').replace('#', '');
    const assHighlightColor =
      hex.length === 6
        ? `&H${hex.slice(4, 6)}${hex.slice(2, 4)}${hex.slice(0, 2)}&`.toUpperCase()
        : '&H15CCFA&';

    return {
      videoUrl: youtubeUrlInput.trim() || 'https://www.youtube.com/watch?v=ciQOEETOSqc',
      burnSubtitles: subtitleStyle.enabled,
      subtitleStyle: {
        fontSize: fontSizeMap[subtitleStyle.fontSize] ?? 52,
        alignment: posCfg.alignment,
        marginV: posCfg.marginV,
        preset: subtitleStyle.preset,
        highlightColorAss: assHighlightColor,
      },
      cuts: clips.map((clip, index) => {
        const formattedCues =
          clip.cues && clip.cues.length > 0
            ? clip.cues.map((c) => ({
                start: c.start,
                end: c.end,
                text: subtitleStyle.uppercase ? c.text.toUpperCase() : c.text,
              }))
            : [];
        return {
          id: index + 1,
          title: clip.title,
          start: clip.start,
          end: clip.end,
          aspectRatio: clip.aspectRatio || defaultAspectRatio,
          framingMode: clip.framingMode || defaultFramingMode,
          cropX: clip.cropX ?? 50,
          cues: formattedCues,
          srt: formattedCues.length > 0 ? generateSrtContent(clip.cues || []) : '',
        };
      }),
    };
  }, [youtubeUrlInput, clips, defaultAspectRatio, defaultFramingMode, subtitleStyle]);

  const colabPythonScript = useMemo(() => {
    const serializedPayload = JSON.stringify(colabPayload, null, 2)
      .replace(/\\/g, '\\\\')
      .replace(/"""/g, '\\"\\"\\"');

    return `import json
import os
import re
import subprocess
import sys
import yt_dlp

# ==========================================
# PAYLOAD GERADO AUTOMATICAMENTE (9:16 + LEGENDAS ASS COM DESTAQUE)
# ==========================================
dados_payload = """${serializedPayload}"""
# ==========================================

config = json.loads(dados_payload)
url_video = config["videoUrl"]
burn_subtitles = config.get("burnSubtitles", True)
sub_cfg = config.get("subtitleStyle", {})
sub_font_size = sub_cfg.get("fontSize", 52)
sub_alignment = sub_cfg.get("alignment", 2)
sub_margin_v = sub_cfg.get("marginV", 310)
sub_preset = sub_cfg.get("preset", "viral-bold")
sub_highlight = sub_cfg.get("highlightColorAss", "&H15CCFA&")
output_original = "/content/video_completo.mp4"

def para_segundos(tempo_str):
    partes = list(map(float, tempo_str.strip().split(':')))
    if len(partes) == 3:
        return partes[0] * 3600 + partes[1] * 60 + partes[2]
    if len(partes) == 2:
        return partes[0] * 60 + partes[1]
    return partes[0]

def fmt_ass_time(sec):
    sec = max(0.0, float(sec))
    h = int(sec // 3600)
    m = int((sec % 3600) // 60)
    s = int(sec % 60)
    cs = int(round((sec - int(sec)) * 100))
    if cs >= 100:
        cs = 99
    return f"{h}:{m:02d}:{s:02d}.{cs:02d}"

def gerar_ass(cues, ass_path, width=1080, height=1920):
    border_style = 3 if sub_preset == "clean-box" else 1
    outline_val = 0 if sub_preset == "clean-box" else (2 if sub_preset == "minimal" else 5)
    shadow_val = 0 if sub_preset == "clean-box" else 3
    header = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {width}
PlayResY: {height}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,DejaVu Sans,{sub_font_size},&H00FFFFFF,&H00FFFFFF,&H00000000,&HAA000000,-1,0,0,0,100,100,0,0,{border_style},{outline_val},{shadow_val},{sub_alignment},80,80,{sub_margin_v},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    lines = []
    for cue in cues:
        st = float(cue.get("start", 0))
        en = max(st + 0.2, float(cue.get("end", st + 1.5)))
        txt = str(cue.get("text", "")).strip()
        if not txt:
            continue
        words = txt.split()
        if sub_preset == "viral-bold" and len(words) > 0:
            dur = en - st
            step = dur / len(words)
            for idx in range(len(words)):
                w_st = st + idx * step
                w_en = st + (idx + 1) * step if idx < len(words) - 1 else en
                styled_words = []
                for j, w in enumerate(words):
                    if j == idx:
                        styled_words.append(f"{{\\\\c{sub_highlight}}}{w}{{\\\\c&HFFFFFF&}}")
                    else:
                        styled_words.append(w)
                lines.append(f"Dialogue: 0,{fmt_ass_time(w_st)},{fmt_ass_time(w_en)},Default,,0,0,0,,{' '.join(styled_words)}")
        else:
            lines.append(f"Dialogue: 0,{fmt_ass_time(st)},{fmt_ass_time(en)},Default,,0,0,0,,{txt}")

    with open(ass_path, "w", encoding="utf-8") as f:
        f.write(header + "\\n".join(lines) + "\\n")

if not os.path.exists(output_original):
    print("Baixando vídeo mestre via yt-dlp...")
    opcoes = {
        'format': 'bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]',
        'outtmpl': output_original,
        'merge_output_format': 'mp4',
        'quiet': False,
        'no_warnings': True
    }
    try:
        with yt_dlp.YoutubeDL(opcoes) as ydl:
            ydl.download([url_video])
        print("Download concluído!")
    except Exception as e:
        print(f"Erro no download: {str(e)}")
        sys.exit(1)
else:
    print("Usando vídeo mestre já existente em /content/")

os.makedirs("/content/legendas", exist_ok=True)
print("\\n--- Processando cortes verticais 9:16 e legendas ---")
for corte in config["cuts"]:
    start_sec = para_segundos(corte["start"])
    end_sec = para_segundos(corte["end"])
    duration = max(0.5, end_sec - start_sec)
    titulo_limpo = re.sub(r'[^A-Za-z0-9À-ÖØ-öø-ÿ_-]+', '_', corte["title"]).strip('_') or f"corte_{corte['id']}"
    aspect_ratio = corte.get("aspectRatio", "9:16")
    framing = corte.get("framingMode", "crop")
    crop_x = corte.get("cropX", 50) / 100.0
    cues = corte.get("cues", [])
    srt_text = corte.get("srt", "")

    nome_arquivo = f"/content/Corte_{corte['id']}_{titulo_limpo}_{aspect_ratio.replace(':', 'x')}.mp4"
    ass_path = f"/content/legendas/Corte_{corte['id']}_{titulo_limpo}.ass"
    srt_path = f"/content/legendas/Corte_{corte['id']}_{titulo_limpo}.srt"

    filters = []
    if aspect_ratio == "9:16":
        if framing == "blur-fit":
            filters.append(
                "split[bg][fg];"
                "[bg]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=20:5,eq=brightness=-0.12[b];"
                "[fg]scale=1080:-2[f];"
                "[b][f]overlay=(W-w)/2:(H-h)/2"
            )
        else:
            filters.append(
                f"crop='min(iw,ih*9/16)':ih:'(iw-min(iw,ih*9/16))*{crop_x:.2f}':0,scale=1080:1920"
            )

    if burn_subtitles and len(cues) > 0:
        if srt_text.strip():
            with open(srt_path, "w", encoding="utf-8") as f:
                f.write(srt_text)
        w_res = 1080 if aspect_ratio == "9:16" else 1280
        h_res = 1920 if aspect_ratio == "9:16" else 720
        gerar_ass(cues, ass_path, w_res, h_res)
        filters.append(f"ass='{ass_path}'")

    cmd = [
        "ffmpeg", "-y",
        "-ss", str(start_sec),
        "-t", str(duration),
        "-i", output_original,
    ]
    if filters:
        vf = ",".join(filters)
        if "[bg][fg]" in vf:
            if burn_subtitles and srt_text.strip():
                cmd += ["-filter_complex", f"{filters[0]}[vtmp];[vtmp]{filters[1]}[vout]", "-map", "[vout]", "-map", "0:a?"]
            else:
                cmd += ["-filter_complex", f"{filters[0]}[vout]", "-map", "[vout]", "-map", "0:a?"]
        else:
            cmd += ["-vf", vf]

    cmd += ["-c:v", "libx264", "-preset", "fast", "-crf", "20", "-c:a", "aac", "-b:a", "128k", nome_arquivo]
    print(f"Renderizando: {nome_arquivo}...")
    subprocess.run(cmd, check=True)

print("\\nSucesso! Atualize a pasta lateral do Colab para baixar os cortes.")`;
  }, [colabPayload]);

  const handleCopyPayload = async () => {
    await navigator.clipboard.writeText(JSON.stringify(colabPayload, null, 2));
    setIsCopiedPayload(true);
    setTimeout(() => setIsCopiedPayload(false), 2000);
  };

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 pb-20">
      {/* 3-Zone Top Bar Contract */}
      <header className="border-b border-[#232C3B] bg-[#0B0F17]/90 backdrop-blur-md sticky top-0 z-40">
        <div className="max-w-6xl mx-auto px-6 py-4 flex items-center justify-between gap-8">
          <a
            href="#envio"
            className="text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            Gemini Viral Clipper
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-400">
            <a
              href="#envio"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Vídeo
            </a>
            <a
              href="#analise-ia"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Prompt Gemini
            </a>
            <a
              href="#json"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Colar JSON
            </a>
            <a
              href="#cortes"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Cortes 9:16
            </a>
          </nav>

          <div className="shrink-0">
            {clips.length > 0 ? (
              <button
                type="button"
                onClick={() => setIsExportModalOpen(true)}
                className="px-4 py-2 text-xs font-semibold text-slate-950 bg-cyan-500 hover:bg-cyan-400 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Exportar no Colab
              </button>
            ) : (
              <a
                href="#envio"
                className="inline-block px-4 py-2 text-xs font-semibold text-slate-950 bg-cyan-500 hover:bg-cyan-400 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Enviar Vídeo
              </a>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-6 py-8 space-y-6">
        {/* Step 01: Upload & YouTube URL */}
        <section
          id="envio"
          className="bg-[#131924] rounded-xl p-6 border border-[#232C3B]"
        >
          <div className="mb-4">
            <h1 className="text-lg font-semibold text-white">
              01. Vídeo Fonte e Link do YouTube
            </h1>
            <p className="text-sm text-slate-400 mt-1">
              Envie o vídeo local para cortar em 9:16 no navegador. Tudo funciona sem depender de chave de API paga.
            </p>
          </div>

          <div className="relative border border-dashed border-[#334155] rounded-xl p-7 text-center hover:border-cyan-500 transition-colors bg-[#0B0F17]">
            <input
              type="file"
              accept="video/*"
              onChange={handleFileUpload}
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
            />
            {videoFile ? (
              <div className="flex flex-col items-center gap-1.5">
                <Video className="w-9 h-9 text-cyan-400" />
                <p className="font-semibold text-white text-sm">{videoFile.name}</p>
                <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-slate-400 font-mono tabular-nums">
                  <span>{(videoFile.size / 1024 / 1024).toFixed(2)} MB</span>
                  {videoMeta && videoMeta.width > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>
                        {videoMeta.width}×{videoMeta.height}
                      </span>
                    </>
                  )}
                  {videoMeta && videoMeta.duration > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{Math.round(videoMeta.duration)}s</span>
                    </>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2 text-slate-400">
                <Upload className="w-9 h-9 text-slate-500" />
                <p className="font-medium text-slate-200 text-sm">
                  Clique ou arraste o vídeo aqui
                </p>
                <p className="text-xs text-slate-500">Suporta MP4, MOV, WEBM</p>
              </div>
            )}
          </div>

          {videoUrl && (
            <div className="mt-4 rounded-xl overflow-hidden bg-black aspect-video max-h-64 mx-auto border border-[#232C3B]">
              <video
                src={videoUrl}
                controls
                onLoadedMetadata={handleVideoLoadedMetadata}
                className="w-full h-full object-contain"
              />
            </div>
          )}

          {/* YouTube Link */}
          <div className="mt-5 pt-4 border-t border-[#232C3B]">
            <label className="block text-xs font-medium text-slate-300 mb-2">
              Link do Vídeo no YouTube (opcional — usado no prompt do Gemini, para puxar legendas nativas ou processar no Google Colab)
            </label>
            <input
              type="text"
              value={youtubeUrlInput}
              onChange={(e) => setYoutubeUrlInput(e.target.value)}
              placeholder="https://www.youtube.com/watch?v=..."
              className="w-full bg-[#0B0F17] border border-[#232C3B] rounded-lg px-3.5 py-2.5 text-sm text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-cyan-500 font-mono"
            />
          </div>
        </section>

        {/* Step 02: Zero-API Prompt + Link to Gemini Chat */}
        <GeminiIntegration youtubeUrl={youtubeUrlInput} />

        {/* Step 03: Paste Gemini JSON (with optional cues embedded!) */}
        <section
          id="json"
          className="bg-[#131924] rounded-xl p-6 border border-[#232C3B]"
        >
          <div className="flex items-center justify-between mb-3">
            <div>
              <h2 className="text-lg font-semibold text-white">
                03. Colar JSON Gerado pelo Gemini
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Aceita o JSON com cortes e também já importa automaticamente o campo <span className="font-mono text-cyan-400">cues</span> (legendas em tempo real) se vier no JSON.
              </p>
            </div>
            <Code2 className="text-slate-500 shrink-0" size={18} />
          </div>

          <textarea
            value={jsonInput}
            onChange={handleJsonPaste}
            placeholder='Cole aqui o array JSON retornado pelo Gemini Chat. Exemplo: [{"title": "Gancho Forte", "start": "00:10", "end": "00:42", "description": "...", "cues": [{"start": 0.0, "end": 1.8, "text": "..."}]}]'
            className="w-full h-36 bg-[#0B0F17] border border-[#232C3B] rounded-lg p-4 font-mono text-xs text-slate-300 placeholder:text-slate-600 focus:outline-none focus:border-cyan-500 resize-y"
          />

          {parseError && (
            <div className="mt-2 text-rose-400 text-xs flex items-center gap-2">
              <AlertTriangle size={14} />
              <span>{parseError}</span>
            </div>
          )}

          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={manualParse}
              className="text-xs font-medium text-cyan-400 hover:text-cyan-300 underline"
            >
              Validar e Carregar JSON
            </button>

            {clips.length > 0 && (
              <button
                type="button"
                onClick={() => setIsExportModalOpen(true)}
                className="flex items-center gap-2 px-4 py-2 rounded-lg bg-[#1C2434] hover:bg-slate-800 border border-[#232C3B] text-slate-200 text-xs font-medium transition-colors whitespace-nowrap"
              >
                <Rocket size={14} className="text-cyan-400" />
                Gerar Script Colab (9:16 + Legendas)
              </button>
            )}
          </div>
        </section>

        {/* Step 04: Clip List with 9:16 Studio & Real-time Subtitles */}
        <ClipList
          clips={clips}
          videoFile={videoFile}
          youtubeUrl={youtubeUrlInput}
          defaultAspectRatio={defaultAspectRatio}
          defaultFramingMode={defaultFramingMode}
          subtitleStyle={subtitleStyle}
          onUpdateClip={handleUpdateClip}
          onUpdateDefaultAspectRatio={setDefaultAspectRatio}
          onUpdateDefaultFramingMode={setDefaultFramingMode}
          onUpdateSubtitleStyle={handleUpdateSubtitleStyle}
        />
      </main>

      {/* Google Colab Export Modal */}
      {isExportModalOpen && (
        <div className="fixed inset-0 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4 z-50 overflow-y-auto">
          <div className="bg-[#131924] border border-[#232C3B] rounded-2xl p-6 max-w-3xl w-full shadow-2xl space-y-5 my-8">
            <div className="flex justify-between items-center border-b border-[#232C3B] pb-3">
              <div className="flex items-center gap-2.5 text-cyan-400">
                <Code2 size={20} />
                <h3 className="text-base font-semibold text-white">
                  Central de Exportação em Nuvem (Google Colab 9:16 + Legendas)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsExportModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800"
              >
                <X size={18} />
              </button>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed">
              O script Python abaixo usa FFmpeg no Google Colab para baixar o vídeo do YouTube, recortar os trechos, converter para 9:16 (Crop ou Fundo Desfocado) e queimar automaticamente as legendas .SRT.
            </p>

            <div className="space-y-2">
              <div className="flex justify-between items-center">
                <span className="text-xs font-semibold text-slate-300">
                  Passo 1: Instalar yt-dlp no Colab
                </span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText('!pip install yt-dlp');
                    setIsCopiedStep1(true);
                    setTimeout(() => setIsCopiedStep1(false), 2000);
                  }}
                  className="text-xs bg-[#1C2434] hover:bg-slate-800 text-cyan-400 px-2.5 py-1 rounded border border-[#232C3B] transition-colors flex items-center gap-1"
                >
                  {isCopiedStep1 ? <Check size={12} /> : <Copy size={12} />}
                  {isCopiedStep1 ? 'Copiado' : 'Copiar Comando'}
                </button>
              </div>
              <pre className="bg-[#0B0F17] p-3 rounded-lg text-xs text-slate-300 font-mono border border-[#232C3B] overflow-x-auto">
                {'!pip install yt-dlp'}
              </pre>
            </div>

            <div className="space-y-2">
              <div className="flex justify-between items-center">
                <span className="text-xs font-semibold text-slate-300">
                  Passo 2: Script Python Completo (9:16 + Queima de Legendas SRT)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(colabPythonScript);
                    setIsCopiedScript(true);
                    setTimeout(() => setIsCopiedScript(false), 2000);
                  }}
                  className="text-xs bg-[#1C2434] hover:bg-slate-800 text-cyan-400 px-2.5 py-1 rounded border border-[#232C3B] transition-colors flex items-center gap-1"
                >
                  {isCopiedScript ? <Check size={12} /> : <Copy size={12} />}
                  {isCopiedScript ? 'Script Copiado' : 'Copiar Script Python'}
                </button>
              </div>
              <pre className="bg-[#0B0F17] p-3 rounded-lg border border-[#232C3B] max-h-52 overflow-y-auto text-[11px] text-slate-400 font-mono leading-relaxed select-all">
                {colabPythonScript}
              </pre>
            </div>

            <div className="space-y-2">
              <div className="flex justify-between items-center">
                <span className="text-xs font-semibold text-slate-300">
                  Passo 3: Payload JSON Estruturado
                </span>
                <button
                  type="button"
                  onClick={handleCopyPayload}
                  className={`text-xs px-3 py-1 rounded font-semibold transition-colors flex items-center gap-1 ${
                    isCopiedPayload
                      ? 'bg-emerald-600 text-white'
                      : 'bg-cyan-500 hover:bg-cyan-400 text-slate-950'
                  }`}
                >
                  {isCopiedPayload ? <Check size={12} /> : <Copy size={12} />}
                  {isCopiedPayload ? 'Copiado' : 'Copiar JSON'}
                </button>
              </div>
              <pre className="bg-[#0B0F17] p-3.5 rounded-xl overflow-x-auto text-xs text-emerald-400 max-h-36 border border-[#232C3B] font-mono select-all">
                {JSON.stringify(colabPayload, null, 2)}
              </pre>
            </div>

            <div className="pt-2 border-t border-[#232C3B]">
              <button
                type="button"
                onClick={() => setIsExportModalOpen(false)}
                className="w-full py-2.5 bg-[#1C2434] hover:bg-slate-800 text-slate-200 font-medium rounded-lg border border-[#232C3B] transition-colors text-xs"
              >
                Fechar Central de Exportação
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
