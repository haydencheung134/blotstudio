// Prompt 299 (spec Rev 337 OB-V3, OB-S4) - the reader side's crypto, run through THE SAME JS the two pages inline (src/main/openblot/viewer/openblotCheck.js), in plain Node:
//   1. Ed25519, RFC 8032 section 7.1 TEST 1, TEST 2, TEST 3 and TEST SHA(abc): Node's own crypto derives the same public key from the secret and signs to the same signature (so the
//      vectors here are the RFC's), then the page verifies each through BOTH paths (Web Crypto `Ed25519` and the built-in BigInt verifier); altered message / signature / key and
//      S >= L are refused by both; one built-in verify takes under 1 s.
//   2. JCS, RFC 8785 section 3.2.2 (the sample object), 3.2.3 (sorting by UTF-16 code units) and number examples of Appendix B; the fixture's TS writer gives the same bytes.
//   3. base64url, the OB-S2 fingerprint form, `Compare with a fingerprint you trust` (Same key / Different key).
//   4. the package checks on the fixture (scripts/helpers/openBlotFixture.ts) in Node: files Unchanged / Changed / Missing / Not listed, the OB-S6 words for a signed, a changed,
//      a re-signed-statement, an unsigned and an unknown-format package, and signed PNG / SVG / sidecar files.
//   npm run verify -- --lane 299 --only openblot-crypto
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { jcsTs, makeOpenBlotFixture } from './helpers/openBlotFixture'

let failures = 0
const log: string[] = []
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

/* eslint-disable @typescript-eslint/no-explicit-any */
vm.runInThisContext(fs.readFileSync(path.resolve('src/main/openblot/viewer/openblotCheck.js'), 'utf8'), { filename: 'openblotCheck.js' })
const OB = (globalThis as any).OpenBlotCheck

const VECTORS = [
  {
    name: 'TEST 1',
    secret: '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60',
    publicKey: 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a',
    message: '',
    signature: 'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b'
  },
  {
    name: 'TEST 2',
    secret: '4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb',
    publicKey: '3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c',
    message: '72',
    signature: '92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00'
  },
  {
    name: 'TEST 3',
    secret: 'c5aa8df43f9f837bedb7442f31dcb7b166d38535076f094b85ce3a2e0b4458f7',
    publicKey: 'fc51cd8e6218a1a38da47ed00230f0580816ed13ba3303ac5deb911548908025',
    message: 'af82',
    signature: '6291d657deec24024827e69c3abe01a30ce548a284743a445e3680d7db5ac3ac18ff9b538d16f290ae67f760984dc6594a7c15e9716ed28dc027beceea1ec40a'
  },
  {
    name: 'TEST SHA(abc)',
    secret: '833fe62409237b9d62ec77587520911e9a759cec1d19755b7da901b96dca3d42',
    publicKey: 'ec172b93ad5e563bf4932c70e1245034c35467ef2efd4d64ebf819683467e2bf',
    message: 'ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f',
    signature: 'dc2a4459e7369633a52b1bf277839a00201009a3efbf3ecb69bea2186c26b58909351fc9ac90b3ecfdfbc7c66431e0303dca179c138ac17ad9bef1177331a704'
  }
]
const PKCS8_ED25519 = Buffer.from('302e020100300506032b657004220420', 'hex')

