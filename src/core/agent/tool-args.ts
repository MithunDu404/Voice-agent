export const CUT_SUFFIX = '…(cut)';

export const stringify = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v ?? null));

export function capText(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - CUT_SUFFIX.length)}${CUT_SUFFIX}`;
}

export function wrapTag(tag: string, text: string, max: number): string {
  return `<${tag}>${capText(text, max)}</${tag}>`;
}

export function stableJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : stableJson(x))).join(',')}]`;
  const rec = v as Record<string, unknown>;
  const keys = Object.keys(rec)
    .filter((k) => rec[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableJson(rec[k])}`).join(',')}}`;
}

export function allowsNull(type: unknown): boolean {
  return type === 'null' || (Array.isArray(type) && type.includes('null'));
}

export function matchesPrimitiveType(val: unknown, type: unknown): boolean {
  if (type === 'array') return Array.isArray(val);
  if (type === 'object') return typeof val === 'object' && val !== null && !Array.isArray(val);
  if (type === 'string') return typeof val === 'string';
  if (type === 'boolean') return typeof val === 'boolean';
  if (type === 'number') return typeof val === 'number' && Number.isFinite(val);
  if (type === 'integer') return typeof val === 'number' && Number.isInteger(val);
  return true;
}

/** Some models send an array or object parameter as a JSON string: read it as what the schema asks for. */
export function parseJsonStrings(schema: Record<string, unknown> | undefined, args: unknown): unknown {
  if (!schema || typeof args !== 'object' || args === null || Array.isArray(args)) return args;
  const props = (typeof schema.properties === 'object' && schema.properties !== null ? schema.properties : {}) as Record<
    string,
    Record<string, unknown> | undefined
  >;
  const out = { ...(args as Record<string, unknown>) };
  for (const [key, spec] of Object.entries(props)) {
    const v = out[key];
    if (typeof v !== 'string' || (spec?.type !== 'array' && spec?.type !== 'object')) continue;
    try {
      out[key] = JSON.parse(v);
    } catch {
      // Not JSON: validateArgs reports the wrong type to the model.
    }
  }
  return out;
}

export function validateArgs(schema: Record<string, unknown> | undefined, args: unknown): string | null {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return 'Arguments must be a JSON object.';
  if (!schema) return null;
  const obj = args as Record<string, unknown>;
  const props = (typeof schema.properties === 'object' && schema.properties !== null ? schema.properties : {}) as Record<
    string,
    Record<string, unknown> | undefined
  >;
  const required = Array.isArray(schema.required) ? schema.required.filter((r): r is string => typeof r === 'string') : [];
  for (const key of required) {
    if (!(key in obj) || obj[key] === undefined || (obj[key] === null && !allowsNull(props[key]?.type))) {
      return `Missing required parameter: ${key}`;
    }
    const expected = props[key]?.type;
    if (!matchesPrimitiveType(obj[key], expected)) return `Invalid parameter "${key}": expected ${String(expected)}.`;
  }
  for (const [key, spec] of Object.entries(props)) {
    if (!(key in obj) || obj[key] === undefined) continue;
    if (!matchesPrimitiveType(obj[key], spec?.type)) return `Invalid parameter "${key}": expected ${String(spec?.type)}.`;
  }
  return null;
}
