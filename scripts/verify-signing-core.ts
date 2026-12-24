// Wave 296 OB-S1..OB-S6 (Prompt 298) - plain Node: RFC 8785 canonical JSON (the RFC's own examples), the pure SHA-256 / base64url, the key fingerprint, the ORCID
// checksum, the key store (on a temp folder with a test protector standing in for safeStorage: create, backup with the right and a wrong password, delete; no
// protector: no key), signing and checking (folder / package, PNG, SVG, sidecar), tamper detection and the strip round trip (byte for byte).
//   npm run verify -- --lane 298 --only signing-core
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { canonicalize } from '../src/shared/openblot/jcs'
import { fromBase64, sha256Hex, toBase64Url } from '../src/shared/openblot/sha256'
import {
  DIFFERENT_KEY,
  NOT_SIGNED_TEXT,
  SAME_KEY,
  SIGNATURE_MISMATCH_TEXT,
  SIGNATURE_UNRECOGNISED_TEXT,
  SIGNED_UNCHANGED_TEXT,
  changedAfterSigningText,
  compareFingerprint,
  fingerprintOf,
  isValidOrcid,
  normalizeOrcid,
  parseEnvelope,
  signerLine
} from '../src/shared/openblot/signatureTypes'
import { splitSignedPng, splitSignedSvg } from '../src/shared/openblot/signatureEmbed'
import { buildITxtChunk, crc32, embedPassportInPng, embedPassportInSvg, listPngChunks, readPassportFromPng, readPassportFromSvg } from '../src/shared/passport/embedCodecs'
import {
  WRONG_BACKUP_PASSWORD_TEXT,
  activeSigner,
  backupText,
  configureKeyStore,
  createKey,
  deleteKey,
  importBackup,
  isSigningAvailable,
  loadKeyInfo,
  publicKeyFileName,
  publicKeyFileText,
  publicKeyFromRaw,
  rawPublicKeyOf,
  signerFromKeyPair,
  type KeyProtector
} from '../src/main/signing/keyStore'
import { checkPassportFolder, checkSidecar, checkSignatureJson, checkSignedPng, checkSignedSvg, signFiles, signPassportFolder, signPng, signSidecar, signSvg } from '../src/main/signing/sign'

let failures = 0
const log: string[] = []
function check(cond: boolean, label: string, detail = ''): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}

