export function sanitizeText(value: unknown, maxLen = 500): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isValidDocumentId(id: unknown): id is string {
  return typeof id === 'string' && id.length >= 1 && id.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(id);
}

export function assertNoMongoOperators(obj: unknown, depth = 0): void {
  if (depth > 8 || obj === null || typeof obj !== 'object') return;
  if (Array.isArray(obj)) {
    for (const item of obj) assertNoMongoOperators(item, depth + 1);
    return;
  }
  for (const [k, v] of Object.entries(obj)) {
    if (k.startsWith('$') || k.includes('.')) {
      throw new Error('Invalid operator key in request payload.');
    }
    assertNoMongoOperators(v, depth + 1);
  }
}
