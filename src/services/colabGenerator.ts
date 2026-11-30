import { ClipSegment, ExportSettings } from '../types';
import { parseTimeStringToSeconds, resolveClipSubtitles } from './timeUtils';

export interface ColabGeneratorOptions {
  clips: ClipSegment[];
  youtubeUrl: string;
  exportSettings: ExportSettings;
}

/**
 * Generates a self-contained Python script optimized for Google Colab
 * that downloads (or accepts upload of) the video, converts to 9:16 with
 * the exact framing settings, and burns synchronized .ASS subtitles via FFmpeg.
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
    },
    cuts: clips.map((clip, index) => {
      const startSec = parseTimeStringToSeconds(clip.start);
      const endSec = parseTimeStringToSeconds(clip.end);
      const { cues } = resolveClipSubtitles(clip);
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

      return {
        id: index + 1,
        title: clip.title,
        startSec: Number(startSec.toFixed(2)),
        endSec: Number(endSec.toFixed(2)),
        subtitles: relativeCues,
      };
    }),
  };

  const payloadJson = JSON.stringify(payload, null, 2);

  return `#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Gemini Viral Clipper — Exportador Rápido para Google Colab (9:16 + Legendas)
Execute este script no Google Colab para renderizar os cortes com FFmpeg em alta velocidade.
"""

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
OUTPUT_DIR = "/content/cortes_prontos"
os.makedirs(OUTPUT_DIR, exist_ok=True)


def obter_video_origem():
    if os.path.exists(INPUT_VIDEO):
        print(f"Usando vídeo já presente em {INPUT_VIDEO}")
        return INPUT_VIDEO

    if VIDEO_URL:
        print(f"Baixando vídeo do YouTube: {VIDEO_URL}")
        ydl_opts = {
            "format": "bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best",
            "outtmpl": INPUT_VIDEO,
            "merge_output_format": "mp4",
            "quiet": False,
            "no_warnings": True,
        }
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            ydl.download([VIDEO_URL])
        return INPUT_VIDEO

    # Sem URL do YouTube: solicita upload local no Google Colab
    try:
        from google.colab import files
        print("Nenhuma URL do YouTube informada. Selecione o arquivo de vídeo do seu computador:")
        uploaded = files.upload()
        if not uploaded:
            raise RuntimeError("Nenhum arquivo de vídeo enviado.")
        first_file = list(uploaded.keys())[0]
        os.replace(first_file, INPUT_VIDEO)
        return INPUT_VIDEO
    except ImportError:
        raise RuntimeError(
            f"Coloque seu vídeo em '{INPUT_VIDEO}' ou preencha a URL do YouTube antes de gerar o script."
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


def gerar_arquivo_ass(corte: dict, ass_path: str, width: int, height: int, sub_cfg: dict) -> bool:
    cues = corte.get("subtitles", [])
    if not sub_cfg.get("enabled", True) or not cues:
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

    header = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {width}
PlayResY: {height}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,DejaVu Sans,{font_size},{primary_col},{secondary_col},&H00000000,{back_col},-1,0,0,0,100,100,0,0,{border_style},{outline_size},2,{alignment},{margin_x},{margin_x},{margin_v},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""

    lines = [header]
    for cue in cues:
        s_t = format_ass_time(cue["start"])
        e_t = format_ass_time(cue["end"])
        dur = max(0.2, float(cue["end"]) - float(cue["start"]))
        styled_txt = build_karaoke_text(cue["text"], dur, preset, highlight)
        if styled_txt:
            lines.append(f"Dialogue: 0,{s_t},{e_t},Default,,0,0,0,,{styled_txt}")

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

    if aspect == "9:16":
        out_w, out_h = (1080, 1920) if res == "1080p" else (720, 1280)
    else:
        out_w, out_h = (1920, 1080) if res == "1080p" else (1280, 720)

    arquivos_gerados = []

    for corte in CUTS:
        start_sec = float(corte["startSec"])
        end_sec = float(corte["endSec"])
        duration = max(0.5, end_sec - start_sec)

        # Busca em dois estágios para manter áudio, vídeo e legendas sincronizados sem drift
        fast_seek = max(0.0, start_sec - 10.0)
        accurate_seek = max(0.0, start_sec - fast_seek)

        titulo_limpo = re.sub(r'[\\\\/*?:"<>|!]', "", corte["title"]).strip().replace(" ", "_")
        sufixo = "9x16" if aspect == "9:16" else "16x9"
        out_mp4 = os.path.join(OUTPUT_DIR, f"Corte_{corte['id']:02d}_{titulo_limpo}_{sufixo}.mp4")
        ass_path = f"/content/corte_{corte['id']}.ass"

        tem_legenda = gerar_arquivo_ass(corte, ass_path, out_w, out_h, sub_cfg)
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

        cmd = [
            "ffmpeg", "-y",
            "-ss", f"{fast_seek:.3f}",
            "-i", video_path,
            "-ss", f"{accurate_seek:.3f}",
            "-t", f"{duration:.3f}",
            *map_args,
            "-af", "aresample=async=1:first_pts=0",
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
          '# Gemini Viral Clipper — Exportador 9:16 + Legendas no Colab\n',
          '\n',
          'Clique no botão **Play** da célula abaixo (ou pressione `Ctrl + F9`) para baixar/enviar o vídeo, aplicar o enquadramento 9:16 com legendas sincronizadas e baixar o pacote `.zip` com todos os cortes prontos.',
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