// ---------------------------------------------------------------- 1. JCS (RFC 8785)
function jcsChecks(): void {
  log.push('1. RFC 8785')
  // Appendix B: IEEE 754 hex -> the expected text
  const numbers: [string, string][] = [
    ['0000000000000000', '0'],
    ['8000000000000000', '0'],
    ['0000000000000001', '5e-324'],
    ['8000000000000001', '-5e-324'],
    ['7fefffffffffffff', '1.7976931348623157e+308'],
    ['ffefffffffffffff', '-1.7976931348623157e+308'],
    ['4340000000000000', '9007199254740992'],
    ['c340000000000000', '-9007199254740992'],
    ['4430000000000000', '295147905179352830000'],
    ['44b52d02c7e14af5', '9.999999999999997e+22'],
    ['44b52d02c7e14af6', '1e+23'],
    ['44b52d02c7e14af7', '1.0000000000000001e+23'],
    ['444b1ae4d6e2ef4e', '999999999999999700000'],
    ['444b1ae4d6e2ef4f', '999999999999999900000'],
    ['444b1ae4d6e2ef50', '1e+21'],
    ['3eb0c6f7a0b5ed8c', '9.999999999999997e-7'],
    ['3eb0c6f7a0b5ed8d', '0.000001'],
    ['41b3de4355555553', '333333333.3333332'],
    ['41b3de4355555554', '333333333.33333325'],
    ['41b3de4355555555', '333333333.3333333'],
    ['41b3de4355555556', '333333333.3333334'],
    ['41b3de4355555557', '333333333.33333343'],
    ['becbf647612f3696', '-0.0000033333333333333333'],
    ['43143ff3c1cb0959', '1424953923781206.2']
  ]
  const bad = numbers.filter(([hex, want]) => canonicalize(Buffer.from(hex, 'hex').readDoubleBE(0)) !== want)
  check(bad.length === 0, `the ${numbers.length} number vectors of Appendix B (incl. -0, 1e+21, 0.000001)`, bad.map((b) => b[1]).join(', '))
  let threw = 0
  for (const v of [NaN, Infinity, -Infinity]) {
    try {
      canonicalize(v)
    } catch {
      threw++
    }
  }
  check(threw === 3, 'NaN and Infinity are refused')
  // 3.2.3: the main example
  const input = JSON.parse('{"numbers": [333333333.33333329, 1E30, 4.50, 2e-3, 0.000000000000000000000000001], "string": "\\u20ac$\\u000F\\u000aA\'\\u0042\\u0022\\u005c\\\\\\"\\/", "literals": [null, true, false]}')
  const want = '{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],"string":"€$\\u000f\\nA\'B\\"\\\\\\\\\\"/"}'
  check(canonicalize(input) === want, 'the 3.2.3 example (numbers, literals, string escapes)', canonicalize(input))
  // 3.2.3: key sorting by UTF-16 code units
  const sorting = JSON.parse('{"\\u20ac": "Euro Sign", "\\r": "Carriage Return", "\\ufb33": "Hebrew Letter Dalet With Dagesh", "1": "One", "\\ud83d\\ude00": "Emoji: Grinning Face", "\\u0080": "Control", "\\u00f6": "Latin Small Letter O With Diaeresis"}')
  const wantSort = '{"\\r":"Carriage Return","1":"One","\u0080":"Control","\u00f6":"Latin Small Letter O With Diaeresis","\u20ac":"Euro Sign","\ud83d\ude00":"Emoji: Grinning Face","\ufb33":"Hebrew Letter Dalet With Dagesh"}'
  check(canonicalize(sorting) === wantSort, 'the key-sorting example (non-ASCII, a surrogate pair sorts by its code units)', canonicalize(sorting))
  const controls = canonicalize({ s: '\u0000\u0001\b\t\n\u000b\f\r\u001f "\\/é' })
  check(controls === '{"s":"\\u0000\\u0001\\b\\t\\n\\u000b\\f\\r\\u001f \\"\\\\/é"}', 'control characters: short escapes where JSON has them, else \\u00xx in lower case; / and é as themselves', controls)
  check(canonicalize({ b: [1, { d: 1, c: undefined }], a: 'x' }) === '{"a":"x","b":[1,{"d":1}]}', 'nested objects sorted, no whitespace, undefined left out')
}

// ---------------------------------------------------------------- 2. hashes, fingerprint, ORCID
function pureChecks(): void {
  log.push('2. SHA-256, base64url, fingerprint, ORCID')
  const sizes = [0, 1, 55, 56, 63, 64, 65, 1000, 70001]
  const wrong = sizes.filter((n) => {
    const b = crypto.randomBytes(n)
    return sha256Hex(new Uint8Array(b)) !== crypto.createHash('sha256').update(b).digest('hex')
  })
  check(wrong.length === 0, 'the pure SHA-256 equals node:crypto for 0..70001 bytes', wrong.join(','))
  const b = new Uint8Array(crypto.randomBytes(33))
  check(toBase64Url(b) === Buffer.from(b).toString('base64url') && Buffer.from(fromBase64(toBase64Url(b)) ?? []).equals(Buffer.from(b)), 'base64url both ways')
  const { publicKey } = crypto.generateKeyPairSync('ed25519')
  const raw = rawPublicKeyOf(publicKey)
  const fp = fingerprintOf(raw)
  const want = 'SHA256:' + (crypto.createHash('sha256').update(raw).digest('hex').slice(0, 32).match(/.{4}/g) ?? []).join(' ')
  check(raw.length === 32 && fp === want && /^SHA256:([0-9a-f]{4} ){7}[0-9a-f]{4}$/.test(fp), `fingerprint: SHA256: + 16 bytes hex in groups of 4 (${fp})`)
  check(publicKeyFromRaw(raw).export({ format: 'der', type: 'spki' }).equals(publicKey.export({ format: 'der', type: 'spki' })), 'the raw 32 bytes give back the same SPKI key')
  check(compareFingerprint(fp.replace('SHA256:', '').toUpperCase(), fp) === SAME_KEY && compareFingerprint(fp.slice(0, -1) + (fp.endsWith('0') ? '1' : '0'), fp) === DIFFERENT_KEY && compareFingerprint('', fp) === DIFFERENT_KEY, 'Compare: Same key ignoring case, spaces and the prefix; Different key otherwise')
  check(isValidOrcid('0000-0002-1825-0097') && isValidOrcid('0000-0001-5109-3700') && isValidOrcid('0000-0002-1694-233X') && isValidOrcid('https://orcid.org/0000-0002-1825-0097'), 'ORCID: valid iDs (incl. check digit X and the URL form)')
  check(!isValidOrcid('0000-0002-1825-0098') && !isValidOrcid('0000-0002-1825-009') && !isValidOrcid('abcd-0002-1825-0097') && !isValidOrcid(''), 'ORCID: a wrong check digit, a short iD, letters and empty are refused')
  check(normalizeOrcid('0000000218250097') === '0000-0002-1825-0097' && normalizeOrcid('0000-0002-1694-233x') === '0000-0002-1694-233X', 'ORCID: written back in the hyphenated form')
}

