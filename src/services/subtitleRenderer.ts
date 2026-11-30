import {
  CalloutSettings,
  ExportSettings,
  ResolvedCalloutCue,
  ResolvedSubtitleCue,
  SubtitleSettings,
} from '../types';

export interface OutputDimensions {
  width: number;
  height: number;
}

export const getTargetDimensions = (
  _sourceWidth: number,
  _sourceHeight: number,
  settings: ExportSettings
): OutputDimensions => {
  if (settings.aspectRatio === '9:16') {
    return settings.resolution === '1080p'
      ? { width: 1080, height: 1920 }
      : { width: 720, height: 1280 };
  }

  // 16:9 Horizontal
  return settings.resolution === '1080p'
    ? { width: 1920, height: 1080 }
    : { width: 1280, height: 720 };
};

/**
 * Renders a video frame onto a 2D canvas using the chosen 9:16 or 16:9 framing mode.
 */
export const renderVideoFrameToCanvas = (
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  canvasWidth: number,
  canvasHeight: number,
  settings: ExportSettings
) => {
  const vw = video.videoWidth || canvasWidth;
  const vh = video.videoHeight || canvasHeight;

  ctx.save();
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);

  if (settings.aspectRatio === '16:9') {
    const scale = Math.min(canvasWidth / vw, canvasHeight / vh);
    const drawW = vw * scale;
    const drawH = vh * scale;
    const dx = (canvasWidth - drawW) / 2;
    const dy = (canvasHeight - drawH) / 2;
    ctx.drawImage(video, dx, dy, drawW, drawH);
    ctx.restore();
    return;
  }

  // 9:16 Vertical Rendering
  if (settings.cropMode === 'cover') {
    const scale = Math.max(canvasWidth / vw, canvasHeight / vh);
    const drawW = vw * scale;
    const drawH = vh * scale;
    const overflowX = Math.max(0, drawW - canvasWidth);
    const overflowY = Math.max(0, drawH - canvasHeight);
    // panX ranges from -1 (show left edge) to +1 (show right edge), 0 = center
    const clampedPan = Math.max(-1, Math.min(1, settings.panX));
    const dx = -overflowX * ((clampedPan + 1) / 2);
    const dy = -overflowY / 2;
    ctx.drawImage(video, dx, dy, drawW, drawH);
  } else if (settings.cropMode === 'blur-fit') {
    // 1. Blurred scaled background
    const bgScale = Math.max(canvasWidth / vw, canvasHeight / vh);
    const bgW = vw * bgScale;
    const bgH = vh * bgScale;
    const bgX = (canvasWidth - bgW) / 2;
    const bgY = (canvasHeight - bgH) / 2;

    ctx.save();
    if ('filter' in ctx) {
      ctx.filter = `blur(${Math.round(canvasWidth * 0.032)}px) brightness(0.45)`;
    }
    ctx.drawImage(video, bgX - 24, bgY - 24, bgW + 48, bgH + 48);
    ctx.restore();

    // Subtle dark vignette if ctx.filter wasn't applied or for extra contrast
    ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);

    // 2. Crisp centered foreground video
    const fgScale = Math.min(canvasWidth / vw, canvasHeight / vh);
    const fgW = vw * fgScale;
    const fgH = vh * fgScale;
    const fgX = (canvasWidth - fgW) / 2;
    const fgY = (canvasHeight - fgH) / 2;

    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
    ctx.shadowBlur = Math.round(canvasWidth * 0.03);
    ctx.drawImage(video, fgX, fgY, fgW, fgH);
    ctx.restore();
  } else {
    // 'letterbox'
    const fgScale = Math.min(canvasWidth / vw, canvasHeight / vh);
    const fgW = vw * fgScale;
    const fgH = vh * fgScale;
    const fgX = (canvasWidth - fgW) / 2;
    const fgY = (canvasHeight - fgH) / 2;
    ctx.drawImage(video, fgX, fgY, fgW, fgH);
  }

  ctx.restore();
};

interface WrappedWord {
  text: string;
  isHighlighted: boolean;
  width: number;
}

/**
 * Draws the active synchronized subtitle cue onto the canvas.
 */