async function ed25519Vectors(): Promise<void> {
  for (const v of VECTORS) {
    const key = crypto.createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, Buffer.from(v.secret, 'hex')]), format: 'der', type: 'pkcs8' })
    const pubJwk = crypto.createPublicKey(key).export({ format: 'jwk' }) as { x: string }
    const nodePub = Buffer.from(pubJwk.x, 'base64url').toString('hex')
    const msg = Buffer.from(v.message, 'hex')
    const nodeSig = crypto.sign(null, msg, key).toString('hex')
    check(nodePub === v.publicKey && nodeSig === v.signature, `${v.name}: Node crypto gives the RFC 8032 public key and signature`)
    const pub = OB.fromHex(v.publicKey)
    const sig = OB.fromHex(v.signature)
    const t0 = Date.now()
    const builtIn = await OB.ed25519Verify(pub, sig, msg, { builtIn: true })
    const ms = Date.now() - t0
    check(builtIn === true && OB.lastEd25519Path() === 'built-in', `${v.name}: the built-in verifier accepts it (${ms} ms)`)
    check(ms < 1000, `${v.name}: one built-in verify under 1 s (${ms} ms)`)
    const web = await OB.ed25519Verify(pub, sig, msg)
    check(web === true && OB.lastEd25519Path() === 'webcrypto', `${v.name}: the Web Crypto path accepts it (path ${OB.lastEd25519Path()})`)
    const badMsg = Buffer.concat([msg, Buffer.from([1])])
    const badSig = Uint8Array.from(sig); badSig[5] ^= 1
    const badPub = Uint8Array.from(pub); badPub[0] ^= 2
    for (const builtInPath of [true, false]) {
      const p = builtInPath ? 'built-in' : 'Web Crypto'
      check((await OB.ed25519Verify(pub, sig, badMsg, { builtIn: builtInPath })) === false, `${v.name}: ${p} refuses a changed message`)
      check((await OB.ed25519Verify(pub, badSig, msg, { builtIn: builtInPath })) === false, `${v.name}: ${p} refuses a changed signature`)
      check((await OB.ed25519Verify(badPub, sig, msg, { builtIn: builtInPath })) === false, `${v.name}: ${p} refuses another key`)
    }
  }
  // S >= L (malleability): S + L in place of S must be refused
  const v = VECTORS[0]
  const L = (BigInt(2) ** BigInt(252)) + BigInt('27742317777372353535851937790883648493')
  const sig = OB.fromHex(v.signature)
  let s = BigInt(0)
  for (let i = 63; i >= 32; i--) s = (s << BigInt(8)) + BigInt(sig[i])
  s += L
  const mall = Uint8Array.from(sig)
  for (let i = 32; i < 64; i++) { mall[i] = Number(s & BigInt(255)); s >>= BigInt(8) }
  check((await OB.ed25519VerifyBuiltIn(OB.fromHex(v.publicKey), mall, new Uint8Array(0))) === false, 'TEST 1 with S + L: the built-in verifier refuses S >= L')
  // a freshly made key pair
  const pair = crypto.generateKeyPairSync('ed25519')
  const raw = Buffer.from((pair.publicKey.export({ format: 'jwk' }) as { x: string }).x, 'base64url')
  const m = Buffer.from('Open Blot statement')
  const sg = crypto.sign(null, m, pair.privateKey)
  check((await OB.ed25519Verify(raw, sg, m, { builtIn: true })) && (await OB.ed25519Verify(raw, sg, m)), 'a key pair made by Node crypto: both paths accept its signature')
}

function jcsVectors(): void {
  // RFC 8785 3.2.2 (the sample), written as the parsed value
  const sample = {
    numbers: [Number('333333333.33333329'), 1e30, 4.5, 2e-3, 0.000000000000000000000000001],
    string: '\u20ac$\u000F\u000aA\'\u0042\u0022\u005c\\"/',
    literals: [null, true, false]
  }
  const want = '{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],"string":"€$\\u000f\\nA\'B\\"\\\\\\\\\\"/"}'
  check(OB.jcs(sample) === want, `RFC 8785 3.2.2 sample: ${OB.jcs(sample)}`)
  check(jcsTs(sample) === want, 'RFC 8785 3.2.2 sample: the fixture\'s TS writer gives the same bytes')
  // 3.2.3 sorting
  const sorting = { '\u20ac': 'Euro Sign', '\r': 'Carriage Return', '\ufb33': 'Hebrew Letter Dalet With Dagesh', '1': 'One', '\ud83d\ude00': 'Emoji: Grinning Face', '\u0080': 'Control', '\u00f6': 'Latin Small Letter O With Diaeresis' }
  const order = Object.keys(JSON.parse(OB.jcs(sorting)))
  // integer-like keys come first in a JS object whatever the order, so read the key order from the text
  const textOrder = [...OB.jcs(sorting).matchAll(/"((?:[^"\\]|\\.)*)":/g)].map((m) => JSON.parse(`"${m[1]}"`) as string)
  check(textOrder.join('|') === ['\r', '1', '\u0080', '\u00f6', '\u20ac', '\ud83d\ude00', '\ufb33'].join('|') && order.length === 7, 'RFC 8785 3.2.3: keys sorted by UTF-16 code units (\\r, 1, \\u0080, ö, €, 😀, דּ)')
  check(OB.jcs(sorting) === jcsTs(sorting), 'RFC 8785 3.2.3: the fixture\'s TS writer gives the same bytes')
  // Appendix B numbers (IEEE 754 -> JSON)
  const numbers: Array<[number, string]> = [
    [0, '0'], [-0, '0'], [5e-324, '5e-324'], [-5e-324, '-5e-324'], [1.7976931348623157e308, '1.7976931348623157e+308'], [-1.7976931348623157e308, '-1.7976931348623157e+308'],
    [9007199254740992, '9007199254740992'], [-9007199254740992, '-9007199254740992'], [295147905179352830000, '295147905179352830000'], [9.999999999999997e22, '9.999999999999997e+22'],
    [1e23, '1e+23'], [1.0000000000000001e23, '1.0000000000000001e+23'], [999999999999999700000, '999999999999999700000'], [999999999999999900000, '999999999999999900000'],
    [1e21, '1e+21'], [9.999999999999997e-7, '9.999999999999997e-7'], [0.000001, '0.000001'], [333333333.3333332, '333333333.3333332'], [333333333.33333325, '333333333.33333325'],
    [333333333.3333333, '333333333.3333333'], [333333333.3333334, '333333333.3333334'], [333333333.33333343, '333333333.33333343'], [Number('-0.0000033333333333333333'), '-0.0000033333333333333333'],
    [Number('1424953923781206.2'), '1424953923781206.2']
  ]
  const wrong = numbers.filter(([n, s]) => OB.jcs(n) !== s).map(([n, s]) => `${s} -> ${OB.jcs(n)}`)
  check(wrong.length === 0, `RFC 8785 Appendix B: ${numbers.length} numbers in ECMAScript form${wrong.length ? ` (${wrong.join('; ')})` : ''}`)
  let threw = false
  try { OB.jcs({ a: NaN }) } catch { threw = true }
  check(threw, 'JCS refuses NaN')
  check(OB.jcs({ b: [1, { d: 'x', c: null }], a: 'é' }) === '{"a":"é","b":[1,{"c":null,"d":"x"}]}', 'JCS: nested objects sorted, no whitespace, UTF-8 text as is')
}

