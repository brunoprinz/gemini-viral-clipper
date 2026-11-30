import { SubtitleCue } from '../types';
import { formatSecondsToTime, parseTimeStringToSeconds } from './timeUtils';

const parseFlexibleTime = (val: unknown): number => {
  if (typeof val === 'number' && !Number.isNaN(val)) return val;
  if (typeof val === 'string') {
    const cleaned = val.trim().replace(/s$/i, '');
    if (/^\d+([.,]\d+)?$/.test(cleaned)) {
      return parseFloat(cleaned.replace(',', '.'));
    }
    return parseTimeStringToSeconds(cleaned);
  }
  return 0;
};

/**
 * Repairs unescaped double quotes inside JSON string values (common in Gemini Chat
 * output when quoting speech or titles like `"title": "Ele disse: "oi""`).
 */
const repairUnescapedQuotesInJson = (input: string): string => {
  let out = '';
  let inString = false;

  const isJsonValueStartAfterComma = (idx: number): boolean => {
    let k = idx + 1;
    while (k < input.length && /\s/.test(input[k])) k++;
    if (k >= input.length) return true;
    const next = input[k];
    if (next === '"' || next === '{' || next === '[' || next === '}' || next === ']') {
      return true;
    }
    if (next === '-' || (next >= '0' && next <= '9')) return true;
    const rest = input.slice(k);
    if (/^(?:true|false|null)(?=[\s,}\]])/.test(rest)) return true;
    return false;
  };

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (!inString) {
      if (ch === '"') {
        inString = true;
      }
      out += ch;
      continue;
    }

    // Inside string
    if (ch === '\\') {
      out += ch;
      if (i + 1 < input.length) {
        out += input[i + 1];
        i++;
      }
      continue;
    }

    if (ch === '\n' || ch === '\r') {
      // Escape raw unescaped newlines inside JSON string values
      out += ch === '\n' ? '\\n' : '';
      continue;
    }

    if (ch === '"') {
      // Look ahead past whitespace to decide if this is a real closing quote
      let j = i + 1;
      while (j < input.length && /\s/.test(input[j])) j++;

      if (j >= input.length) {
        inString = false;
        out += ch;
        continue;
      }

      const nextNonWs = input[j];
      const isClosingQuote =
        nextNonWs === ':' ||
        nextNonWs === '}' ||
        nextNonWs === ']' ||
        (nextNonWs === ',' && isJsonValueStartAfterComma(j));

      if (isClosingQuote) {
        inString = false;
        out += ch;
      } else {
        out += '\\"';
      }
      continue;
    }

    out += ch;
  }

  return out;
};

/**
 * Strips common LLM JSON formatting issues (trailing commas, unescaped inner
 * quotes, BOM, non-breaking spaces).
 */
const sanitizeJsonText = (input: string): string => {
  const cleaned = input
    .replace(/^\uFEFF/, '')
    .replace(/\u00A0/g, ' ')
    .replace(/,\s*([}\]])/g, '$1')
    .trim();
  return repairUnescapedQuotesInJson(cleaned);
};

/**
 * String-aware balanced JSON extractor. Finds all top-level `[...]` or `{...}`
 * candidates in arbitrary text (ignoring brackets inside JSON strings or prose).
 */
