/**
 * Recursive secret & PII redaction helper applied before persisting or
 * broadcasting agent execution payloads.
 */

const SENSITIVE_KEY_PATTERN =
  /^(api[_-]?key|secret|token|access[_-]?token|refresh[_-]?token|id[_-]?token|password|passwd|authorization|cookie|set[_-]?cookie|private[_-]?key|client[_-]?secret|x[_-]?api[_-]?key|credential|ssn|credit[_-]?card|card[_-]?number)$/i;

const SECRET_VALUE_PATTERNS: ReadonlyArray<{ pattern: RegExp; replacement: string }> = [
  {
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replacement: '[REDACTED_PRIVATE_KEY]',
  },
  { pattern: /\bAIza[0-9A-Za-z\-_]{20,}\b/g, replacement: '[REDACTED_API_KEY]' },
  { pattern: /\bsk-[0-9A-Za-z\-_]{16,}\b/g, replacement: '[REDACTED_API_KEY]' },
  { pattern: /\bgh[pousr]_[0-9A-Za-z]{20,}\b/g, replacement: '[REDACTED_TOKEN]' },
  { pattern: /\bpf_[0-9A-Za-z\-_]{16,}\b/g, replacement: '[REDACTED_API_KEY]' },
  { pattern: /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi, replacement: 'Bearer [REDACTED_TOKEN]' },
  { pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, replacement: '[REDACTED_EMAIL]' },
  { pattern: /\b\d{3}-\d{2}-\d{4}\b/g, replacement: '[REDACTED_SSN]' },
  { pattern: /\b(?:\d[ -]?){13,19}\b/g, replacement: '[REDACTED_CARD]' },
];

export interface RedactionResult<T> {
  value: T;
  redactionCount: number;
}

function redactString(input: string): { text: string; count: number } {
  let text = input;
  let count = 0;
  for (const { pattern, replacement } of SECRET_VALUE_PATTERNS) {
    pattern.lastIndex = 0;
    const matches = text.match(pattern);
    if (matches && matches.length > 0) {
      count += matches.length;
      text = text.replace(pattern, replacement);
    }
  }
  return { text, count };
}

function redactInternal(value: unknown, depth: number): { out: unknown; count: number } {
  if (depth > 12) return { out: '[TRUNCATED_DEPTH]', count: 0 };
  if (value === null || typeof value === 'boolean') return { out: value, count: 0 };
  if (typeof value === 'number') {
    return Number.isFinite(value) ? { out: value, count: 0 } : { out: String(value), count: 0 };
  }
  if (typeof value === 'string') {
    const r = redactString(value);
    return { out: r.text, count: r.count };
  }
  if (Array.isArray(value)) {
    let total = 0;
    const arr = value.map((item) => {
      const r = redactInternal(item, depth + 1);
      total += r.count;
      return r.out;
    });
    return { out: arr, count: total };
  }
  if (typeof value === 'object') {
    let total = 0;
    const result: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        result[k] = '[REDACTED]';
        total += 1;
      } else {
        const r = redactInternal(v, depth + 1);
        result[k] = r.out;
        total += r.count;
      }
    }
    return { out: result, count: total };
  }
  return { out: String(value), count: 0 };
}

export function redactSensitiveData<T>(value: T): RedactionResult<T> {
  const res = redactInternal(value, 0);
  return { value: res.out as T, redactionCount: res.count };
}