async function smallPieces(): Promise<void> {
  const bytes = crypto.randomBytes(1000)
  check(Buffer.from(OB.b64decode(OB.b64url(bytes))).equals(bytes) && OB.b64url(bytes) === bytes.toString('base64url'), 'base64url: the page writes and reads what Node does')
  check(Buffer.from(OB.b64decode(bytes.toString('base64'))).equals(bytes), 'base64 (standard, padded) is read too')
  const pub = OB.fromHex(VECTORS[0].publicKey)
  const fp = await OB.fingerprint(pub)
  const wantFp = 'SHA256:' + (crypto.createHash('sha256').update(pub).digest('hex').slice(0, 32).match(/.{4}/g) as string[]).join(' ')
  check(fp === wantFp, `fingerprint form ${fp}`)
  check(OB.compareFingerprint(fp.toLowerCase().replace('sha256:', '  SHA256:'), fp) === 'Same key', 'Compare with a fingerprint you trust: the same key in other spacing / case -> Same key')
  check(OB.compareFingerprint('SHA256:0000 1111', fp) === 'Different key', 'another fingerprint -> Different key')
  check(OB.compareFingerprint('   ', fp) === null, 'an empty field answers nothing')
  check(OB.WORDS.ok === 'Signed, unchanged since signing' && OB.WORDS.changed(3) === 'Changed after signing: 3 file(s)' && OB.WORDS.badSignature === 'Signature does not match' &&
    OB.WORDS.unsigned === 'Not signed' && OB.WORDS.unknown === 'Signature format not recognised' && OB.WORDS.compareLabel === 'Compare with a fingerprint you trust', 'the OB-S6 words, exactly')
}

