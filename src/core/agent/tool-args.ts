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
  if (Array.isArray(type)) return type.some((t) => matchesPrimitiveType(val, t));
  if (type === 'null') return val === null;
  if (type === 'array') return Array.isArray(val);
  if (type === 'object') return typeof val === 'object' && val !== null && !Array.isArray(val);
  if (type === 'string') return typeof val === 'string';
  if (type === 'boolean') return typeof val === 'boolean';
  if (type === 'number') return typeof val === 'number' && Number.isFinite(val);
  if (type === 'integer') return typeof val === 'number' && Number.isInteger(val);
  return true;
}

type Schema = Record<string, unknown>;
const isRecord = (v: unknown): v is Schema => typeof v === 'object' && v !== null && !Array.isArray(v);
const MAX_DEPTH = 8;

/** The schema a part really has: a local $ref followed, and of "this or null" the part that isn't null. */
function plainSchema(spec: unknown, root: Schema): { spec: Schema; nullable: boolean } {
  let s = isRecord(spec) ? spec : {};
  let nullable = false;
  for (let i = 0; i < MAX_DEPTH; i++) {
    if (typeof s.$ref === 'string' && s.$ref.startsWith('#/')) {
      let at: unknown = root;
      for (const key of s.$ref.slice(2).split('/')) at = isRecord(at) ? at[key.replace(/~1/g, '/').replace(/~0/g, '~')] : undefined;
      if (!isRecord(at)) break;
      s = at;
      continue;
    }
    const choices = (Array.isArray(s.anyOf) ? s.anyOf : Array.isArray(s.oneOf) ? s.oneOf : []).filter(isRecord);
    const real = choices.filter((c) => c.type !== 'null');
    nullable ||= real.length < choices.length;
    if (choices.length < 2 || real.length !== 1) break;
    s = real[0];
  }
  return { spec: s, nullable: nullable || allowsNull(s.type) };
}

const NUMBER = /^[+-]?(\d+|\d{1,3}(,\d{2,3})+)(\.\d+)?$/;

/**
 * Reads what a model sent as what the schema asks for, where there is only one way to: a list or a number written as
 * a string, one thing where a list is wanted, and null or "" for something it meant to leave out.
 */
export function tidyArgs(schema: Schema | undefined, args: unknown): unknown {
  const root = schema ?? {};
  const tidy = (raw: unknown, value: unknown, depth: number): unknown => {
    const { spec } = plainSchema(raw, root);
    const types = Array.isArray(spec.type) ? spec.type.filter((t) => t !== 'null') : [spec.type];
    const type = types.length === 1 ? types[0] : undefined;
    let v = value;
    if (depth > MAX_DEPTH) return v;
    if (typeof v === 'string' && (type === 'array' || type === 'object')) {
      try {
        const read: unknown = JSON.parse(v);
        if (typeof read === 'object' && read !== null) v = read;
      } catch {
        // Not JSON: it is one plain thing, or validateArgs reports the wrong type to the model.
      }
    }
    if (typeof v === 'string') {
      const text = v.trim();
      if ((type === 'number' || type === 'integer') && NUMBER.test(text)) v = Number(text.replace(/,/g, ''));
      if (type === 'boolean' && /^(true|false)$/i.test(text)) v = text.toLowerCase() === 'true';
    } else if (type === 'string' && typeof v === 'number') v = String(v);
    if (type === 'array') {
      if (!Array.isArray(v) && v !== null && matchesPrimitiveType(v, plainSchema(spec.items, root).spec.type)) v = [v];
      if (Array.isArray(v) && isRecord(spec.items)) v = v.map((x) => tidy(spec.items, x, depth + 1));
    }
    if (isRecord(v) && isRecord(spec.properties)) {
      const required = Array.isArray(spec.required) ? spec.required : [];
      const out: Schema = {};
      for (const [key, x] of Object.entries(v)) {
        const prop = spec.properties[key];
        if (prop === undefined) {
          out[key] = x;
          continue;
        }
        const p = plainSchema(prop, root);
        const leftOut =
          (x === null && !p.nullable && p.spec.type !== undefined) ||
          (x === '' && (p.spec.format || p.spec.enum || p.spec.pattern || (p.spec.type !== undefined && p.spec.type !== 'string')));
        if (leftOut && !required.includes(key)) continue;
        out[key] = tidy(prop, x, depth + 1);
      }
      v = out;
    }
    return v;
  };
  return isRecord(args) ? tidy({ type: 'object', ...root }, args, 0) : args;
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
