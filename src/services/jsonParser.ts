/**
 * Repairs common LLM JSON formatting issues such as:
 * - Markdown code fences (```json ... ```)
 * - Smart/curly quotes inside strings
 * - Unescaped double quotes inside JSON string values (e.g. 'falar assim: "Não..." sabe')
 * - Trailing commas before } or ]
 */
export const repairLlmJson = (input: string): string => {
  let text = input
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .trim();

  // Extract outermost JSON array or object if surrounded by prose
  const firstBracket = text.indexOf('[');
  const firstBrace = text.indexOf('{');
  let startIdx = -1;
  let openChar = '[';
  let closeChar = ']';

  if (firstBracket !== -1 && (firstBrace === -1 || firstBracket < firstBrace)) {
    startIdx = firstBracket;
    openChar = '[';
    closeChar = ']';
  } else if (firstBrace !== -1) {
    startIdx = firstBrace;
    openChar = '{';
    closeChar = '}';
  }

  if (startIdx !== -1) {
    const lastIdx = text.lastIndexOf(closeChar);
    if (lastIdx > startIdx) {
      text = text.slice(startIdx, lastIdx + 1);
    } else if (openChar === '[') {
      text = text.slice(startIdx);
    }
  }

  // State-machine repair for unescaped inner double quotes
  const out: string[] = [];
  let inString = false;
  let stringRole: 'key' | 'value' | 'array-item' = 'value';
  const stack: Array<'object' | 'array'> = [];
  // Track whether the next string in an object is a key or a value
  let expectingObjectKey = false;

  const peekNextNonWs = (from: number): { ch: string; idx: number } => {
    let j = from;
    while (j < text.length && /\s/.test(text[j])) j++;
    return { ch: text[j] ?? '', idx: j };
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (!inString) {
      if (ch === '{') {
        stack.push('object');
        expectingObjectKey = true;
        out.push(ch);
      } else if (ch === '[') {
        stack.push('array');
        expectingObjectKey = false;
        out.push(ch);
      } else if (ch === '}' || ch === ']') {
        // Remove trailing comma right before closing bracket/brace
        for (let k = out.length - 1; k >= 0; k--) {
          if (/\s/.test(out[k])) continue;
          if (out[k] === ',') {
            out[k] = '';
          }
          break;
        }
        stack.pop();
        const top = stack[stack.length - 1];
        expectingObjectKey = top === 'object';
        out.push(ch);
      } else if (ch === ':') {
        expectingObjectKey = false;
        out.push(ch);
      } else if (ch === ',') {
        const top = stack[stack.length - 1];
        expectingObjectKey = top === 'object';
        out.push(ch);
      } else if (ch === '"') {
        inString = true;
        const top = stack[stack.length - 1];
        if (top === 'object') {
          stringRole = expectingObjectKey ? 'key' : 'value';
        } else {
          stringRole = 'array-item';
        }
        out.push(ch);
      } else {
        out.push(ch);
      }
      continue;
    }

    // Inside string
    if (ch === '\\') {
      // Preserve valid escape sequence
      if (i + 1 < text.length) {
        out.push(ch, text[i + 1]);
        i++;
      } else {
        out.push('\\\\');
      }
      continue;
    }

    if (ch === '\n' || ch === '\r') {
      // Raw newlines inside JSON strings should be escaped or space
      out.push(ch === '\n' ? '\\n' : '');
      continue;
    }

    if (ch === '"') {
      const { ch: nextCh, idx: nextIdx } = peekNextNonWs(i + 1);
      let isClosingQuote = false;

      if (stringRole === 'key') {
        isClosingQuote = nextCh === ':';
      } else if (stringRole === 'value') {
        if (nextCh === '}' || nextCh === '') {
          isClosingQuote = true;
        } else if (nextCh === ',') {
          const afterComma = peekNextNonWs(nextIdx + 1).ch;
          // After a property value comma, next token in object must be a key (") or closing (})
          isClosingQuote = afterComma === '"' || afterComma === '}';
        }
      } else {
        // array-item
        if (nextCh === ']' || nextCh === '') {
          isClosingQuote = true;
        } else if (nextCh === ',') {
          const afterComma = peekNextNonWs(nextIdx + 1).ch;
          isClosingQuote =
            afterComma === '"' ||
            afterComma === '{' ||
            afterComma === '[' ||
            afterComma === ']' ||
            /[-0-9tfn]/.test(afterComma);
        }
      }

      if (isClosingQuote) {
        inString = false;
        out.push('"');
      } else {
        // Inner unescaped quote inside prose -> escape it safely
        out.push('\\"');
      }
      continue;
    }

    out.push(ch);
  }

  return out.join('');
};

export const parseGeminiJson = (raw: string): unknown => {
  const trimmed = raw.replace(/```json/gi, '').replace(/```/g, '').trim();
  // Try fast path first
  try {
    const match = trimmed.match(/\[[\s\S]*\]/);
    return JSON.parse(match ? match[0] : trimmed);
  } catch {
    // Fallback to structural repair
    const repaired = repairLlmJson(raw);
    return JSON.parse(repaired);
  }
};
