import {
  AspectRatioMode,
  SubtitleCue,
  SubtitleStyleConfig,
  VerticalFramingMode,
} from '../types';

/**
 * Draws a video element onto a 2D canvas using either 9:16 vertical framing
 * ('crop' with horizontal focal point or 'blur-fit' with blurred backdrop)
 * or native 16:9 aspect ratio.
 */
export const drawVideoFrameToCanvas = (
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  canvasWidth: number,
  canvasHeight: number,
  aspectRatio: AspectRatioMode,
  framingMode: VerticalFramingMode,
  cropX: number = 50
): void => {
  const srcW = video.videoWidth || canvasWidth;
  const srcH = video.videoHeight || canvasHeight;

  ctx.save();
  ctx.fillStyle = '#05070B';
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);

  if (aspectRatio === '9:16') {
    if (framingMode === 'crop') {
      // Scale source to cover the entire 9:16 frame
      const scale = Math.max(canvasWidth / srcW, canvasHeight / srcH);
      const drawW = srcW * scale;
      const drawH = srcH * scale;
      const overflowX = Math.max(0, drawW - canvasWidth);
      const clampedCrop = Math.max(0, Math.min(100, cropX)) / 100;
      const offsetX = -overflowX * clampedCrop;
      const offsetY = (canvasHeight - drawH) / 2;

      ctx.drawImage(video, offsetX, offsetY, drawW, drawH);
    } else {
      // Blur-fit mode: blurred zoomed background + sharp centered foreground
      const bgScale = Math.max(canvasWidth / srcW, canvasHeight / srcH) * 1.08;
      const bgW = srcW * bgScale;
      const bgH = srcH * bgScale;
      const bgX = (canvasWidth - bgW) / 2;
      const bgY = (canvasHeight - bgH) / 2;

      ctx.save();
      ctx.filter = 'blur(26px) brightness(0.48) saturate(1.15)';
      ctx.drawImage(video, bgX, bgY, bgW, bgH);
      ctx.restore();

      // Foreground fit width
      const fgScale = Math.min(canvasWidth / srcW, canvasHeight / srcH);
      const fgW = srcW * fgScale;
      const fgH = srcH * fgScale;
      const fgX = (canvasWidth - fgW) / 2;
      const fgY = (canvasHeight - fgH) / 2;

      // Subtle shadow frame around foreground video
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
      ctx.shadowBlur = 24;
      ctx.fillStyle = '#000000';
      ctx.fillRect(fgX, fgY, fgW, fgH);
      ctx.restore();

      ctx.drawImage(video, fgX, fgY, fgW, fgH);
    }
  } else {
    // 16:9 or native aspect fit
    const scale = Math.min(canvasWidth / srcW, canvasHeight / srcH);
    const drawW = srcW * scale;
    const drawH = srcH * scale;
    const offsetX = (canvasWidth - drawW) / 2;
    const offsetY = (canvasHeight - drawH) / 2;
    ctx.drawImage(video, offsetX, offsetY, drawW, drawH);
  }

  ctx.restore();
};

const wrapWordsIntoLines = (
  ctx: CanvasRenderingContext2D,
  words: string[],
  maxWidth: number
): string[][] => {
  const lines: string[][] = [];
  let currentLine: string[] = [];

  for (const word of words) {
    const testLine = [...currentLine, word].join(' ');
    if (ctx.measureText(testLine).width > maxWidth && currentLine.length > 0) {
      lines.push(currentLine);
      currentLine = [word];
    } else {
      currentLine.push(word);
    }
  }

  if (currentLine.length > 0) {
    lines.push(currentLine);
  }

  return lines;
};

/**
 * Renders synchronized subtitles onto the 2D canvas (used identically in both
 * live preview and WebCodecs MP4 export).
 */
