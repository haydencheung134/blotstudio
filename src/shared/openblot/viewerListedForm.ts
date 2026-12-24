// Prompt 300 (spec Rev 337 OB-2 viewer.html, OB-3 `files`, OB-S4 `files`) - how a package's own viewer.html is listed. The viewer embeds openblot.json and
// signature/signature.json, which both list viewer.html, so a hash of the whole file could never be written. It is listed (size and SHA-256), and signed, in its
// EMPTY form: the bytes with the content of its `<script type="application/json" id="openblot-data">` element (the first one) replaced by `null` - exactly the
// empty viewer of the same BlotStudio version. The embedded files are each checked against the same lists by the viewer itself. The reader side does the same in
// src/main/openblot/viewer/openblotCheck.js (viewerListedForm); keep the two identical.

export const VIEWER_PACKAGE_PATH = 'viewer.html'
export const VIEWER_DATA_OPEN = '<script type="application/json" id="openblot-data">'
const CLOSE = '</script>'

function indexOf(hay: Uint8Array, needle: Uint8Array, from: number): number {
  outer: for (let i = from; i <= hay.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer
    return i
  }
  return -1
}

export function viewerListedForm(bytes: Uint8Array): Uint8Array {
  const enc = new TextEncoder()
  const open = enc.encode(VIEWER_DATA_OPEN)
  const a = indexOf(bytes, open, 0)
  if (a < 0) return bytes
  const start = a + open.length
  const end = indexOf(bytes, enc.encode(CLOSE), start)
  if (end < 0) return bytes
  const nul = enc.encode('null')
  const out = new Uint8Array(start + nul.length + (bytes.length - end))
  out.set(bytes.subarray(0, start), 0)
  out.set(nul, start)
  out.set(bytes.subarray(end), start + nul.length)
  return out
}
