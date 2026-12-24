/* global crypto, TextEncoder, TextDecoder, Response, DecompressionStream */
// Prompt 299 (spec Rev 337 OB-V3, OB-S4..OB-S6) - THE check code of the Open Blot reader side, one source built into both pages: the interactive figure (viewer.html) and the
// offline verifier page (BlotStudio passport verifier.html). Plain ES2020, no DOM: the same file runs in plain Node (scripts/verify-openblot-crypto.ts) and in any current browser.
// scripts/build-openblot-pages.mjs copies it into both pages; never edit the inlined copies.
//   SHA-256 / SHA-512: crypto.subtle.digest. Ed25519: crypto.subtle {name: 'Ed25519'} when the browser has it, else the built-in RFC 8032 5.1.7 verifier below (BigInt; correct, not fast).
//   JCS: RFC 8785 (keys sorted by UTF-16 code units, ECMAScript number form, JSON.stringify string escapes, no whitespace).
//   Zip: central directory (zip64 too), stored + deflated entries (DecompressionStream 'deflate-raw'), the verifier page's reader.
;(function (root) {
  'use strict'

  var WORDS = {
    ok: 'Signed, unchanged since signing',
    changed: function (n) { return 'Changed after signing: ' + n + ' file(s)' },
    badSignature: 'Signature does not match',
    unsigned: 'Not signed',
    unknown: 'Signature format not recognised',
    compareLabel: 'Compare with a fingerprint you trust',
    sameKey: 'Same key',
    differentKey: 'Different key',
    fileStatus: { unchanged: 'Unchanged', changed: 'Changed', missing: 'Missing', 'not-listed': 'Not listed' }
  }
  var SIGNATURE_FORMAT = 'openblot-signature'
  var PNG_SIGNATURE_KEYWORD = 'OpenBlot-Signature'
  var SVG_SIGNATURE_ID = 'openblot-signature'

  // ---------------------------------------------------------------- bytes
  function toBytes(x) {
    if (x instanceof Uint8Array) return x
    if (x instanceof ArrayBuffer) return new Uint8Array(x)
    if (ArrayBuffer.isView(x)) return new Uint8Array(x.buffer, x.byteOffset, x.byteLength)
    if (typeof x === 'string') return new TextEncoder().encode(x)
    throw new Error('bytes expected')
  }
  function hex(buf) {
    var b = toBytes(buf)
    var s = ''
    for (var i = 0; i < b.length; i++) s += (b[i] < 16 ? '0' : '') + b[i].toString(16)
    return s
  }
  function fromHex(h) {
    var s = String(h).replace(/\s+/g, '')
    if (s.length % 2 || /[^0-9a-f]/i.test(s)) throw new Error('hex expected')
    var out = new Uint8Array(s.length / 2)
    for (var i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16)
    return out
  }
  var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  var B64_INDEX = (function () { var t = {}; for (var i = 0; i < 64; i++) t[B64.charAt(i)] = i; t['-'] = 62; t._ = 63; return t })()
  // base64 or base64url, padding optional; null for anything else
  function b64decode(text) {
    var s = String(text).replace(/[\s=]+/g, '')
    if (/[^A-Za-z0-9+/_-]/.test(s) || s.length % 4 === 1) return null
    var out = new Uint8Array(Math.floor((s.length * 3) / 4))
    var o = 0
    for (var i = 0; i < s.length; i += 4) {
      var a = B64_INDEX[s.charAt(i)], b = B64_INDEX[s.charAt(i + 1)]
      var c = i + 2 < s.length ? B64_INDEX[s.charAt(i + 2)] : 0
      var d = i + 3 < s.length ? B64_INDEX[s.charAt(i + 3)] : 0
      var n = (a << 18) | (b << 12) | (c << 6) | d
      out[o++] = (n >> 16) & 255
      if (i + 2 < s.length) out[o++] = (n >> 8) & 255
      if (i + 3 < s.length) out[o++] = n & 255
    }
    return out.subarray(0, o)
  }
  function b64url(bytes) {
    var b = toBytes(bytes)
    var s = ''
    for (var i = 0; i < b.length; i += 3) {
      var n = (b[i] << 16) | ((b[i + 1] || 0) << 8) | (b[i + 2] || 0)
      s += B64.charAt((n >> 18) & 63) + B64.charAt((n >> 12) & 63)
      if (i + 1 < b.length) s += B64.charAt((n >> 6) & 63)
      if (i + 2 < b.length) s += B64.charAt(n & 63)
    }
    return s.replace(/\+/g, '-').replace(/\//g, '_')
  }
  function concat(parts) {
    var len = 0
    parts.forEach(function (p) { len += p.length })
    var out = new Uint8Array(len)
    var o = 0
    parts.forEach(function (p) { out.set(p, o); o += p.length })
    return out
  }
  function hasSubtle() { return typeof crypto !== 'undefined' && !!crypto.subtle }
  async function sha256(bytes) { return hex(await crypto.subtle.digest('SHA-256', toBytes(bytes))) }
  async function sha512Bytes(bytes) { return new Uint8Array(await crypto.subtle.digest('SHA-512', toBytes(bytes))) }

  // ---------------------------------------------------------------- JCS (RFC 8785)
  function jcs(value) {
    if (value === null) return 'null'
    if (value === true) return 'true'
    if (value === false) return 'false'
    if (typeof value === 'number') {
      if (!isFinite(value)) throw new Error('JCS: a number must be finite')
      return Object.is(value, -0) ? '0' : String(value)
    }
    if (typeof value === 'string') return JSON.stringify(value)
    if (Array.isArray(value)) return '[' + value.map(function (v) { return jcs(v === undefined ? null : v) }).join(',') + ']'
    if (typeof value === 'object') {
      var keys = Object.keys(value).filter(function (k) { return value[k] !== undefined }).sort() // default sort = UTF-16 code units
      return '{' + keys.map(function (k) { return JSON.stringify(k) + ':' + jcs(value[k]) }).join(',') + '}'
    }
    throw new Error('JCS: cannot write a ' + typeof value)
  }

  // ---------------------------------------------------------------- Ed25519 verify (RFC 8032 5.1.7), the built-in path
  var ED = null
  function ed() {
    if (ED) return ED
    var P = BigInt(2) ** BigInt(255) - BigInt(19)
    var L = BigInt(2) ** BigInt(252) + BigInt('27742317777372353535851937790883648493')
    var mod = function (a) { var r = a % P; return r < BigInt(0) ? r + P : r }
    var pow = function (b, e) { var r = BigInt(1); b = mod(b); while (e > BigInt(0)) { if (e & BigInt(1)) r = (r * b) % P; b = (b * b) % P; e >>= BigInt(1) } return r }
    var inv = function (a) { return pow(a, P - BigInt(2)) }
    var D = mod(BigInt(-121665) * inv(BigInt(121666)))
    var D2 = mod(D * BigInt(2))
    var SQRT_M1 = pow(BigInt(2), (P - BigInt(1)) / BigInt(4))
    var BX = BigInt('15112221349535400772501151409588531511454012693041857206046113283949847762202')
    var BY = BigInt('46316835694926478169428394003475163141307993866256225615783033603165251855960')
    var base = [BX, BY, BigInt(1), mod(BX * BY)]
    function add(p, q) {
      var a = mod((p[1] - p[0]) * (q[1] - q[0]))
      var b = mod((p[1] + p[0]) * (q[1] + q[0]))
      var c = mod(p[3] * D2 * q[3])
      var d = mod(p[2] * BigInt(2) * q[2])
      var e = b - a, f = d - c, g = d + c, h = b + a
      return [mod(e * f), mod(g * h), mod(f * g), mod(e * h)]
    }
    function mul(s, p) {
      var q = [BigInt(0), BigInt(1), BigInt(1), BigInt(0)]
      while (s > BigInt(0)) { if (s & BigInt(1)) q = add(q, p); p = add(p, p); s >>= BigInt(1) }
      return q
    }
    function le(bytes) { var n = BigInt(0); for (var i = bytes.length - 1; i >= 0; i--) n = (n << BigInt(8)) + BigInt(bytes[i]); return n }
    // RFC 8032 5.1.3: decoding a point; null when it is not one
    function decode(bytes) {
      if (bytes.length !== 32) return null
      var b = new Uint8Array(bytes)
      var sign = b[31] >> 7
      b[31] &= 127
      var y = le(b)
      if (y >= P) return null
      var u = mod(y * y - BigInt(1))
      var v = mod(D * y * y + BigInt(1))
      var v3 = mod(v * v * v)
      var x = mod(u * v3 * pow(u * v3 * v3 * v, (P - BigInt(5)) / BigInt(8)))
      var vx2 = mod(v * x * x)
      if (vx2 !== u) { if (vx2 === mod(-u)) x = mod(x * SQRT_M1); else return null }
      if (x === BigInt(0) && sign === 1) return null
      if (Number(x & BigInt(1)) !== sign) x = P - x
      return [x, y, BigInt(1), mod(x * y)]
    }
    ED = { P: P, L: L, mod: mod, inv: inv, add: add, mul: mul, le: le, decode: decode, base: base }
    return ED
  }
  async function ed25519VerifyBuiltIn(publicKey, signature, message) {
    var e = ed()
    var pub = toBytes(publicKey), sig = toBytes(signature), msg = toBytes(message)
    if (pub.length !== 32 || sig.length !== 64) return false
    var A = e.decode(pub)
    var R = e.decode(sig.subarray(0, 32))
    if (!A || !R) return false
    var S = e.le(sig.subarray(32, 64))
    if (S >= e.L) return false
    var k = e.le(await sha512Bytes(concat([sig.subarray(0, 32), pub, msg]))) % e.L
    var left = e.mul(S, e.base)
    var right = e.add(R, e.mul(k, A))
    // projective equality: X1 Z2 = X2 Z1 and Y1 Z2 = Y2 Z1
    return e.mod(left[0] * right[2] - right[0] * left[2]) === BigInt(0) && e.mod(left[1] * right[2] - right[1] * left[2]) === BigInt(0)
  }
  var lastPath = { value: null }
  // opts.builtIn: true = always the built-in verifier (the tests run both paths)
  async function ed25519Verify(publicKey, signature, message, opts) {
    var pub = toBytes(publicKey), sig = toBytes(signature), msg = toBytes(message)
    if (!(opts && opts.builtIn) && hasSubtle()) {
      var key
      try { key = await crypto.subtle.importKey('raw', pub, { name: 'Ed25519' }, false, ['verify']) } catch { key = null }
      if (key) {
        try {
          var ok = await crypto.subtle.verify({ name: 'Ed25519' }, key, sig, msg)
          lastPath.value = 'webcrypto'
          return ok
        } catch { /* fall through to the built-in verifier */ }
      }
    }
    lastPath.value = 'built-in'
    return ed25519VerifyBuiltIn(pub, sig, msg)
  }

  // ---------------------------------------------------------------- key fingerprint (OB-S2)
  async function fingerprint(publicKey) {
    var h = (await sha256(toBytes(publicKey))).slice(0, 32)
    return 'SHA256:' + h.match(/.{4}/g).join(' ')
  }
  function normaliseFingerprint(text) { return String(text || '').replace(/^\s*sha256:/i, '').replace(/[^0-9a-f]/gi, '').toLowerCase() }
  // the `Compare with a fingerprint you trust` field: null while empty
  function compareFingerprint(trusted, actual) {
    var t = normaliseFingerprint(trusted)
    if (!t) return null
    return t === normaliseFingerprint(actual) ? WORDS.sameKey : WORDS.differentKey
  }

  // ---------------------------------------------------------------- zip
  function u16(b, o) { return b[o] | (b[o + 1] << 8) }
  function u32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0 }
  function u64(b, o) { return u32(b, o) + u32(b, o + 4) * 4294967296 }
  function ZipError(message) { this.message = message }
  async function slice(blob, a, b) { return new Uint8Array(await blob.slice(a, b).arrayBuffer()) }
  async function readZip(file) {
    var size = file.size
    if (size < 22) throw new ZipError('not-zip')
    var tailStart = Math.max(0, size - 65557)
    var tail = await slice(file, tailStart, size)
    var eocd = -1
    for (var i = tail.length - 22; i >= 0; i--) if (u32(tail, i) === 0x06054b50) { eocd = i; break }
    if (eocd < 0) throw new ZipError('not-zip')
    var count = u16(tail, eocd + 10)
    var cdSize = u32(tail, eocd + 12)
    var cdOffset = u32(tail, eocd + 16)
    if (cdOffset === 0xffffffff || count === 0xffff || cdSize === 0xffffffff) {
      var loc = eocd - 20
      if (loc < 0 || u32(tail, loc) !== 0x07064b50) throw new ZipError('not-zip')
      var z64At = u64(tail, loc + 8)
      var z = await slice(file, z64At, z64At + 56)
      if (u32(z, 0) !== 0x06064b50) throw new ZipError('not-zip')
      count = u64(z, 32)
      cdSize = u64(z, 40)
      cdOffset = u64(z, 48)
    }
    if (cdOffset + cdSize > size) throw new ZipError('not-zip')
    var cd = await slice(file, cdOffset, cdOffset + cdSize)
    var entries = []
    var p = 0
    var decoder = new TextDecoder()
    for (var n = 0; n < count; n++) {
      if (p + 46 > cd.length || u32(cd, p) !== 0x02014b50) throw new ZipError('not-zip')
      var method = u16(cd, p + 10)
      var compSize = u32(cd, p + 20)
      var uncompSize = u32(cd, p + 24)
      var nameLen = u16(cd, p + 28)
      var extraLen = u16(cd, p + 30)
      var commentLen = u16(cd, p + 32)
      var local = u32(cd, p + 42)
      var name = decoder.decode(cd.subarray(p + 46, p + 46 + nameLen))
      var x = p + 46 + nameLen
      var xEnd = x + extraLen
      while (x + 4 <= xEnd) {
        var id = u16(cd, x)
        var len = u16(cd, x + 2)
        if (id === 1) {
          var q = x + 4
          if (uncompSize === 0xffffffff) { uncompSize = u64(cd, q); q += 8 }
          if (compSize === 0xffffffff) { compSize = u64(cd, q); q += 8 }
          if (local === 0xffffffff) local = u64(cd, q)
        }
        x += 4 + len
      }
      entries.push({ name: name, method: method, compSize: compSize, size: uncompSize, local: local })
      p += 46 + nameLen + extraLen + commentLen
    }
    return entries
  }
  async function zipEntryBytes(file, e) {
    var lh = await slice(file, e.local, e.local + 30)
    if (lh.length < 30 || u32(lh, 0) !== 0x04034b50) throw new ZipError('entry')
    var start = e.local + 30 + u16(lh, 26) + u16(lh, 28)
    var blob = file.slice(start, start + e.compSize)
    if (e.method === 0) return new Uint8Array(await blob.arrayBuffer())
    if (e.method === 8) return new Uint8Array(await new Response(blob.stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer())
    throw new ZipError('method')
  }
  function canReadZip() { return typeof DecompressionStream !== 'undefined' && hasSubtle() }

  // ---------------------------------------------------------------- a package: { paths, has(path), size(path), read(path) -> Uint8Array, hash(path) -> hex }, from a zip or from memory
  function normPath(p) {
    var out = []
    String(p).replace(/\\/g, '/').split('/').forEach(function (part) {
      if (part === '' || part === '.') return
      if (part === '..') { if (out.length && out[out.length - 1] !== '..') out.pop(); else out.push('..') } else out.push(part)
    })
    return out.join('/')
  }
  // Prompt 300: the package's own viewer.html embeds openblot.json and signature.json, which list viewer.html, so it is listed (and signed) in its EMPTY form: the
  // bytes with the content of its `<script type="application/json" id="openblot-data">` element replaced by `null` (exactly the empty viewer). Every check of a
  // package file named `viewer.html` (size and SHA-256) is over that form; every other file is checked as it is.
  var VIEWER_PATH = 'viewer.html'
  var DATA_OPEN = '<script type="application/json" id="openblot-data">'
  function viewerListedForm(bytes) {
    var b = toBytes(bytes)
    var open = new TextEncoder().encode(DATA_OPEN)
    var close = new TextEncoder().encode('<' + '/script>') // split so the page's own script element is not closed here
    var find = function (needle, from) {
      outer: for (var i = from; i <= b.length - needle.length; i++) {
        for (var j = 0; j < needle.length; j++) if (b[i + j] !== needle[j]) continue outer
        return i
      }
      return -1
    }
    var a = find(open, 0)
    if (a < 0) return b
    var start = a + open.length
    var end = find(close, start)
    if (end < 0) return b
    return concat([b.subarray(0, start), new TextEncoder().encode('null'), b.subarray(end)])
  }
  function makePackage(entries, readFn, embedded) {
    var byPath = {}
    var shaCache = {}
    var factsCache = {}
    entries.forEach(function (e) { byPath[e.path] = e })
    var pkg = {
      embedded: !!embedded,
      paths: entries.map(function (e) { return e.path }),
      has: function (p) { return Object.prototype.hasOwnProperty.call(byPath, p) },
      size: function (p) { return byPath[p] ? byPath[p].size : null },
      read: async function (p) { if (!byPath[p]) return null; return readFn(byPath[p]) },
      hash: async function (p) {
        if (!byPath[p]) return null
        if (!shaCache[p]) shaCache[p] = sha256(await readFn(byPath[p]))
        return shaCache[p]
      },
      // { size, sha256 } as openblot.json and the signature list the file (viewer.html: its empty form)
      facts: async function (p) {
        if (!byPath[p]) return null
        if (p !== VIEWER_PATH) return { size: byPath[p].size, sha256: await pkg.hash(p) }
        if (!factsCache[p]) {
          var listed = viewerListedForm(await readFn(byPath[p]))
          factsCache[p] = { size: listed.length, sha256: await sha256(listed) }
        }
        return factsCache[p]
      }
    }
    return pkg
  }
  async function openZipPackage(file) {
    var entries = (await readZip(file)).filter(function (e) { return !/\/$/.test(e.name) })
    return makePackage(entries.map(function (e) { return { path: normPath(e.name), size: e.size, entry: e } }), function (x) { return zipEntryBytes(file, x.entry) }, false)
  }
  // files: { path: Uint8Array }
  function memoryPackage(files, embedded) {
    var list = Object.keys(files).map(function (p) { return { path: normPath(p), size: files[p].length, bytes: files[p] } })
    return makePackage(list, async function (x) { return x.bytes }, embedded)
  }
  async function readJson(pkg, p) {
    var b = await pkg.read(p)
    if (!b) return null
    try { return JSON.parse(new TextDecoder().decode(b)) } catch { return undefined }
  }

  // ---------------------------------------------------------------- files against openblot.json (OB-3 `files`): Unchanged / Changed / Missing / Not listed
  function isUnlistedByRule(p) { return p === 'openblot.json' || p.indexOf('signature/') === 0 }
  async function checkPackageFiles(openblot, pkg) {
    var rows = []
    var listed = {}
    var files = Array.isArray(openblot && openblot.files) ? openblot.files : []
    for (var i = 0; i < files.length; i++) {
      var f = files[i]
      var p = normPath(f.path)
      listed[p] = true
      if (!pkg.has(p)) {
        rows.push({ path: p, status: pkg.embedded ? 'not-here' : 'missing', text: pkg.embedded ? 'Not in this page' : WORDS.fileStatus.missing, detail: pkg.embedded ? 'Drop the .openblot.zip here to check it.' : 'Listed in openblot.json but not in the package.' })
        continue
      }
      var facts = await pkg.facts(p)
      var sha = facts.sha256
      var size = facts.size
      if (sha === f.sha256 && size === f.sizeBytes) rows.push({ path: p, status: 'unchanged', text: WORDS.fileStatus.unchanged, detail: '' })
      else {
        var d = []
        if (size !== f.sizeBytes) d.push('Size ' + size + ' bytes (listed ' + f.sizeBytes + ').')
        if (sha !== f.sha256) d.push('SHA-256 ' + sha.slice(0, 12) + '… (listed ' + String(f.sha256).slice(0, 12) + '…).')
        rows.push({ path: p, status: 'changed', text: WORDS.fileStatus.changed, detail: d.join(' ') })
      }
    }
    pkg.paths.forEach(function (p) {
      if (listed[p] || isUnlistedByRule(p)) return
      rows.push({ path: p, status: 'not-listed', text: WORDS.fileStatus['not-listed'], detail: 'In the package but not listed in openblot.json.' })
    })
    return rows
  }

  // ---------------------------------------------------------------- signatures (OB-S4..OB-S6)
  function signerLine(signer, fp, signedAt) {
    var name = (signer && signer.name) || 'an unnamed signer'
    var orcid = signer && signer.orcid ? ' (ORCID ' + signer.orcid + ', stated, not checked)' : ''
    return 'Signed by ' + name + orcid + ' with key ' + fp + ' on ' + (signedAt || '?') + ' (the signer\'s clock)'
  }
  function result(state, headline, extra) {
    var r = { state: state, headline: headline, signerLine: null, fingerprint: null, changed: [], notHere: [], path: null }
    if (extra) Object.keys(extra).forEach(function (k) { r[k] = extra[k] })
    return r
  }
  // envelope: the parsed signature JSON. Checks the format and the Ed25519 signature over JCS(statement); returns { ok, result } where result is set when the check ends here.
  async function checkEnvelope(envelope, opts) {
    if (envelope === undefined || !envelope || typeof envelope !== 'object' || envelope.format !== SIGNATURE_FORMAT || String(envelope.version) !== '1' ||
      envelope.algorithm !== 'Ed25519' || !envelope.statement || typeof envelope.statement !== 'object' || typeof envelope.signature !== 'string') {
      return { result: result('unknown', WORDS.unknown) }
    }
    var st = envelope.statement
    var pub = st.signer && typeof st.signer.publicKey === 'string' ? b64decode(st.signer.publicKey) : null
    var sig = b64decode(envelope.signature)
    if (!pub || pub.length !== 32 || !sig || sig.length !== 64) return { result: result('unknown', WORDS.unknown) }
    var fp = await fingerprint(pub)
    var extra = { signerLine: signerLine(st.signer, fp, st.signedAt), fingerprint: fp, signer: st.signer, signedAt: st.signedAt || null }
    var message
    try { message = new TextEncoder().encode(jcs(st)) } catch { return { result: result('bad', WORDS.badSignature, extra) } }
    var ok = await ed25519Verify(pub, sig, message, opts)
    extra.ed25519Path = lastPath.value
    if (!ok) return { result: result('bad', WORDS.badSignature, extra) }
    return { ok: true, statement: st, extra: extra }
  }
  function finish(changed, extra, notHere) {
    var r = changed.length ? result('changed', WORDS.changed(changed.length), extra) : result('ok', WORDS.ok, extra)
    r.changed = changed
    r.notHere = notHere || []
    return r
  }
  // A package (zip or the viewer's embedded copy). Every statement file is compared (size and SHA-256); files in the package the statement does not name count as changed too.
  async function checkPackageSignature(pkg, opts) {
    if (!pkg.has('signature/signature.json')) return result('unsigned', WORDS.unsigned)
    var envelope = await readJson(pkg, 'signature/signature.json')
    var env = await checkEnvelope(envelope, opts)
    if (env.result) return env.result
    var st = env.statement
    if (!st.subject || st.subject.kind !== 'openblot-package' || !Array.isArray(st.files)) return result('unknown', WORDS.unknown, env.extra)
    var changed = []
    var notHere = []
    var named = {}
    for (var i = 0; i < st.files.length; i++) {
      var f = st.files[i]
      var p = normPath(f.path)
      named[p] = true
      if (!pkg.has(p)) { if (pkg.embedded) notHere.push(p); else changed.push(p); continue }
      var ff = await pkg.facts(p)
      if (ff.size !== f.sizeBytes || ff.sha256 !== f.sha256) changed.push(p)
    }
    // the subject names openblot.json's hash on its own as well
    if (pkg.has('openblot.json') && changed.indexOf('openblot.json') < 0 && st.subject.openblotJsonSha256 !== (await pkg.hash('openblot.json'))) changed.push('openblot.json')
    if (!pkg.embedded) pkg.paths.forEach(function (p) { if (!named[p] && p.indexOf('signature/') !== 0 && changed.indexOf(p) < 0) changed.push(p) })
    return finish(changed, env.extra, notHere)
  }

  // PNG: the iTXt chunk `OpenBlot-Signature` (uncompressed), the statement's sha256 is of the file with that chunk removed
  function pngChunks(b) {
    var sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
    for (var i = 0; i < 8; i++) if (b[i] !== sig[i]) return null
    var out = []
    var o = 8
    while (o + 12 <= b.length) {
      var len = ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0
      var type = String.fromCharCode(b[o + 4], b[o + 5], b[o + 6], b[o + 7])
      if (o + 12 + len > b.length) return null
      out.push({ at: o, len: len, type: type, end: o + 12 + len })
      o += 12 + len
      if (type === 'IEND') break
    }
    return out
  }
  function iTxtText(b, c, keyword) {
    var start = c.at + 8
    var end = start + c.len
    var kwEnd = b.indexOf(0, start)
    if (kwEnd < 0 || kwEnd >= end) return null
    if (String.fromCharCode.apply(null, b.subarray(start, kwEnd)) !== keyword) return null
    if (b[kwEnd + 1] !== 0) return null
    var langEnd = b.indexOf(0, kwEnd + 3)
    var transEnd = langEnd >= 0 && langEnd < end ? b.indexOf(0, langEnd + 1) : -1
    if (transEnd < 0 || transEnd >= end) return null
    return new TextDecoder().decode(b.subarray(transEnd + 1, end))
  }
  // { text, stripped } or null when the PNG carries no signature chunk
  function pngSignature(bytes) {
    var b = toBytes(bytes)
    var chunks = pngChunks(b)
    if (!chunks) return null
    for (var i = 0; i < chunks.length; i++) {
      if (chunks[i].type !== 'iTXt') continue
      var text = iTxtText(b, chunks[i], PNG_SIGNATURE_KEYWORD)
      if (text === null) continue
      return { text: text, stripped: concat([b.subarray(0, chunks[i].at), b.subarray(chunks[i].end)]) }
    }
    return null
  }
  // SVG: <metadata id="openblot-signature"><![CDATA[...]]></metadata>; the statement's sha256 is of the file with that element removed (the element only, from `<metadata` to `</metadata>`)
  function svgSignature(bytes) {
    var b = toBytes(bytes)
    var svg = new TextDecoder().decode(b)
    var open = '<metadata id="' + SVG_SIGNATURE_ID + '">'
    var start = svg.indexOf(open)
    if (start < 0) return null
    var end = svg.indexOf('</metadata>', start)
    if (end < 0) return null
    var inner = svg.slice(start + open.length, end)
    var text = ''
    var re = /<!\[CDATA\[([\s\S]*?)\]\]>/g
    var m
    while ((m = re.exec(inner)) !== null) text += m[1]
    return { text: text, stripped: new TextEncoder().encode(svg.slice(0, start) + svg.slice(end + '</metadata>'.length)) }
  }
  function parseJsonText(text) { try { return JSON.parse(text) } catch { return undefined } }
  // A signed single file: kind 'png' | 'svg' (embedded) or 'file' (a sidecar, sigText given). Returns the OB-S6 result.
  async function checkSignedFile(fileName, bytes, sigText, opts) {
    var b = toBytes(bytes)
    var embedded = null
    var kind = 'file'
    if (sigText === undefined || sigText === null) {
      if (/\.png$/i.test(fileName)) { embedded = pngSignature(b); kind = 'png' } else if (/\.svg$/i.test(fileName)) { embedded = svgSignature(b); kind = 'svg' }
      if (!embedded) return result('unsigned', WORDS.unsigned)
      sigText = embedded.text
    }
    var env = await checkEnvelope(parseJsonText(sigText), opts)
    if (env.result) return env.result
    var subject = env.statement.subject
    if (!subject || subject.kind !== kind || typeof subject.sha256 !== 'string') return result('unknown', WORDS.unknown, env.extra)
    var sha = await sha256(embedded ? embedded.stripped : b)
    return finish(sha === subject.sha256 ? [] : [fileName], env.extra)
  }

  root.OpenBlotCheck = {
    WORDS: WORDS,
    hex: hex,
    fromHex: fromHex,
    b64decode: b64decode,
    b64url: b64url,
    sha256: sha256,
    jcs: jcs,
    ed25519Verify: ed25519Verify,
    ed25519VerifyBuiltIn: ed25519VerifyBuiltIn,
    lastEd25519Path: function () { return lastPath.value },
    fingerprint: fingerprint,
    compareFingerprint: compareFingerprint,
    readZip: readZip,
    zipEntryBytes: zipEntryBytes,
    canReadZip: canReadZip,
    normPath: normPath,
    openZipPackage: openZipPackage,
    memoryPackage: memoryPackage,
    viewerListedForm: viewerListedForm,
    readJson: readJson,
    checkPackageFiles: checkPackageFiles,
    checkPackageSignature: checkPackageSignature,
    checkSignedFile: checkSignedFile,
    pngSignature: pngSignature,
    svgSignature: svgSignature,
    ZipError: ZipError
  }
})(typeof globalThis !== 'undefined' ? globalThis : this)