// ---------------------------------------------------------------- 3. the key store
const testProtector = (available = true): KeyProtector => ({
  isEncryptionAvailable: () => available,
  encryptString: (t) => Buffer.concat([Buffer.from('TEST'), Buffer.from(t, 'utf8').map((x) => x ^ 0x5a)]),
  decryptString: (d) => Buffer.from(d.subarray(4).map((x) => x ^ 0x5a)).toString('utf8')
})

function keyStoreChecks(root: string): void {
  log.push('3. key store')
  const dir = path.join(root, 'signing')
  configureKeyStore(dir, testProtector(false))
  let refused = false
  try {
    createKey('Ann Example', null)
  } catch {
    refused = true
  }
  check(!isSigningAvailable() && refused && activeSigner() === null && !fs.existsSync(path.join(dir, 'key.json')), 'no safeStorage: not available, no key is made, no signer')
  configureKeyStore(dir, testProtector(true))
  let badOrcid = false
  try {
    createKey('Ann Example', '0000-0002-1825-0098')
  } catch (e) {
    badOrcid = /Not a valid ORCID iD/.test(String(e))
  }
  check(badOrcid, 'a wrong ORCID iD is refused')
  const info = createKey('Ann Example', '0000-0002-1825-0097', new Date('2026-12-24T10:00:00Z'))
  const file = JSON.parse(fs.readFileSync(path.join(dir, 'key.json'), 'utf8')) as Record<string, unknown>
  check(Object.keys(file).sort().join() === 'createdAt,encryptedPrivateKey,name,orcid,publicKey,version' && file.version === 1 && file.name === 'Ann Example' && file.orcid === '0000-0002-1825-0097', `key.json fields (${Object.keys(file).join(', ')})`)
  const plain = fs.readFileSync(path.join(dir, 'key.json'), 'utf8')
  check(!/PRIVATE KEY|MC4CAQAw/.test(plain) && String(file.encryptedPrivateKey).startsWith(Buffer.from('TEST').toString('base64').slice(0, 4)), 'the private key is only there as the protector\'s output (no plain PKCS#8)')
  check(loadKeyInfo()?.fingerprint === info.fingerprint && info.fingerprint === fingerprintOf(fromBase64(info.publicKey) ?? new Uint8Array()), 'load gives the same key and fingerprint')
  let second = false
  try {
    createKey('Other', null)
  } catch {
    second = true
  }
  check(second, 'one key at a time: a second Create is refused')
  const pub = publicKeyFileText(info)
  check(publicKeyFileName('Ann Example') === 'Ann Example - BlotStudio public key.txt' && pub.includes('Ann Example') && pub.includes('0000-0002-1825-0097') && pub.includes(info.fingerprint) && pub.includes(info.publicKey) && /How to use it/.test(pub), 'public key file: name, ORCID, fingerprint, base64url key, how to use it')
  let shortPw = false
  try {
    backupText('short')
  } catch {
    shortPw = true
  }
  check(shortPw, 'a backup password under 10 characters is refused')
  const t0 = Date.now()
  const backup = backupText('correct horse battery')
  const bj = JSON.parse(backup) as { kdf: { name: string; N: number; r: number; p: number }; cipher: string; publicKey: string; salt?: string }
  check(bj.kdf.name === 'scrypt' && bj.kdf.N === 32768 && bj.kdf.r === 8 && bj.kdf.p === 1 && bj.cipher === 'AES-256-GCM' && bj.publicKey === info.publicKey, `backup: scrypt N 2^15 r 8 p 1 + AES-256-GCM, the public key in clear (${Date.now() - t0} ms)`)
  deleteKey()
  check(loadKeyInfo() === null && activeSigner() === null, 'Delete: no key any more')
  let wrong = ''
  try {
    importBackup(backup, 'not the password')
  } catch (e) {
    wrong = e instanceof Error ? e.message : String(e)
  }
  check(wrong === WRONG_BACKUP_PASSWORD_TEXT && loadKeyInfo() === null, `a wrong password: "${wrong}", nothing imported`)
  const back = importBackup(backup, 'correct horse battery')
  check(back.fingerprint === info.fingerprint && back.name === 'Ann Example' && back.orcid === '0000-0002-1825-0097', 'the right password brings the same key back')
  const signer = activeSigner()
  const sig = signer ? signer.sign(new Uint8Array([1, 2, 3])) : new Uint8Array()
  check(!!signer && crypto.verify(null, Buffer.from([1, 2, 3]), publicKeyFromRaw(fromBase64(info.publicKey) ?? new Uint8Array()), Buffer.from(sig)), 'the imported key signs, and the signature checks with the public key')
}