export const extractJsonCandidates = (rawText: string): unknown[] => {
  const results: unknown[] = [];

  // Prefer fenced code blocks if present
  const codeBlocks: string[] = [];
  const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  let fenceMatch: RegExpExecArray | null;
  while ((fenceMatch = fenceRegex.exec(rawText)) !== null) {
    if (fenceMatch[1]) codeBlocks.push(fenceMatch[1]);
  }

  const sources = codeBlocks.length > 0 ? [...codeBlocks, rawText] : [rawText];

  for (const source of sources) {
    const text = source.replace(/^\s*json\s*\n/i, '').trim();

    // Try direct parse first
    for (const candidate of [text, sanitizeJsonText(text)]) {
      try {
        results.push(JSON.parse(candidate));
        return results;
      } catch {
        // Continue to bracket slice & balanced scan
      }
    }

    // Try outer [...] or {...} slice with quote sanitization (handles prose + unescaped inner quotes)
    const firstArr = text.indexOf('[');
    const lastArr = text.lastIndexOf(']');
    if (firstArr !== -1 && lastArr > firstArr) {
      const arrSlice = text.slice(firstArr, lastArr + 1);
      for (const candidate of [arrSlice, sanitizeJsonText(arrSlice)]) {
        try {
          results.push(JSON.parse(candidate));
          return results;
        } catch {
          // Continue to balanced scan
        }
      }
    }

    // Balanced bracket scan
    for (let i = 0; i < text.length; i++) {
      const openChar = text[i];
      if (openChar !== '[' && openChar !== '{') continue;
      const closeChar = openChar === '[' ? ']' : '}';

      let depth = 0;
      let inString = false;
      let escaped = false;

      for (let j = i; j < text.length; j++) {
        const ch = text[j];
        if (inString) {
          if (escaped) {
            escaped = false;
          } else if (ch === '\\') {
            escaped = true;
          } else if (ch === '"') {
            inString = false;
          }
          continue;
        }

        if (ch === '"') {
          inString = true;
        } else if (ch === openChar) {
          depth++;
        } else if (ch === closeChar) {
          depth--;
          if (depth === 0) {
            const slice = text.slice(i, j + 1);
            for (const attempt of [slice, sanitizeJsonText(slice)]) {
              try {
                results.push(JSON.parse(attempt));
                break;
              } catch {
                // Keep trying
              }
            }
            i = j;
            break;
          }
        }
      }
    }

    if (results.length > 0) return results;

    // Fallback: if Gemini truncated the end of a long array (missing final ']'),
    // recover every complete top-level {...} object inside the first '['.
    const firstBracket = text.indexOf('[');
    if (firstBracket !== -1) {
      const recovered: unknown[] = [];
      for (let i = firstBracket + 1; i < text.length; i++) {
        if (text[i] !== '{') continue;
        let depth = 0;
        let inString = false;
        let escaped = false;
        for (let j = i; j < text.length; j++) {
          const ch = text[j];
          if (inString) {
            if (escaped) escaped = false;
            else if (ch === '\\') escaped = true;
            else if (ch === '"') inString = false;
            continue;
          }
          if (ch === '"') inString = true;
          else if (ch === '{') depth++;
          else if (ch === '}') {
            depth--;
            if (depth === 0) {
              const slice = text.slice(i, j + 1);
              for (const attempt of [slice, sanitizeJsonText(slice)]) {
                try {
                  recovered.push(JSON.parse(attempt));
                  break;
                } catch {
                  // ignore
                }
              }
              i = j;
              break;
            }
          }
        }
      }
      if (recovered.length > 0) {
        results.push(recovered);
        return results;
      }
    }
  }

  return results;
};

export const formatFlexibleClipTimestamp = (val: unknown, fallback = '00:00'): string => {
  if (typeof val === 'number' && !Number.isNaN(val)) {
    return formatSecondsToTime(val);
  }
  if (typeof val === 'string' && val.trim()) {
    const trimmed = val.trim();
    if (/^\d+(\.\d+)?$/.test(trimmed)) {
      return formatSecondsToTime(parseFloat(trimmed));
    }
    return trimmed;
  }
  return fallback;
};

/**
 * Normalizes an array of raw cue objects from Gemini JSON into clean
 * clip-relative SubtitleCue items (handles both relative 0..duration and
 * absolute video timestamps automatically).
 */
export const normalizeRawCues = (
  rawItems: unknown[],
  clipStartSec: number,
  clipDuration: number
): SubtitleCue[] => {
  const parsed = rawItems
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const obj = item as Record<string, unknown>;
      const text = String(obj.text ?? obj.texto ?? obj.caption ?? obj.line ?? '').trim();
      if (!text) return null;

      const start = parseFlexibleTime(obj.start ?? obj.inicio ?? obj.from ?? 0);
      const endRaw = parseFlexibleTime(obj.end ?? obj.fim ?? obj.to ?? start + 2);
      const end = endRaw > start ? endRaw : start + 1.5;
      return { start, end, text };
    })
    .filter((x): x is { start: number; end: number; text: string } => x !== null);

  if (parsed.length === 0) return [];

  const minStart = Math.min(...parsed.map((c) => c.start));
  const maxEnd = Math.max(...parsed.map((c) => c.end));
  const looksAbsolute =
    clipStartSec >= 3 &&
    minStart >= clipStartSec - 1 &&
    maxEnd > clipDuration + 1.5;

  const shift = looksAbsolute ? clipStartSec : 0;

  return parsed
    .map((c, idx) => {
      const start = Math.max(0, c.start - shift);
      const end = Math.max(start + 0.2, c.end - shift);
      return {
        id: `cue-${Date.now()}-${idx}`,
        start: Number(start.toFixed(2)),
        end: Number(end.toFixed(2)),
        text: c.text,
      };
    })
    .filter((c) => c.end > c.start && (!looksAbsolute || c.start < clipDuration));
};

/**
 * Parses pasted subtitle text in either Gemini JSON format (direct cue array OR
 * full clip array containing `cues`) OR standard .SRT format.
 */