export const drawSubtitleOverlay = (
  ctx: CanvasRenderingContext2D,
  cues: SubtitleCue[] | undefined,
  currentTimeRel: number,
  canvasWidth: number,
  canvasHeight: number,
  style: SubtitleStyleConfig
): void => {
  if (!style.enabled || !cues || cues.length === 0) return;

  const activeCue = cues.find(
    (cue) => currentTimeRel >= cue.start && currentTimeRel <= cue.end
  );
  if (!activeCue || !activeCue.text.trim()) return;

  const rawText = style.uppercase
    ? activeCue.text.trim().toUpperCase()
    : activeCue.text.trim();
  const words = rawText.split(/\s+/).filter(Boolean);
  if (words.length === 0) return;

  const sizeMultiplierMap: Record<SubtitleStyleConfig['fontSize'], number> = {
    xxs: 0.028,
    xs: 0.035,
    sm: 0.042,
    md: 0.05,
    lg: 0.06,
  };
  const sizeMultiplier = sizeMultiplierMap[style.fontSize] ?? 0.042;
  const fontSizePx = Math.max(13, Math.round(canvasWidth * sizeMultiplier));
  const lineHeight = Math.round(fontSizePx * 1.24);
  const maxTextWidth = canvasWidth * 0.86;

  ctx.save();
  ctx.font = `800 ${fontSizePx}px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  const lines = wrapWordsIntoLines(ctx, words, maxTextWidth);
  const totalBlockHeight = lines.length * lineHeight;

  // Vertical safe-zone positioning
  let centerY: number;
  if (style.position === 'top') {
    centerY = canvasHeight * 0.16 + totalBlockHeight / 2;
  } else if (style.position === 'middle') {
    centerY = canvasHeight * 0.5;
  } else if (style.position === 'lower') {
    centerY = canvasHeight * 0.83 - totalBlockHeight / 2;
  } else if (style.position === 'lowest') {
    centerY = canvasHeight * 0.89 - totalBlockHeight / 2;
  } else {
    // 'bottom'
    centerY = canvasHeight * 0.76 - totalBlockHeight / 2;
  }

  const startY = centerY - totalBlockHeight / 2 + lineHeight / 2;

  // Progressive active-word calculation for dynamic viral highlight
  const cueDuration = Math.max(0.1, activeCue.end - activeCue.start);
  const progress = Math.max(
    0,
    Math.min(0.999, (currentTimeRel - activeCue.start) / cueDuration)
  );
  const activeWordGlobalIndex = Math.floor(progress * words.length);

  // Clean-box background behind entire block
  if (style.preset === 'clean-box') {
    const lineWidths = lines.map((line) => ctx.measureText(line.join(' ')).width);
    const maxLineW = Math.max(...lineWidths);
    const padX = fontSizePx * 0.65;
    const padY = fontSizePx * 0.35;
    const boxW = maxLineW + padX * 2;
    const boxH = totalBlockHeight + padY * 2;
    const boxX = (canvasWidth - boxW) / 2;
    const boxY = centerY - boxH / 2;
    const radius = Math.round(fontSizePx * 0.36);

    ctx.fillStyle = 'rgba(8, 12, 20, 0.82)';
    ctx.beginPath();
    ctx.roundRect(boxX, boxY, boxW, boxH, radius);
    ctx.fill();
  }

  let runningWordIndex = 0;
  const spaceWidth = ctx.measureText(' ').width;

  lines.forEach((lineWords, lineIdx) => {
    const lineText = lineWords.join(' ');
    const lineWidth = ctx.measureText(lineText).width;
    let cursorX = (canvasWidth - lineWidth) / 2;
    const y = startY + lineIdx * lineHeight;

    lineWords.forEach((word, wIdx) => {
      const wordWidth = ctx.measureText(word).width;
      const isHighlighted =
        style.preset === 'viral-bold' && runningWordIndex === activeWordGlobalIndex;

      if (style.preset === 'viral-bold') {
        ctx.lineJoin = 'round';
        ctx.miterLimit = 2;
        ctx.lineWidth = Math.max(4, Math.round(fontSizePx * 0.22));
        ctx.strokeStyle = '#05070B';
        ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
        ctx.shadowBlur = 10;
        ctx.shadowOffsetY = 3;
        ctx.strokeText(word, cursorX, y);

        ctx.shadowBlur = 0;
        ctx.shadowOffsetY = 0;
        ctx.fillStyle = isHighlighted ? style.highlightColor : '#FFFFFF';
        ctx.fillText(word, cursorX, y);
      } else if (style.preset === 'clean-box') {
        ctx.fillStyle =
          runningWordIndex === activeWordGlobalIndex
            ? style.highlightColor
            : '#F8FAFC';
        ctx.fillText(word, cursorX, y);
      } else {
        // Minimal preset
        ctx.shadowColor = 'rgba(0, 0, 0, 0.9)';
        ctx.shadowBlur = 8;
        ctx.shadowOffsetY = 2;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(word, cursorX, y);
      }

      cursorX += wordWidth + (wIdx < lineWords.length - 1 ? spaceWidth : 0);
      runningWordIndex++;
    });
  });

  ctx.restore();
};