export const drawSubtitleOverlay = (
  ctx: CanvasRenderingContext2D,
  canvasWidth: number,
  canvasHeight: number,
  currentTimeSec: number,
  cues: ResolvedSubtitleCue[],
  subtitles: SubtitleSettings
) => {
  if (!subtitles.enabled || cues.length === 0) return;

  const activeCue = cues.find(
    (c) => currentTimeSec >= c.startSec && currentTimeSec <= c.endSec
  );
  if (!activeCue) return;

  const rawWords = activeCue.text.trim().split(/\s+/).filter(Boolean);
  if (rawWords.length === 0) return;

  const duration = Math.max(0.1, activeCue.endSec - activeCue.startSec);
  const progress = Math.max(0, Math.min(0.999, (currentTimeSec - activeCue.startSec) / duration));
  const activeWordIndex = Math.floor(progress * rawWords.length);

  // Scale font size relative to the shorter side so 9:16 and 16:9 proportions stay balanced
  const refDimension = Math.min(canvasWidth, canvasHeight);
  const sizeMultiplier =
    subtitles.fontSize === 'sm' ? 0.044 : subtitles.fontSize === 'lg' ? 0.064 : 0.054;
  const fontSize = Math.max(16, Math.round(refDimension * sizeMultiplier));
  const lineHeight = Math.round(fontSize * 1.28);
  const maxLineWidth = canvasWidth * 0.84;

  ctx.save();
  ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", "Inter", system-ui, -apple-system, sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  const spaceWidth = ctx.measureText(' ').width;
  const displayWords =
    subtitles.style === 'viral'
      ? rawWords.map((w) => w.toUpperCase())
      : rawWords;

  // Wrap words into lines
  const lines: WrappedWord[][] = [];
  let currentLine: WrappedWord[] = [];
  let currentLineWidth = 0;

  displayWords.forEach((word, idx) => {
    const wordWidth = ctx.measureText(word).width;
    const projected = currentLine.length === 0 ? wordWidth : currentLineWidth + spaceWidth + wordWidth;

    if (currentLine.length > 0 && projected > maxLineWidth) {
      lines.push(currentLine);
      currentLine = [
        {
          text: word,
          isHighlighted: subtitles.highlightWords && idx === activeWordIndex,
          width: wordWidth,
        },
      ];
      currentLineWidth = wordWidth;
    } else {
      currentLine.push({
        text: word,
        isHighlighted: subtitles.highlightWords && idx === activeWordIndex,
        width: wordWidth,
      });
      currentLineWidth = projected;
    }
  });

  if (currentLine.length > 0) {
    lines.push(currentLine);
  }

  // Optional line limit pagination (4 or 6 lines max at once, proportional to word count)
  let visibleLines = lines;
  const maxLines = subtitles.maxLines || 0;
  if (maxLines > 0 && lines.length > maxLines) {
    const pages: WrappedWord[][][] = [];
    for (let i = 0; i < lines.length; i += maxLines) {
      pages.push(lines.slice(i, i + maxLines));
    }
    const pageWordCounts = pages.map((page) =>
      page.reduce((sum, l) => sum + l.length, 0)
    );
    const totalWordsCount = Math.max(
      1,
      pageWordCounts.reduce((a, b) => a + b, 0)
    );
    let cumulative = 0;
    let selectedPage = pages[pages.length - 1];
    for (let p = 0; p < pages.length; p++) {
      cumulative += pageWordCounts[p] / totalWordsCount;
      if (progress <= cumulative || p === pages.length - 1) {
        selectedPage = pages[p];
        break;
      }
    }
    visibleLines = selectedPage;
  }

  // Compute anchor Y position
  const anchorRatio =
    subtitles.position === 'center'
      ? 0.5
      : subtitles.position === 'lower-third'
      ? 0.74
      : 0.86;

  const totalBlockHeight = visibleLines.length * lineHeight;
  const startY = canvasHeight * anchorRatio - totalBlockHeight / 2 + lineHeight / 2;

  visibleLines.forEach((line, lineIdx) => {
    const lineWidth =
      line.reduce((acc, w) => acc + w.width, 0) + Math.max(0, line.length - 1) * spaceWidth;
    const y = startY + lineIdx * lineHeight;
    let cursorX = (canvasWidth - lineWidth) / 2;

    // Background box for 'boxed' style
    if (subtitles.style === 'boxed') {
      const padX = Math.round(fontSize * 0.42);
      const padY = Math.round(fontSize * 0.24);
      const boxX = cursorX - padX;
      const boxY = y - fontSize * 0.55 - padY * 0.5;
      const boxW = lineWidth + padX * 2;
      const boxH = fontSize * 1.1 + padY;
      const radius = Math.round(fontSize * 0.26);

      ctx.save();
      ctx.fillStyle = 'rgba(10, 14, 23, 0.84)';
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(boxX, boxY, boxW, boxH, radius);
      } else {
        ctx.rect(boxX, boxY, boxW, boxH);
      }
      ctx.fill();
      ctx.restore();
    }

    line.forEach((wordObj) => {
      const fillColor = wordObj.isHighlighted
        ? subtitles.style === 'classic'
          ? '#38BDF8'
          : '#FACC15'
        : subtitles.style === 'classic'
        ? '#FDE047'
        : '#FFFFFF';

      if (subtitles.style !== 'boxed') {
        ctx.save();
        ctx.lineJoin = 'round';
        ctx.miterLimit = 2;
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.92)';
        ctx.lineWidth = Math.max(3, Math.round(fontSize * 0.19));
        ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
        ctx.shadowBlur = Math.round(fontSize * 0.25);
        ctx.shadowOffsetY = Math.round(fontSize * 0.08);
        ctx.strokeText(wordObj.text, cursorX, y);
        ctx.restore();
      }

      ctx.fillStyle = fillColor;
      ctx.fillText(wordObj.text, cursorX, y);
      cursorX += wordObj.width + spaceWidth;
    });
  });

  ctx.restore();
};