export const parseSubtitlesInput = (
  rawInput: string,
  clipStartSec: number,
  clipDuration: number,
  clipTitle?: string
): SubtitleCue[] => {
  const trimmed = rawInput.trim();
  if (!trimmed) return [];

  const candidates = extractJsonCandidates(trimmed);
  for (const parsed of candidates) {
    if (Array.isArray(parsed)) {
      // 1a. Try direct array of cues [{start, end, text}]
      const directCues = normalizeRawCues(parsed, clipStartSec, clipDuration);
      if (directCues.length > 0) return directCues;

      // 1b. Handle full clips array [{title, start, end, cues: [...]}] pasted into subtitle box
      const clipObjects = parsed.filter(
        (item): item is Record<string, unknown> =>
          Boolean(
            item &&
              typeof item === 'object' &&
              Array.isArray(
                (item as Record<string, unknown>).cues ??
                  (item as Record<string, unknown>).subtitles ??
                  (item as Record<string, unknown>).captions ??
                  (item as Record<string, unknown>).legendas
              )
          )
      );

      if (clipObjects.length > 0) {
        const normalizedTargetTitle = (clipTitle || '').trim().toLowerCase();
        const matchedClip =
          clipObjects.find((obj) => {
            const t = String(obj.title ?? obj.titulo ?? '').trim().toLowerCase();
            if (normalizedTargetTitle && t && t === normalizedTargetTitle) return true;
            const st = parseFlexibleTime(obj.start ?? obj.inicio ?? -999);
            return Math.abs(st - clipStartSec) <= 2;
          }) || clipObjects[0];

        const nestedCues =
          matchedClip.cues ??
          matchedClip.subtitles ??
          matchedClip.captions ??
          matchedClip.legendas;

        if (Array.isArray(nestedCues)) {
          const cues = normalizeRawCues(nestedCues, clipStartSec, clipDuration);
          if (cues.length > 0) return cues;
        }
      }
    } else if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      const nested =
        obj.cues ?? obj.subtitles ?? obj.captions ?? obj.legendas ?? obj.transcript;
      if (Array.isArray(nested)) {
        const cues = normalizeRawCues(nested, clipStartSec, clipDuration);
        if (cues.length > 0) return cues;
      }
    }
  }

  // Fallback to .SRT parsing
  const srtBlocks = trimmed.split(/\r?\n\r?\n+/);
  const srtRaw: Array<{ start: number; end: number; text: string }> = [];
  for (const block of srtBlocks) {
    const lines = block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const timeLineIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeLineIdx === -1) continue;

    const [startStr, endStr] = lines[timeLineIdx].split('-->').map((s) => s.trim());
    const text = lines.slice(timeLineIdx + 1).join(' ').trim();
    if (!text) continue;

    srtRaw.push({
      start: parseTimeStringToSeconds(startStr),
      end: parseTimeStringToSeconds(endStr),
      text,
    });
  }

  if (srtRaw.length > 0) {
    return normalizeRawCues(srtRaw, clipStartSec, clipDuration);
  }

  throw new Error(
    'Formato não reconhecido. Cole o array JSON de legendas do Gemini ou um texto .SRT válido.'
  );
};

/**
 * Splits longer YouTube caption segments into punchy 2-4 word real-time cues
 * aligned proportionally within each segment's timeframe.
 */
export const chunkTranscriptSegmentsToCues = (
  segments: Array<{ start: number; end: number; text: string }>,
  clipStartSec: number,
  clipEndSec: number,
  wordsPerCue = 4
): SubtitleCue[] => {
  const clipDuration = Math.max(0.5, clipEndSec - clipStartSec);
  const cues: SubtitleCue[] = [];
  let counter = 0;

  for (const seg of segments) {
    if (seg.end < clipStartSec || seg.start > clipEndSec) continue;

    const relStart = Math.max(0, seg.start - clipStartSec);
    const relEnd = Math.min(clipDuration, seg.end - clipStartSec);
    const segDur = relEnd - relStart;
    if (segDur <= 0.1) continue;

    const words = seg.text.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;

    if (words.length <= wordsPerCue) {
      cues.push({
        id: `cue-yt-${Date.now()}-${counter++}`,
        start: Number(relStart.toFixed(2)),
        end: Number(relEnd.toFixed(2)),
        text: words.join(' '),
      });
      continue;
    }

    const totalWords = words.length;
    for (let i = 0; i < totalWords; i += wordsPerCue) {
      const slice = words.slice(i, i + wordsPerCue);
      const fracStart = i / totalWords;
      const fracEnd = Math.min(1, (i + slice.length) / totalWords);
      const chunkStart = relStart + segDur * fracStart;
      const chunkEnd = relStart + segDur * fracEnd;

      cues.push({
        id: `cue-yt-${Date.now()}-${counter++}`,
        start: Number(chunkStart.toFixed(2)),
        end: Number(Math.max(chunkStart + 0.25, chunkEnd).toFixed(2)),
        text: slice.join(' '),
      });
    }
  }

  return cues;
};