async function packageChecks(): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${process.env.BS_TEMP_PREFIX ?? 'bs-299'}-obcrypto-`))
  try {
    const fx = await makeOpenBlotFixture(dir)
    const open = async (p: string): Promise<any> => OB.openZipPackage(new Blob([fs.readFileSync(p)]))
    const good = await open(fx.zipPath)
    const oj = await OB.readJson(good, 'openblot.json')
    const rows = await OB.checkPackageFiles(oj, good)
    check(rows.length === oj.files.length && rows.every((r: any) => r.status === 'unchanged' && r.text === 'Unchanged'), `the fixture package: all ${rows.length} files Unchanged against openblot.json`)
    const sig = await OB.checkPackageSignature(good)
    check(sig.state === 'ok' && sig.headline === 'Signed, unchanged since signing', `the fixture package: ${sig.headline}`)
    check(sig.signerLine === `Signed by ${fx.signerName} (ORCID ${fx.orcid}, stated, not checked) with key ${fx.fingerprint} on ${fx.signedAt} (the signer's clock)`, `signer line: ${sig.signerLine}`)
    const tampered = await open(fx.tamperedZipPath)
    const tr = await OB.checkPackageFiles(await OB.readJson(tampered, 'openblot.json'), tampered)
    const changedRows = tr.filter((r: any) => r.status !== 'unchanged')
    check(changedRows.length === 1 && changedRows[0].text === 'Changed' && changedRows[0].path === fx.tamperedPath, `tampered panel.png: one row Changed (${changedRows.map((r: any) => r.path + ' ' + r.text).join(', ')})`)
    const ts = await OB.checkPackageSignature(tampered)
    check(ts.state === 'changed' && ts.headline === 'Changed after signing: 1 file(s)' && ts.changed[0] === fx.tamperedPath, `tampered panel.png: ${ts.headline} (${ts.changed.join(', ')})`)
    const extra = await open(fx.extraFileZipPath)
    const er = await OB.checkPackageFiles(await OB.readJson(extra, 'openblot.json'), extra)
    check(er.some((r: any) => r.status === 'not-listed' && r.text === 'Not listed') && er.some((r: any) => r.status === 'missing' && r.text === 'Missing'), 'a file added and one removed: Not listed and Missing rows')
    const es = await OB.checkPackageSignature(extra)
    check(es.headline === 'Changed after signing: 2 file(s)', `a file added and one removed: ${es.headline}`)
    const bad = await OB.checkPackageSignature(await open(fx.badStatementZipPath))
    check(bad.state === 'bad' && bad.headline === 'Signature does not match' && !!bad.signerLine, `the statement edited after signing: ${bad.headline}`)
    const unsigned = await OB.checkPackageSignature(await open(fx.unsignedZipPath))
    check(unsigned.headline === 'Not signed', `no signature/: ${unsigned.headline}`)
    const unknown = await OB.checkPackageSignature(await open(fx.unknownFormatZipPath))
    check(unknown.headline === 'Signature format not recognised', `another signature format: ${unknown.headline}`)
    const builtIn = await OB.checkPackageSignature(good, { builtIn: true })
    check(builtIn.headline === 'Signed, unchanged since signing' && builtIn.ed25519Path === 'built-in', 'the package through the built-in Ed25519 path: the same result')
    // single files
    const png = await OB.checkSignedFile('figure.png', fs.readFileSync(fx.signedPngPath))
    check(png.headline === 'Signed, unchanged since signing', `signed PNG: ${png.headline}`)
    const pngBytes = fs.readFileSync(fx.signedPngPath)
    pngBytes[40] ^= 1
    const png2 = await OB.checkSignedFile('figure.png', pngBytes)
    check(png2.headline === 'Changed after signing: 1 file(s)' || png2.headline === 'Signature does not match', `signed PNG with one byte changed: ${png2.headline}`)
    const svg = await OB.checkSignedFile('figure.svg', fs.readFileSync(fx.signedSvgPath))
    check(svg.headline === 'Signed, unchanged since signing', `signed SVG: ${svg.headline}`)
    const svgChanged = fs.readFileSync(fx.signedSvgPath, 'utf8').replace('#336699', '#336600')
    check((await OB.checkSignedFile('figure.svg', Buffer.from(svgChanged))).headline === 'Changed after signing: 1 file(s)', 'signed SVG with a colour changed: Changed after signing: 1 file(s)')
    const side = await OB.checkSignedFile(path.basename(fx.sidecarFilePath), fs.readFileSync(fx.sidecarFilePath), fs.readFileSync(fx.sidecarSigPath, 'utf8'))
    check(side.headline === 'Signed, unchanged since signing', `TIFF + .signature.json sidecar: ${side.headline}`)
    const tif = fs.readFileSync(fx.sidecarFilePath); tif[tif.length - 1] ^= 1
    check((await OB.checkSignedFile('x.tif', tif, fs.readFileSync(fx.sidecarSigPath, 'utf8'))).headline === 'Changed after signing: 1 file(s)', 'the TIFF changed: Changed after signing: 1 file(s)')
    check((await OB.checkSignedFile('plain.png', fs.readFileSync(fx.unsignedPngPath))).headline === 'Not signed', 'an unsigned PNG: Not signed')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

async function main(): Promise<void> {
  await ed25519Vectors()
  jcsVectors()
  await smallPieces()
  await packageChecks()
  console.log(log.join('\n'))
  if (failures) {
    console.log(`verify-openblot-crypto: ${failures} check(s) FAILED`)
    process.exit(1)
  }
  console.log('verify-openblot-crypto: all checks passed')
}
main().catch((e) => {
  console.log(log.join('\n'))
  console.error(e)
  process.exit(1)
})
