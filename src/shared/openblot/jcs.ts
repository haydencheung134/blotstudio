// Wave 296 OB-S4 (Prompt 298) - RFC 8785 JSON Canonicalization Scheme (JCS): the exact bytes a signature is made over. Pure TS, no Node and no DOM API, so the
// browser viewer / verifier page (P299) can carry the same code. Rules: object keys sorted by their UTF-16 code units (JavaScript's default string order), numbers in
// the ECMAScript Number-to-String form (-0 is `0`; NaN and Infinity are refused), strings with the minimal JSON escapes (`"`, `\`, \b \t \n \f \r, other controls
// below U+0020 as \u00xx in lower case; everything else, `/` and non-ASCII included, as itself), no whitespace. `undefined` members are left out (as JSON.stringify).

const SHORT_ESCAPES: Record<number, string> = { 0x08: '\\b', 0x09: '\\t', 0x0a: '\\n', 0x0c: '\\f', 0x0d: '\\r', 0x22: '\\"', 0x5c: '\\\\' }

export function jcsString(s: string): string {
  let out = '"'
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    const short = SHORT_ESCAPES[c]
    if (short !== undefined) out += short
    else if (c < 0x20) out += '\\u' + c.toString(16).padStart(4, '0')
    else out += s[i]
  }
  return out + '"'
}

export function jcsNumber(n: number): string {
  if (!Number.isFinite(n)) throw new Error('JCS: a number must be finite')
  if (n === 0) return '0' // -0 too
  return String(n) // ECMAScript Number::toString is exactly the form RFC 8785 asks for
}

export function canonicalize(value: unknown): string {
  if (value === null) return 'null'
  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false'
    case 'number':
      return jcsNumber(value)
    case 'string':
      return jcsString(value)
    case 'object': {
      const withJson = value as { toJSON?: () => unknown }
      if (typeof withJson.toJSON === 'function') return canonicalize(withJson.toJSON())
      if (Array.isArray(value)) return '[' + value.map((v) => (v === undefined || typeof v === 'function' ? 'null' : canonicalize(v))).join(',') + ']'
      const record = value as Record<string, unknown>
      const keys = Object.keys(record)
        .filter((k) => record[k] !== undefined && typeof record[k] !== 'function')
        .sort() // UTF-16 code unit order
      return '{' + keys.map((k) => jcsString(k) + ':' + canonicalize(record[k])).join(',') + '}'
    }
    default:
      throw new Error(`JCS: cannot canonicalize a ${typeof value}`)
  }
}

// The UTF-8 bytes of JCS(value): what Ed25519 signs (TextEncoder exists in Node and every browser)
export function canonicalBytes(value: unknown): Uint8Array {
  return new TextEncoder().encode(canonicalize(value))
}
