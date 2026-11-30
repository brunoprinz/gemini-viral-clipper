import { ClipSegment, ExportSettings } from '../types';
import {
  parseTimeStringToSeconds,
  resolveClipCallouts,
  resolveClipSubtitles,
} from './timeUtils';

export interface ColabGeneratorOptions {
  clips: ClipSegment[];
  youtubeUrl: string;
  exportSettings: ExportSettings;
}

/**
 * Generates a self-contained Python script optimized for Google Colab
 * that downloads (with cookies.txt fallback & yt-dlp auto-upgrade) or accepts
 * upload of the video, converts to 9:16 or 16:9, and burns synchronized .ASS
 * subtitles (with optional max-lines pagination) and top-left callouts via FFmpeg.
 */
export const generateColabPythonScript = ({
  clips,
  youtubeUrl,
  exportSettings,
}: ColabGeneratorOptions): string => {
  const payload = {
    videoUrl: youtubeUrl.trim(),
    settings: {
      aspectRatio: exportSettings.aspectRatio,
      resolution: exportSettings.resolution,
      cropMode: exportSettings.cropMode,
      panX: exportSettings.panX,
      subtitles: exportSettings.subtitles,
      callouts: exportSettings.callouts,
    },
    cuts: clips.map((clip, index) => {
      const startSec = parseTimeStringToSeconds(clip.start);
      const endSec = parseTimeStringToSeconds(clip.end);
      const { cues } = resolveClipSubtitles(clip);
      const { cues: calloutCues } = resolveClipCallouts(clip);

      const relativeCues = cues
        .filter((c) => c.endSec > startSec && c.startSec < endSec)
        .map((c) => ({
          start: Number(Math.max(0, c.startSec - startSec).toFixed(2)),
          end: Number(
            Math.max(
              Math.max(0, c.startSec - startSec) + 0.15,
              Math.min(endSec - startSec, c.endSec - startSec)
            ).toFixed(2)
          ),
          text: c.text,
        }));

      const relativeCallouts = calloutCues
        .filter((c) => c.endSec > startSec && c.startSec < endSec)
        .map((c) => ({
          start: Number(Math.max(0, c.startSec - startSec).toFixed(2)),
          end: Number(
            Math.max(
              Math.max(0, c.startSec - startSec) + 0.2,
              Math.min(endSec - startSec, c.endSec - startSec)
            ).toFixed(2)
          ),
          text: c.text,
          emoji: c.emoji || '',
        }));

      return {
        id: index + 1,
        title: clip.title,
        startSec: Number(startSec.toFixed(2)),
        endSec: Number(endSec.toFixed(2)),
        subtitles: relativeCues,
        callouts: relativeCallouts,
      };
    }),
  };

  const payloadJson = JSON.stringify(payload, null, 2);

  return `#!/usr/bin/env python3
# -*- coding: utf-8 -*-
'''
Gemini Viral Clipper — Exportador Rápido para Google Colab (9:16 / 16:9 + Legendas)
Execute este script no Google Colab para renderizar os cortes com FFmpeg em alta velocidade.
'''

import importlib
import importlib.util
import json
import os
import re
import subprocess
import sys
import zipfile

# Instala yt-dlp automaticamente se ainda não estiver instalado no ambiente Colab
if importlib.util.find_spec("yt_dlp") is None:
    print("Instalando yt-dlp...")
    subprocess.check_call([sys.executable, "-m", "pip", "install", "-q", "yt-dlp"])

import yt_dlp

CONFIG_JSON = r'''${payloadJson}'''
config = json.loads(CONFIG_JSON)

VIDEO_URL = config.get("videoUrl", "").strip()
SETTINGS = config["settings"]
CUTS = config["cuts"]

INPUT_VIDEO = "/content/video_origem.mp4"
COOKIES_PATH = "/content/cookies.txt"
OUTPUT_DIR = "/content/cortes_prontos"
os.makedirs(OUTPUT_DIR, exist_ok=True)


def _baixar_com_yt_dlp(url: str, cookies_file: str | None = None, player_clients: list[str] | None = None):
    ydl_opts = {
        "format": "bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best",
        "outtmpl": INPUT_VIDEO,
        "merge_output_format": "mp4",
        "quiet": False,
        "no_warnings": False,
    }
    if cookies_file and os.path.exists(cookies_file):
        ydl_opts["cookiefile"] = cookies_file
    if player_clients:
        ydl_opts["extractor_args"] = {"youtube": {"player_client": player_clients}}
    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        ydl.download([url])


def obter_video_origem():
    if os.path.exists(INPUT_VIDEO) and os.path.getsize(INPUT_VIDEO) > 0:
        print(f"Usando vídeo já presente em {INPUT_VIDEO}")
        return INPUT_VIDEO

    cookies_ativo = COOKIES_PATH if os.path.exists(COOKIES_PATH) else None

    if VIDEO_URL:
        print(f"Baixando vídeo do YouTube: {VIDEO_URL}")
        if cookies_ativo:
            print(f"Usando cookies em {cookies_ativo}")

        try:
            _baixar_com_yt_dlp(VIDEO_URL, cookies_ativo)
            return INPUT_VIDEO
        except Exception as exc:
            if os.path.exists(INPUT_VIDEO):
                os.remove(INPUT_VIDEO)
            print(f"Falha inicial no download: {exc}")
            print("Atualizando yt-dlp e tentando com clientes alternativos...")
            subprocess.check_call([sys.executable, "-m", "pip", "install", "-q", "-U", "yt-dlp"])

            global yt_dlp
            import yt_dlp as _yt_dlp_atualizado
            yt_dlp = importlib.reload(_yt_dlp_atualizado)

            for clientes in (None, ["android", "ios"], ["tv", "web"]):
                try:
                    _baixar_com_yt_dlp(VIDEO_URL, cookies_ativo, clientes)
                    return INPUT_VIDEO
                except Exception as exc_retry:
                    if os.path.exists(INPUT_VIDEO):
                        os.remove(INPUT_VIDEO)
                    last_exc = exc_retry

            print(f"O YouTube bloqueou o download automático ({last_exc}).")

    # Fallback no Colab: permite enviar cookies.txt ou o vídeo direto do computador
    try:
        from google.colab import files
        print(
            "Envie seu 'cookies.txt' (exportado do navegador no YouTube) "
            "OU envie diretamente o arquivo de vídeo (.mp4/.mkv/.webm):"
        )
        uploaded = files.upload()
        if not uploaded:
            raise RuntimeError("Nenhum arquivo enviado.")

        for nome_arq in uploaded.keys():
            lower = nome_arq.lower()
            if "cookie" in lower or lower.endswith(".txt"):
                os.replace(nome_arq, COOKIES_PATH)
                print(f"Cookies salvos em {COOKIES_PATH}. Tentando baixar novamente...")
                if VIDEO_URL:
                    _baixar_com_yt_dlp(VIDEO_URL, COOKIES_PATH)
                    return INPUT_VIDEO
            else:
                os.replace(nome_arq, INPUT_VIDEO)
                return INPUT_VIDEO

        raise RuntimeError("Arquivo enviado não reconhecido como cookies.txt ou vídeo.")
    except ImportError:
        raise RuntimeError(
            f"Coloque o vídeo em '{INPUT_VIDEO}', forneça '{COOKIES_PATH}' ou preencha a URL do YouTube."
        )


def format_ass_time(seconds: float) -> str:
    seconds = max(0.0, float(seconds))
    h = int(seconds // 3600)
    m = int((seconds % 3600) // 60)
    s = int(seconds % 60)
    cs = int(round((seconds - int(seconds)) * 100))
    if cs >= 100:
        cs = 99
    return f"{h}:{m:02d}:{s:02d}.{cs:02d}"


def escape_ass_text(text: str) -> str:
    return text.replace("\\\\", "\\\\\\\\").replace("{", "(").replace("}", ")")


def build_karaoke_text(text: str, duration: float, style_preset: str, highlight: bool) -> str:
    if style_preset == "viral":
        text = text.upper()
    words = [w for w in text.strip().split() if w]
    if not words:
        return ""
    if not highlight or len(words) == 1:
        return escape_ass_text(text)

    total_cs = max(10, int(round(duration * 100)))
    per_word_cs = max(5, total_cs // len(words))
    # \\kf preenche palavra por palavra na cor PrimaryColour -> SecondaryColour
    parts = [f"{{\\\\kf{per_word_cs}}}{escape_ass_text(w)}" for w in words]
    return " ".join(parts)


def paginate_cue_by_lines(text: str, start_sec: float, end_sec: float, max_lines: int, max_width: int, font_size: int):
    words = [w for w in text.strip().split() if w]
    if not words:
        return []
    if max_lines <= 0:
        return [(start_sec, end_sec, " ".join(words))]

    # Estimativa conservadora da largura média de caractere em DejaVu Sans Bold
    max_chars_per_line = max(12, int(max_width / (font_size * 0.60)))
    wrapped_lines = []
    cur_line = []
    cur_len = 0
    for w in words:
        proj = len(w) if not cur_line else cur_len + 1 + len(w)
        if cur_line and proj > max_chars_per_line:
            wrapped_lines.append(" ".join(cur_line))
            cur_line = [w]
            cur_len = len(w)
        else:
            cur_line.append(w)
            cur_len = proj
    if cur_line:
        wrapped_lines.append(" ".join(cur_line))

    if len(wrapped_lines) <= max_lines:
        return [(start_sec, end_sec, " ".join(words))]

    pages = [wrapped_lines[i:i + max_lines] for i in range(0, len(wrapped_lines), max_lines)]
    page_texts = [" ".join(p) for p in pages]
    weights = [max(1, len(pt.split())) for pt in page_texts]
    total_weight = float(sum(weights))
    total_dur = max(0.2, end_sec - start_sec)

    segments = []
    cursor = start_sec
    for idx, pt in enumerate(page_texts):
        seg_dur = total_dur * (weights[idx] / total_weight)
        seg_end = end_sec if idx == len(page_texts) - 1 else min(end_sec, cursor + seg_dur)
        segments.append((cursor, seg_end, pt))
        cursor = seg_end
    return segments


def gerar_arquivo_ass(corte: dict, ass_path: str, width: int, height: int, sub_cfg: dict, callout_cfg: dict) -> bool:
    cues = corte.get("subtitles", [])
    callouts = corte.get("callouts", [])
    use_subs = bool(sub_cfg.get("enabled", True) and cues)
    use_callouts = bool(callout_cfg.get("enabled", True) and callouts)
    if not use_subs and not use_callouts:
        return False

    preset = sub_cfg.get("style", "viral")
    pos = sub_cfg.get("position", "lower-third")
    size_key = sub_cfg.get("fontSize", "md")
    highlight = sub_cfg.get("highlightWords", True)

    ref_dim = min(width, height)
    size_mult = 0.044 if size_key == "sm" else (0.064 if size_key == "lg" else 0.054)
    font_size = max(24, int(round(ref_dim * size_mult)))

    # ASS usa formato &HAABBGGRR (BGR invertido!)
    if preset == "classic":
        primary_col = "&H00FFBF38" if highlight else "&H0047E0FD"   # destaque azul / base amarelo
        secondary_col = "&H0047E0FD"
        border_style = 1
        outline_size = max(2, int(round(font_size * 0.09)))
        back_col = "&H80000000"
    elif preset == "boxed":
        primary_col = "&H0015CCFA" if highlight else "&H00FFFFFF"   # destaque amarelo / base branco
        secondary_col = "&H00FFFFFF"
        border_style = 3
        outline_size = max(8, int(round(font_size * 0.25)))
        back_col = "&H33170E0A"
    else:  # viral
        primary_col = "&H0015CCFA" if highlight else "&H00FFFFFF"
        secondary_col = "&H00FFFFFF"
        border_style = 1
        outline_size = max(3, int(round(font_size * 0.11)))
        back_col = "&H90000000"

    if pos == "center":
        alignment = 5
        margin_v = 0
    elif pos == "lower-third":
        alignment = 2
        margin_v = int(round(height * 0.20))
    else:  # bottom
        alignment = 2
        margin_v = int(round(height * 0.08))

    margin_x = int(round(width * 0.08))

    # Estilo TopLeft para ganchos no canto superior esquerdo (Alignment=7)
    c_style = callout_cfg.get("style", "amber")
    c_size_key = callout_cfg.get("fontSize", "md")
    c_mult = 0.048 if c_size_key == "sm" else (0.076 if c_size_key == "lg" else 0.062)
    c_font_size = max(28, int(round(ref_dim * c_mult)))
    c_margin_l = int(round(width * 0.055))
    c_margin_v = int(round(height * 0.065))
    c_pad = max(10, int(round(c_font_size * 0.30)))

    if c_style == "dark":
        c_primary = "&H00FFFFFF"
        c_outline_col = "&H1024110A"
        c_back_col = "&H1024110A"
    elif c_style == "alert":
        c_primary = "&H00FFFFFF"
        c_outline_col = "&H002626DC"
        c_back_col = "&H002626DC"
    else:  # amber
        c_primary = "&H002A170F"
        c_outline_col = "&H0015CCFA"
        c_back_col = "&H0015CCFA"

    header = f'''[Script Info]
ScriptType: v4.00+
PlayResX: {width}
PlayResY: {height}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,DejaVu Sans,{font_size},{primary_col},{secondary_col},&H00000000,{back_col},-1,0,0,0,100,100,0,0,{border_style},{outline_size},2,{alignment},{margin_x},{margin_x},{margin_v},1
Style: TopLeft,DejaVu Sans,{c_font_size},{c_primary},{c_primary},{c_outline_col},{c_back_col},-1,0,0,0,100,100,0,0,3,{c_pad},0,7,{c_margin_l},{margin_x},{c_margin_v},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
'''

    lines = [header]
    max_lines_cfg = int(sub_cfg.get("maxLines", 0) or 0)
    usable_text_width = max(200, width - 2 * margin_x)
    if use_subs:
        for cue in cues:
            c_start = float(cue["start"])
            c_end = float(cue["end"])
            paginated = paginate_cue_by_lines(
                cue["text"], c_start, c_end, max_lines_cfg, usable_text_width, font_size
            )
            for seg_s, seg_e, seg_txt in paginated:
                s_t = format_ass_time(seg_s)
                e_t = format_ass_time(seg_e)
                dur = max(0.2, seg_e - seg_s)
                styled_txt = build_karaoke_text(seg_txt, dur, preset, highlight)
                if styled_txt:
                    lines.append(f"Dialogue: 0,{s_t},{e_t},Default,,0,0,0,,{styled_txt}")

    if use_callouts:
        for co in callouts:
            s_t = format_ass_time(co["start"])
            e_t = format_ass_time(co["end"])
            emoji_part = co.get("emoji", "").strip()
            text_part = co.get("text", "").strip()
            combined = f"{emoji_part}  {text_part}".strip() if emoji_part and text_part else (emoji_part or text_part)
            if combined:
                lines.append(f"Dialogue: 1,{s_t},{e_t},TopLeft,,0,0,0,,{escape_ass_text(combined)}")

    with open(ass_path, "w", encoding="utf-8") as f:
        f.write("\\n".join(lines))
    return True


def obter_dimensoes_video(path: str):
    cmd = [
        "ffprobe", "-v", "error", "-select_streams", "v:0",
        "-show_entries", "stream=width,height", "-of", "csv=s=x:p=0", path
    ]
    out = subprocess.check_output(cmd, text=True).strip()
    w, h = map(int, out.split("x"))
    return w, h


def exportar_cortes():
    video_path = obter_video_origem()
    src_w, src_h = obter_dimensoes_video(video_path)

    aspect = SETTINGS.get("aspectRatio", "9:16")
    res = SETTINGS.get("resolution", "720p")
    crop_mode = SETTINGS.get("cropMode", "cover")
    pan_x = max(-1.0, min(1.0, float(SETTINGS.get("panX", 0.0))))
    sub_cfg = SETTINGS.get("subtitles", {})
    callout_cfg = SETTINGS.get("callouts", {})

    # Garante suporte a emojis coloridos no Linux/Colab quando houver ganchos com emoji
    has_emojis = any(
        co.get("emoji")
        for c in CUTS
        for co in c.get("callouts", [])
    )
    if has_emojis and callout_cfg.get("enabled", True) and os.path.exists("/usr/bin/apt-get"):
        subprocess.run(
            ["bash", "-lc", "fc-list | grep -qi 'Noto Color Emoji' || (apt-get update -qq && apt-get install -qq -y fonts-noto-color-emoji)"],
            check=False,
        )

    if aspect == "9:16":
        out_w, out_h = (1080, 1920) if res == "1080p" else (720, 1280)
    else:
        out_w, out_h = (1920, 1080) if res == "1080p" else (1280, 720)

    arquivos_gerados = []

    for corte in CUTS:
        start_sec = float(corte["startSec"])
        end_sec = float(corte["endSec"])
        duration = max(0.5, end_sec - start_sec)

        titulo_limpo = re.sub(r'[\\\\/*?:"<>|!]', "", corte["title"]).strip().replace(" ", "_")
        sufixo = "9x16" if aspect == "9:16" else "16x9"
        out_mp4 = os.path.join(OUTPUT_DIR, f"Corte_{corte['id']:02d}_{titulo_limpo}_{sufixo}.mp4")
        ass_path = f"/content/corte_{corte['id']}.ass"

        tem_legenda = gerar_arquivo_ass(corte, ass_path, out_w, out_h, sub_cfg, callout_cfg)
        ass_escaped = ass_path.replace(":", "\\\\:")

        if aspect == "9:16":
            if crop_mode == "blur-fit":
                filter_complex = (
                    f"[0:v]setpts=PTS-STARTPTS,split=2[bg][fg];"
                    f"[bg]scale={out_w}:{out_h}:force_original_aspect_ratio=increase,"
                    f"crop={out_w}:{out_h},boxblur=20:5,eq=brightness=-0.18[bgb];"
                    f"[fg]scale={out_w}:{out_h}:force_original_aspect_ratio=decrease[fgb];"
                    f"[bgb][fgb]overlay=(W-w)/2:(H-h)/2,setsar=1"
                )
                if tem_legenda:
                    filter_complex += f",ass={ass_escaped}[vout]"
                else:
                    filter_complex += "[vout]"
                map_args = ["-filter_complex", filter_complex, "-map", "[vout]", "-map", "0:a?"]
            elif crop_mode == "letterbox":
                vf = (
                    f"setpts=PTS-STARTPTS,"
                    f"scale={out_w}:{out_h}:force_original_aspect_ratio=decrease,"
                    f"pad={out_w}:{out_h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1"
                )
                if tem_legenda:
                    vf += f",ass={ass_escaped}"
                map_args = ["-vf", vf]
            else:  # cover
                pan_factor = round((pan_x + 1.0) / 2.0, 4)
                vf = (
                    f"setpts=PTS-STARTPTS,"
                    f"scale={out_w}:{out_h}:force_original_aspect_ratio=increase,"
                    f"crop={out_w}:{out_h}:(iw-{out_w})*{pan_factor}:(ih-{out_h})/2,setsar=1"
                )
                if tem_legenda:
                    vf += f",ass={ass_escaped}"
                map_args = ["-vf", vf]
        else:
            vf = (
                f"setpts=PTS-STARTPTS,"
                f"scale={out_w}:{out_h}:force_original_aspect_ratio=decrease,"
                f"pad={out_w}:{out_h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1"
            )
            if tem_legenda:
                vf += f",ass={ass_escaped}"
            map_args = ["-vf", vf]

        # Importante: -ss antes de -i garante que o frame 0.000s do corte entre no filtro ASS
        # já na posição correta, sem deslocar legendas e ganchos para frente.
        cmd = [
            "ffmpeg", "-y",
            "-ss", f"{start_sec:.3f}",
            "-i", video_path,
            "-t", f"{duration:.3f}",
            *map_args,
            "-af", "asetpts=PTS-STARTPTS,aresample=async=1:first_pts=0",
            "-c:v", "libx264",
            "-preset", "veryfast",
            "-crf", "20",
            "-pix_fmt", "yuv420p",
            "-c:a", "aac",
            "-b:a", "128k",
            "-movflags", "+faststart",
            out_mp4,
        ]

        print(f"\\nRenderizando Corte {corte['id']}: {out_mp4}...")
        subprocess.run(cmd, check=True)
        arquivos_gerados.append(out_mp4)

    zip_path = "/content/cortes_exportados.zip"
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
        for fp in arquivos_gerados:
            zf.write(fp, os.path.basename(fp))

    print(f"\\nSucesso! {len(arquivos_gerados)} vídeo(s) pronto(s) em {OUTPUT_DIR}")
    print(f"Pacote ZIP criado em: {zip_path}")

    try:
        from google.colab import files
        files.download(zip_path)
    except ImportError:
        pass


if __name__ == "__main__":
    exportar_cortes()
`;
};