/**
 * Draws an optional short viral reaction badge / callout in the top-left corner.
 */
export const drawCalloutOverlay = (
  ctx: CanvasRenderingContext2D,
  canvasWidth: number,
  canvasHeight: number,
  currentTimeSec: number,
  callouts: ResolvedCalloutCue[],
  calloutSettings: CalloutSettings
) => {
  if (!calloutSettings.enabled || callouts.length === 0) return;

  const active = callouts.find(
    (c) => currentTimeSec >= c.startSec && currentTimeSec <= c.endSec
  );
  if (!active) return;

  const refDim = Math.min(canvasWidth, canvasHeight);
  const sizeMult =
    calloutSettings.fontSize === 'sm'
      ? 0.048
      : calloutSettings.fontSize === 'lg'
      ? 0.076
      : 0.062;
  const fontSize = Math.max(16, Math.round(refDim * sizeMult));
  const emojiSize = Math.round(fontSize * 1.15);

  const label = [active.emoji, active.text].filter(Boolean).join(' ').trim();
  if (!label) return;

  ctx.save();
  ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", "Inter", system-ui, -apple-system, sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  const maxBadgeWidth = canvasWidth * 0.72;
  const padX = Math.round(fontSize * 0.65);
  const padY = Math.round(fontSize * 0.45);
  const marginLeft = Math.round(canvasWidth * 0.055);
  const marginTop = Math.round(canvasHeight * 0.065);

  // Wrap text if needed inside max width
  const words = active.text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  const emojiPrefix = active.emoji ? `${active.emoji}  ` : '';
  const emojiPrefixW = emojiPrefix ? ctx.measureText(emojiPrefix).width : 0;

  if (words.length === 0 && active.emoji) {
    lines.push(active.emoji);
  } else {
    words.forEach((word, idx) => {
      const candidate = line ? `${line} ${word}` : word;
      const prefixW = lines.length === 0 && idx === 0 ? emojiPrefixW : lines.length === 0 ? emojiPrefixW : 0;
      if (line && ctx.measureText(candidate).width + prefixW > maxBadgeWidth - padX * 2) {
        lines.push(line);
        line = word;
      } else {
        line = candidate;
      }
    });
    if (line) lines.push(line);
  }

  const lineHeight = Math.round(fontSize * 1.25);
  const textWidths = lines.map(
    (l, i) => ctx.measureText(i === 0 && words.length > 0 ? `${emojiPrefix}${l}` : l).width
  );
  const contentW = Math.max(...textWidths, emojiSize);
  const boxW = Math.min(maxBadgeWidth, contentW + padX * 2);
  const boxH = lines.length * lineHeight + padY * 1.4;
  const radius = Math.round(fontSize * 0.42);

  // Colors per preset
  let bgFill = '#FACC15';
  let textColor = '#0F172A';
  let borderStroke = 'rgba(0, 0, 0, 0.25)';

  if (calloutSettings.style === 'dark') {
    bgFill = 'rgba(10, 17, 36, 0.90)';
    textColor = '#FFFFFF';
    borderStroke = 'rgba(59, 130, 246, 0.85)';
  } else if (calloutSettings.style === 'alert') {
    bgFill = '#DC2626';
    textColor = '#FFFFFF';
    borderStroke = 'rgba(255, 255, 255, 0.35)';
  }

  // Draw badge container with subtle shadow
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
  ctx.shadowBlur = Math.round(fontSize * 0.6);
  ctx.shadowOffsetY = Math.round(fontSize * 0.16);
  ctx.fillStyle = bgFill;
  ctx.strokeStyle = borderStroke;
  ctx.lineWidth = Math.max(1.5, Math.round(fontSize * 0.08));
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(marginLeft, marginTop, boxW, boxH, radius);
  } else {
    ctx.rect(marginLeft, marginTop, boxW, boxH);
  }
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // Draw text lines
  ctx.fillStyle = textColor;
  lines.forEach((l, idx) => {
    const lineText = idx === 0 && words.length > 0 ? `${emojiPrefix}${l}` : l;
    const textY = marginTop + padY * 0.7 + idx * lineHeight + lineHeight / 2;
    ctx.fillText(lineText, marginLeft + padX, textY);
  });

  ctx.restore();
};