// ---------------------------------------------------------------- 4. signatures
function pngOf(w: number, h: number): Uint8Array {
  const chunk = (type: string, data: Buffer): Buffer => {
    const out = Buffer.alloc(12 + data.length)
    out.writeUInt32BE(data.length, 0)
    out.write(type, 4, 'ascii')
    data.copy(out, 8)
    out.writeUInt32BE(crc32(new Uint8Array(out.subarray(4, 8 + data.length))), 8 + data.length)
    return out
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 0
  const raw = Buffer.alloc((w + 1) * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw[y * (w + 1) + 1 + x] = (x * 13 + y * 7) % 256
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]))
}

async function signatureChecks(root: string): Promise<void> {
  log.push('4. signing and checking')
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519')
  const signer = signerFromKeyPair(privateKey, publicKey, 'Ann Example', '0000-0002-1825-0097')
  const now = new Date('2026-12-24T12:00:00.000Z')

  // a package: every file except signature/*
  const files = [
    { path: 'openblot.json', bytes: new TextEncoder().encode('{"format":"openblot"}') },
    { path: 'figure/figure.png', bytes: pngOf(8, 4) },
    { path: 'README.txt', bytes: new TextEncoder().encode('hello') },
    { path: 'signature/signature.json', bytes: new Uint8Array([1]) }
  ]
  const sigText = signFiles({ packageId: 'pkg-1', subject: { kind: 'openblot-package', openblotJsonSha256: '' } }, files, signer, now)
  const env = parseEnvelope(sigText)
  check(
    !!env && env.format === 'openblot-signature' && env.version === '1' && env.algorithm === 'Ed25519' && env.canonicalization === 'JCS (RFC 8785)' && env.statement.packageId === 'pkg-1' && env.statement.signedAt === '2026-12-24T12:00:00.000Z',
    'OB-S4 envelope: format, version, algorithm, canonicalization, packageId, signedAt'
  )
  const st = env?.statement
  check(!!st && st.subject.kind === 'openblot-package' && 'openblotJsonSha256' in st.subject && st.subject.openblotJsonSha256 === sha256Hex(files[0].bytes) && st.files?.length === 3 && !st.files.some((f) => f.path.startsWith('signature/')), 'subject openblotJsonSha256 filled; files list every file but signature/*')
  check(!!st && Object.keys(st.signer).sort().join() === 'fingerprint,name,orcid,publicKey' && st.signer.publicKey.length === 43, 'signer: name, orcid, publicKey (base64url, 32 bytes), fingerprint')
  const map = new Map(files.map((f) => [f.path, f.bytes]))
  const read = async (p: string): Promise<Uint8Array | null> => map.get(p) ?? null
  const ok = await checkSignatureJson(sigText, read)
  check(ok.status === 'valid' && ok.text === SIGNED_UNCHANGED_TEXT, `unchanged package: ${ok.text}`)
  check(ok.signerLine === signerLine(signer.identity, '2026-12-24T12:00:00.000Z') && ok.signerLine === `Signed by Ann Example (ORCID 0000-0002-1825-0097, stated, not checked) with key ${signer.identity.fingerprint} on 2026-12-24T12:00:00.000Z (the signer's clock)`, `the signer line (${ok.signerLine})`)
  const tampered = new Map(map)
  const png = new Uint8Array(map.get('figure/figure.png') ?? [])
  png[png.length - 20] ^= 1
  tampered.set('figure/figure.png', png)
  const changed = await checkSignatureJson(sigText, async (p) => tampered.get(p) ?? null)
  check(changed.status === 'changed' && changed.text === changedAfterSigningText(1) && changed.text === 'Changed after signing: 1 file(s)' && changed.changedFiles.join() === 'figure/figure.png', `one byte of one file: ${changed.text} (${changed.changedFiles.join(', ')})`)
  const missing = await checkSignatureJson(sigText, async (p) => (p === 'README.txt' ? null : (map.get(p) ?? null)), async () => [...map.keys(), 'extra.txt'])
  check(missing.status === 'changed' && missing.changedFiles.sort().join() === 'README.txt,extra.txt', `a missing and an added file count (${missing.changedFiles.join(', ')})`)
  const altered = JSON.parse(sigText) as { statement: { signer: { name: string } } }
  altered.statement.signer.name = 'Someone Else'
  const mism = await checkSignatureJson(JSON.stringify(altered), read)
  check(mism.status === 'mismatch' && mism.text === SIGNATURE_MISMATCH_TEXT, `the statement changed: ${mism.text}`)
  const badSig = JSON.parse(sigText) as { signature: string }
  badSig.signature = toBase64Url(new Uint8Array(64))
  check((await checkSignatureJson(JSON.stringify(badSig), read)).status === 'mismatch', 'a replaced signature: Signature does not match')
  const otherKey = crypto.generateKeyPairSync('ed25519')
  const swapped = JSON.parse(sigText) as { statement: { signer: { publicKey: string; fingerprint: string } } }
  const otherRaw = rawPublicKeyOf(otherKey.publicKey)
  swapped.statement.signer.publicKey = toBase64Url(otherRaw)
  swapped.statement.signer.fingerprint = fingerprintOf(otherRaw)
  check((await checkSignatureJson(JSON.stringify(swapped), read)).status === 'mismatch', 'another public key put in: Signature does not match')
  check((await checkSignatureJson('{"format":"something-else"}', read)).text === SIGNATURE_UNRECOGNISED_TEXT && (await checkSignatureJson(null, read)).text === NOT_SIGNED_TEXT, 'another format: Signature format not recognised; none: Not signed')

  // PNG: sign after the passport, strip gives the exact bytes back
  const base = embedPassportInPng(pngOf(16, 8), '{"passportId":"p-1"}')
  const signedPng = signPng(base, 'p-1', signer, now)
  const types = listPngChunks(signedPng).map((c) => c.type)
  check(types.slice(-3).join() === 'iTXt,iTXt,IEND' && readPassportFromPng(signedPng) === '{"passportId":"p-1"}', `PNG: the signature chunk right before IEND, after the passport (${types.join(' ')})`)
  const split = splitSignedPng(signedPng)
  check(Buffer.from(split.unsigned).equals(Buffer.from(base)), 'PNG: removing the chunk gives back the unsigned bytes, byte for byte')
  const pngEnv = parseEnvelope(split.text ?? '')
  check(pngEnv?.statement.subject.kind === 'png' && 'passportId' in (pngEnv?.statement.subject ?? {}) && (pngEnv?.statement.subject as { passportId: string }).passportId === 'p-1' && (pngEnv?.statement.subject as { sha256: string }).sha256 === sha256Hex(base), 'PNG subject: kind png, sha256 of the unsigned file, passportId')
  check(checkSignedPng(signedPng).status === 'valid', 'PNG: Signed, unchanged since signing')
  const flipped = new Uint8Array(signedPng)
  const idat = listPngChunks(flipped).find((c) => c.type === 'IDAT')
  if (idat) flipped[idat.offset + 10] ^= 1
  const pc = checkSignedPng(flipped, 'figure.png')
  check(pc.status === 'changed' && pc.text === 'Changed after signing: 1 file(s)' && pc.changedFiles.join() === 'figure.png', `PNG: one pixel byte changed: ${pc.text}`)
  check(checkSignedPng(base).status === 'not-signed' && checkSignedPng(signPng(signedPng, 'p-1', signer, now)).status === 'valid' && listPngChunks(signPng(signedPng, 'p-1', signer, now)).filter((c) => c.type === 'iTXt').length === 2, 'PNG: unsigned says Not signed; signing again replaces the chunk (never two)')
  const pngAltered = splitSignedPng(signedPng)
  const ae = JSON.parse(pngAltered.text ?? '{}') as { statement: { subject: { passportId: string } } }
  ae.statement.subject.passportId = 'p-2'
  const iend = listPngChunks(pngAltered.unsigned).find((c) => c.type === 'IEND')
  const forged = Buffer.concat([Buffer.from(pngAltered.unsigned.subarray(0, iend?.offset)), Buffer.from(buildITxtChunk('OpenBlot-Signature', JSON.stringify(ae))), Buffer.from(pngAltered.unsigned.subarray(iend?.offset))])
  check(checkSignedPng(new Uint8Array(forged)).status === 'mismatch', 'PNG: the statement changed: Signature does not match')

  // SVG
  const svg0 = '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>\n'
  const svgP = embedPassportInSvg(svg0, '{"passportId":"p-3","note":"a ]]> inside"}')
  const svgS = signSvg(svgP, 'p-3', signer, now)
  check(svgS.indexOf('<metadata id="openblot-signature">') === svgS.indexOf('</metadata>') + '</metadata>'.length && readPassportFromSvg(svgS) === '{"passportId":"p-3","note":"a ]]> inside"}', 'SVG: the signature element right after the passport metadata')
  check(splitSignedSvg(svgS).unsigned === svgP && checkSignedSvg(svgS).status === 'valid', 'SVG: removing the element gives back the exact text; Signed, unchanged since signing')
  check(checkSignedSvg(svgS.replace('height="10"/>', 'height="11"/>')).status === 'changed' && checkSignedSvg(svgP).status === 'not-signed', 'SVG: a changed shape: Changed after signing; unsigned: Not signed')
  check(splitSignedSvg(signSvg(svg0, null, signer, now)).unsigned === svg0, 'SVG without a passport: first child of the root, strips back exactly')

  // sidecar
  const tiff = new Uint8Array(crypto.randomBytes(500))
  const side = signSidecar(tiff, signer, now)
  const sideEnv = parseEnvelope(side)
  check(sideEnv?.statement.subject.kind === 'file' && checkSidecar(tiff, side).status === 'valid', 'sidecar: kind file; Signed, unchanged since signing')
  const tiff2 = new Uint8Array(tiff)
  tiff2[100] ^= 1
  check(checkSidecar(tiff2, side, 'fig.tif').text === 'Changed after signing: 1 file(s)' && checkSidecar(tiff, null).status === 'not-signed', 'sidecar: a changed byte; no sidecar: Not signed')

  // passport folder on disk
  const folder = path.join(root, 'Figure 1')
  fs.mkdirSync(path.join(folder, 'crops'), { recursive: true })
  fs.writeFileSync(path.join(folder, 'passport.json'), '{"passportId":"p-9"}')
  fs.writeFileSync(path.join(folder, 'legend.txt'), 'legend')
  fs.writeFileSync(path.join(folder, 'crops', 'a.png'), Buffer.from(pngOf(4, 4)))
  await signPassportFolder(folder, 'p-9', signer, now)
  const fj = parseEnvelope(fs.readFileSync(path.join(folder, 'signature.json'), 'utf8'))
  check(fj?.statement.subject.kind === 'passport-folder' && fj.statement.passportId === 'p-9' && fj.statement.files?.map((f) => f.path).join() === 'crops/a.png,legend.txt,passport.json', `passport folder: subject passport-folder, its files (${fj?.statement.files?.map((f) => f.path).join(', ')})`)
  check((await checkPassportFolder(folder)).status === 'valid', 'passport folder: Signed, unchanged since signing')
  fs.writeFileSync(path.join(folder, 'legend.txt'), 'legenD')
  const fc = await checkPassportFolder(folder)
  check(fc.status === 'changed' && fc.changedFiles.join() === 'legend.txt', `passport folder: a changed legend: ${fc.text}`)
  check((await checkPassportFolder(path.join(root, 'no such'))).status === 'not-signed', 'a folder without signature.json: Not signed')
}

async function main(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-298-core-'))
  try {
    jcsChecks()
    pureChecks()
    keyStoreChecks(root)
    await signatureChecks(root)
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-signing-core: all checks passed' : `verify-signing-core: ${failures} FAILED`)
  process.exit(failures === 0 ? 0 : 1)
}

void main()