/**
 * Generates an importable Google Colab .ipynb notebook containing the Python export script.
 */
export const generateColabNotebookJson = (options: ColabGeneratorOptions): string => {
  const pythonCode = generateColabPythonScript(options);
  const codeLines = pythonCode.split('\n').map((line, i, arr) =>
    i < arr.length - 1 ? `${line}\n` : line
  );

  const notebook = {
    nbformat: 4,
    nbformat_minor: 0,
    metadata: {
      colab: {
        provenance: [],
        name: 'Gemini_Viral_Clipper_9x16.ipynb',
      },
      kernelspec: {
        name: 'python3',
        display_name: 'Python 3',
      },
      language_info: {
        name: 'python',
      },
    },
    cells: [
      {
        cell_type: 'markdown',
        metadata: {},
        source: [
          '# Gemini Viral Clipper — Exportador 9:16 / 16:9 + Legendas no Colab\n',
          '\n',
          'Clique no botão **Play** da célula abaixo (ou pressione `Ctrl + F9`) para baixar/enviar o vídeo, aplicar o enquadramento escolhido com legendas sincronizadas e baixar o pacote `.zip` com todos os cortes prontos.\n',
          '\n',
          '> **Dica:** Caso o YouTube peça verificação de bot no Colab, o script abrirá automaticamente um botão de upload para você enviar seu `cookies.txt` (exportado do navegador logado no YouTube) ou o arquivo `.mp4` do vídeo direto do seu computador.',
        ],
      },
      {
        cell_type: 'code',
        execution_count: null,
        metadata: {},
        outputs: [],
        source: codeLines,
      },
    ],
  };

  return JSON.stringify(notebook, null, 2);
};
