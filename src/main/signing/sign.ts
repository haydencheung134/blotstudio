// Wave 296 OB-S4 / OB-S5 / OB-S6 (Prompt 298) - making and checking signatures (Node's built-in Ed25519; Electron-free, so the verify scripts and P300 can call it).
// Every signature is the OB-S4 envelope: Ed25519 over the UTF-8 bytes of JCS(statement). Checks: the format first (`Signature format not recognised`), then the
// signature over the statement (`Signature does not match`), then the files the statement names (`Changed after signing: <n> file(s)`), else
// `Signed, unchanged since signing`.
import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { canonicalBytes } from '../../shared/openblot/jcs'
import { fromBase64, toBase64Url } from '../../shared/openblot/sha256'
import { insertPngSignature, insertSvgSignature, splitSignedPng, splitSignedSvg } from '../../shared/openblot/signatureEmbed'
import {
  FOLDER_SIGNATURE_NAME,
  PACKAGE_SIGNATURE_PATH,
  changedFilesOf,
  envelopeOf,
  envelopeText,
  fingerprintOf,
  parseEnvelope,
  signatureResult,
  type SignatureCheckResult,
  type SignatureEnvelope,
  type SignatureStatement,
  type SignatureSubject,
  type SignedFileEntry
} from '../../shared/openblot/signatureTypes'
import { activeSigner, publicKeyFromBase64Url, type Signer } from './keyStore'

const sha256Hex = (data: Uint8Array | string): string => crypto.createHash('sha256').update(data).digest('hex')
const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s)

function signerOrActive(signer: Signer | null | undefined): Signer {
  const s = signer ?? activeSigner()
  if (!s) throw new Error('There is no signing key on this computer')
  return s
}

// The envelope for a statement (signedAt and signer filled in here: the signer's clock, ISO UTC)
export function signStatement(base: Omit<SignatureStatement, 'signedAt' | 'signer'>, signer?: Signer | null, now: Date = new Date()): SignatureEnvelope {
  const s = signerOrActive(signer)
  const statement: SignatureStatement = { ...base, signedAt: now.toISOString(), signer: s.identity }
  return envelopeOf(statement, toBase64Url(s.sign(canonicalBytes(statement))))
}

export const fileEntryOf = (p: string, bytes: Uint8Array): SignedFileEntry => ({ path: p, sizeBytes: bytes.length, sha256: sha256Hex(bytes) })

// OB-S4: signature.json text over a package's / folder's files (every file except signature/*). `statementBase`: packageId + subject {kind: 'openblot-package',
// openblotJsonSha256} or passportId + subject {kind: 'passport-folder', passportJsonSha256}; an empty subject hash is filled from openblot.json / passport.json in `files`.
export function signFiles(statementBase: { packageId?: string; passportId?: string; subject: SignatureSubject }, files: { path: string; bytes: Uint8Array }[], signer?: Signer | null, now?: Date): string {
  return signFileEntries(statementBase, files.map((f) => fileEntryOf(f.path, f.bytes)), signer, now)
}

export function signFileEntries(statementBase: { packageId?: string; passportId?: string; subject: SignatureSubject }, entries: SignedFileEntry[], signer?: Signer | null, now?: Date): string {
  const files = entries.filter((f) => !isSignatureFile(f.path)).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  let subject = statementBase.subject
  if (subject.kind === 'openblot-package' && !subject.openblotJsonSha256) subject = { ...subject, openblotJsonSha256: files.find((f) => f.path === 'openblot.json')?.sha256 ?? '' }
  if (subject.kind === 'passport-folder' && !subject.passportJsonSha256) subject = { ...subject, passportJsonSha256: files.find((f) => f.path === 'passport.json')?.sha256 ?? '' }
  const base: Omit<SignatureStatement, 'signedAt' | 'signer'> = { ...(statementBase.packageId ? { packageId: statementBase.packageId } : {}), ...(statementBase.passportId ? { passportId: statementBase.passportId } : {}), subject, files }
  return envelopeText(signStatement(base, signer, now))
}

const isSignatureFile = (p: string): boolean => p === PACKAGE_SIGNATURE_PATH || p.startsWith('signature/') || p === FOLDER_SIGNATURE_NAME

