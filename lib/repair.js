// Core repair logic for the LLM JSON Repair tool. Tested standalone with
// node before being inlined into the tool page.

function extractCandidates(text) {
  // Extract fenced code blocks, then mask them out (same length, so it's
  // safe to keep scanning) and also brace-scan the remainder — a response
  // can contain both a fenced JSON block and a separate bare one.
  const fenceRe = /```(?:json|jsonc|js|javascript)?\s*\n([\s\S]*?)```/gi;
  const fenced = [];
  let m;
  let maskedText = text;
  while ((m = fenceRe.exec(text))) {
    fenced.push(m[1].trim());
    maskedText = maskedText.slice(0, m.index) + ' '.repeat(m[0].length) + maskedText.slice(m.index + m[0].length);
  }

  // Scan for balanced-looking { ... } or [ ... ] substrings in whatever's
  // left, respecting string literals so braces inside strings don't
  // confuse depth.
  const candidates = [...fenced];
  let i = 0;
  const n = maskedText.length;
  text = maskedText;
  while (i < n) {
    const ch = text[i];
    if (ch === '{' || ch === '[') {
      const open = ch;
      const close = open === '{' ? '}' : ']';
      let depth = 0;
      let inStr = null;
      let escape = false;
      let j = i;
      let truncated = true;
      for (; j < n; j++) {
        const c = text[j];
        if (inStr) {
          if (escape) {
            escape = false;
          } else if (c === '\\') {
            escape = true;
          } else if (c === inStr) {
            inStr = null;
          }
          continue;
        }
        if (c === '"' || c === "'") {
          inStr = c;
          continue;
        }
        if (c === open) depth++;
        else if (c === close) {
          depth--;
          if (depth === 0) {
            truncated = false;
            j++;
            break;
          }
        }
      }
      candidates.push(text.slice(i, j));
      i = j;
    } else {
      i++;
    }
  }
  return candidates;
}

function repairCandidate(raw) {
  const fixes = new Set();
  let out = '';
  let inStr = null; // '"' or "'"
  let escape = false;
  let i = 0;
  const n = raw.length;

  while (i < n) {
    const c = raw[i];

    if (inStr) {
      if (escape) {
        out += c;
        escape = false;
        i++;
        continue;
      }
      if (c === '\\') {
        out += c;
        escape = true;
        i++;
        continue;
      }
      if (c === inStr) {
        // closing the string
        out += '"';
        inStr = null;
        i++;
        continue;
      }
      if (inStr === "'" && c === '"') {
        // raw double-quote inside a single-quoted string: escape it
        out += '\\"';
        i++;
        continue;
      }
      out += c;
      i++;
      continue;
    }

    if (c === '"') {
      inStr = '"';
      out += '"';
      i++;
      continue;
    }
    if (c === "'") {
      inStr = "'";
      out += '"';
      fixes.add('single-quoted strings converted to double-quoted');
      i++;
      continue;
    }

    // trailing comma before a closing bracket
    if (c === ',') {
      let k = i + 1;
      while (k < n && /\s/.test(raw[k])) k++;
      if (raw[k] === '}' || raw[k] === ']') {
        fixes.add('trailing commas removed');
        i++;
        continue;
      }
    }

    // identifiers: could be an unquoted key, or a bareword literal (True/False/None/NaN/undefined)
    if (/[A-Za-z_$]/.test(c)) {
      let k = i;
      while (k < n && /[A-Za-z0-9_$]/.test(raw[k])) k++;
      const word = raw.slice(i, k);
      let p = k;
      while (p < n && /\s/.test(raw[p])) p++;
      const isKey = raw[p] === ':';

      const LITERAL_MAP = {
        True: 'true',
        False: 'false',
        None: 'null',
        NaN: 'null',
        Infinity: 'null',
        undefined: 'null',
      };

      if (isKey) {
        out += '"' + word + '"';
        fixes.add('unquoted object keys quoted');
      } else if (Object.prototype.hasOwnProperty.call(LITERAL_MAP, word)) {
        out += LITERAL_MAP[word];
        fixes.add('Python/JS-style literals (True/False/None/NaN/undefined) converted to JSON');
      } else if (word === 'true' || word === 'false' || word === 'null') {
        out += word;
      } else {
        // Unrecognized bareword value — leave as-is; will likely fail to
        // parse, surfaced to the user rather than silently guessed at.
        out += word;
      }
      i = k;
      continue;
    }

    out += c;
    i++;
  }

  return { cleaned: out, fixes };
}

function scanState(s) {
  // Returns { stack, inStr } describing what's left open at EOF.
  const stack = [];
  let inStr = null;
  let escape = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (escape) escape = false;
      else if (c === '\\') escape = true;
      else if (c === inStr) inStr = null;
      continue;
    }
    if (c === '"') inStr = '"';
    else if (c === '{') stack.push('}');
    else if (c === '[') stack.push(']');
    else if (c === '}' || c === ']') stack.pop();
  }
  return { stack, inStr };
}

function closeUnterminated(s) {
  const { stack, inStr } = scanState(s);
  if (!stack.length && !inStr) return null;
  let out = s;
  if (inStr) out += '"';
  out += stack.reverse().join('');
  return out;
}

// Truncated LLM output commonly ends mid-token (mid-string, mid-key, or
// with a dangling ",") because generation stopped at a token limit, not a
// syntax boundary. Trim trailing characters until what's left parses once
// closed, rather than only handling the single "just close the brackets"
// case.
function repairTruncated(cleaned) {
  const maxTrim = Math.min(500, cleaned.length);
  for (let trim = 0; trim <= maxTrim; trim++) {
    const candidate = trim === 0 ? cleaned : cleaned.slice(0, -trim);
    if (!candidate.trim()) break;
    const closed = closeUnterminated(candidate) || candidate;
    try {
      const value = JSON.parse(closed);
      return { value, trimmed: trim > 0 };
    } catch (e) {
      // keep trimming
    }
  }
  return null;
}

function repairJson(raw) {
  const { cleaned, fixes } = repairCandidate(raw);
  try {
    const value = JSON.parse(cleaned);
    return { ok: true, value, fixes: [...fixes] };
  } catch (e) {
    const repaired = repairTruncated(cleaned);
    if (repaired) {
      fixes.add('closed unterminated bracket(s)/string from truncated output');
      if (repaired.trimmed) fixes.add('trimmed an incomplete trailing token from truncated output');
      return { ok: true, value: repaired.value, fixes: [...fixes] };
    }
    return { ok: false, error: e.message, cleaned, fixes: [...fixes] };
  }
}

function repairAll(text) {
  const candidates = extractCandidates(text);
  if (!candidates.length) return { results: [], noneFound: true };
  return { results: candidates.map(repairJson), noneFound: false };
}

module.exports = { repairAll, repairJson, extractCandidates };