// OB-S5 PNG: the subject hash is of the file without the signature chunk; an older signature chunk is replaced
export function signPng(bytes: Uint8Array, passportId: string | null, signer?: Signer | null, now?: Date): Uint8Array {
  const { unsigned } = splitSignedPng(bytes)
  const env = signStatement({ subject: { kind: 'png', sha256: sha256Hex(unsigned), passportId } }, signer, now)
  return insertPngSignature(unsigned, JSON.stringify(env))
}

export function signSvg(text: string, passportId: string | null, signer?: Signer | null, now?: Date): string {
  const { unsigned } = splitSignedSvg(text)
  const env = signStatement({ subject: { kind: 'svg', sha256: sha256Hex(utf8(unsigned)), passportId } }, signer, now)
  return insertSvgSignature(unsigned, JSON.stringify(env))
}

// OB-S5 TIFF / PDF: the text of `<file name>.signature.json` (subject kind `file`, the whole file's hash)
export function signSidecar(fileBytes: Uint8Array, signer?: Signer | null, now?: Date): string {
  return envelopeText(signStatement({ subject: { kind: 'file', sha256: sha256Hex(fileBytes) } }, signer, now))
}

// ---------------------------------------------------------------- checks (OB-S6)
// Is the Ed25519 signature right for JCS(statement) and the stated public key (and does the stated fingerprint belong to that key)?
export function signatureMatches(env: SignatureEnvelope): boolean {
  const key = publicKeyFromBase64Url(env.statement.signer.publicKey)
  const sig = fromBase64(env.signature)
  if (!key || !sig || sig.length !== 64) return false
  const raw = fromBase64(env.statement.signer.publicKey)
  if (!raw || fingerprintOf(raw) !== env.statement.signer.fingerprint) return false
  try {
    return crypto.verify(null, Buffer.from(canonicalBytes(env.statement)), key, Buffer.from(sig))
  } catch {
    return false
  }
}

function checkOneFile(text: string | null, kinds: readonly SignatureSubject['kind'][], actualSha: string, fileName: string): SignatureCheckResult {
  if (text === null) return signatureResult('not-signed', null)
  const env = parseEnvelope(text)
  if (!env || !kinds.includes(env.statement.subject.kind) || !('sha256' in env.statement.subject)) return signatureResult('unrecognised', null)
  if (!signatureMatches(env)) return signatureResult('mismatch', env)
  const subject = env.statement.subject as { sha256: string }
  return subject.sha256.toLowerCase() === actualSha ? signatureResult('valid', env) : signatureResult('changed', env, [fileName])
}

export function checkSignedPng(bytes: Uint8Array, fileName = 'the PNG file'): SignatureCheckResult {
  let split: { unsigned: Uint8Array; text: string | null }
  try {
    split = splitSignedPng(bytes)
  } catch {
    return signatureResult('not-signed', null)
  }
  return checkOneFile(split.text, ['png'], split.text === null ? '' : sha256Hex(split.unsigned), fileName)
}

export function checkSignedSvg(text: string, fileName = 'the SVG file'): SignatureCheckResult {
  const split = splitSignedSvg(text)
  return checkOneFile(split.text, ['svg'], split.text === null ? '' : sha256Hex(utf8(split.unsigned)), fileName)
}

// `sidecarText` null: there is no `<file>.signature.json` (Not signed)
export function checkSidecar(fileBytes: Uint8Array, sidecarText: string | null, fileName = 'the file'): SignatureCheckResult {
  return checkOneFile(sidecarText, ['file'], sidecarText === null ? '' : sha256Hex(fileBytes), fileName)
}

// OB-S4 / OB-S5 folder or package: `readFile(path)` gives the bytes of a file the statement names (null = missing); `listFiles` (optional) every file there now, so a
// file added after signing counts as changed too.
export async function checkSignatureJson(sigText: string | null, readFile: (p: string) => Promise<Uint8Array | null>, listFiles?: () => Promise<string[]>): Promise<SignatureCheckResult> {
  return checkSignatureJsonHashed(
    sigText,
    async (p) => {
      const bytes = await readFile(p)
      return bytes ? { sizeBytes: bytes.length, sha256: sha256Hex(bytes) } : null
    },
    listFiles
  )
}

// the same, with the size and hash of each file given by the caller (streamed for large files)
export async function checkSignatureJsonHashed(sigText: string | null, hashOf: (p: string) => Promise<{ sizeBytes: number; sha256: string } | null>, listFiles?: () => Promise<string[]>): Promise<SignatureCheckResult> {
  if (sigText === null) return signatureResult('not-signed', null)
  const env = parseEnvelope(sigText)
  const kind = env?.statement.subject.kind
  if (!env || (kind !== 'openblot-package' && kind !== 'passport-folder') || !Array.isArray(env.statement.files)) return signatureResult('unrecognised', null)
  if (!signatureMatches(env)) return signatureResult('mismatch', env)
  const recorded = env.statement.files
  const now = new Map<string, { sizeBytes: number; sha256: string } | null>()
  for (const f of recorded) now.set(f.path, await hashOf(f.path).catch(() => null))
  const extra = listFiles ? (await listFiles().catch(() => [] as string[])).filter((p) => !isSignatureFile(p)) : []
  const changed = changedFilesOf(recorded, (p) => now.get(p) ?? null, extra)
  // the subject's own hash must be the one of the named root record in the list
  const subject = env.statement.subject
  const rootName = subject.kind === 'openblot-package' ? 'openblot.json' : 'passport.json'
  const rootSha = subject.kind === 'openblot-package' ? subject.openblotJsonSha256 : subject.kind === 'passport-folder' ? subject.passportJsonSha256 : ''
  const rootNow = now.get(rootName)
  if (rootNow && rootNow.sha256 !== rootSha.toLowerCase() && !changed.includes(rootName)) changed.push(rootName)
  return changed.length === 0 ? signatureResult('valid', env) : signatureResult('changed', env, changed)
}

// ---------------------------------------------------------------- folders on disk
// Every file under `dir`, `/`-separated relative paths (dot-files included; signature.json left out by the callers)
export async function listFolderFiles(dir: string): Promise<string[]> {
  const out: string[] = []
  const walk = async (rel: string): Promise<void> => {
    for (const e of await fsp.readdir(path.join(dir, rel), { withFileTypes: true })) {
      const p = rel === '' ? e.name : `${rel}/${e.name}`
      if (e.isDirectory()) await walk(p)
      else if (e.isFile()) out.push(p)
    }
  }
  await walk('')
  return out.sort()
}

async function hashFile(p: string): Promise<{ sizeBytes: number; sha256: string }> {
  const hash = crypto.createHash('sha256')
  let size = 0
  await new Promise<void>((resolve, reject) => {
    const s = fs.createReadStream(p)
    s.on('data', (chunk) => {
      size += chunk.length
      hash.update(chunk)
    })
    s.on('end', () => resolve())
    s.on('error', reject)
  })
  return { sizeBytes: size, sha256: hash.digest('hex') }
}

// OB-S5: `signature.json` into a passport folder (the library copy, Get Figure Passport), over every file in it (streamed: a full passport holds the source copies)
export async function signPassportFolder(dir: string, passportId: string, signer: Signer, now?: Date): Promise<void> {
  const entries: SignedFileEntry[] = []
  for (const p of await listFolderFiles(dir)) {
    if (isSignatureFile(p)) continue
    entries.push({ path: p, ...(await hashFile(path.join(dir, ...p.split('/')))) })
  }
  const text = signFileEntries({ passportId, subject: { kind: 'passport-folder', passportJsonSha256: '' } }, entries, signer, now)
  await fsp.writeFile(path.join(dir, FOLDER_SIGNATURE_NAME), text, 'utf8')
}

// The OB-S6 result of a passport folder on disk (Not signed when it has no signature.json)
export async function checkPassportFolder(dir: string): Promise<SignatureCheckResult> {
  let text: string | null
  try {
    text = await fsp.readFile(path.join(dir, FOLDER_SIGNATURE_NAME), 'utf8')
  } catch {
    text = null
  }
  const inside = (p: string): string | null => {
    const parts = p.split('/')
    return parts.some((x) => x === '..' || x === '' || x.includes('\\') || x.includes(':')) ? null : path.join(dir, ...parts)
  }
  return checkSignatureJsonHashed(
    text,
    async (p) => {
      const full = inside(p)
      return full ? hashFile(full) : null
    },
    () => listFolderFiles(dir)
  )
}
