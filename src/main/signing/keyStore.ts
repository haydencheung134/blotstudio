// Wave 296 OB-S1 / OB-S3 (Prompt 298) - the signing key: one Ed25519 key pair per user per computer, in `<userData>/signing/key.json`. The private key is kept only
// encrypted by the operating system (Electron safeStorage: Windows DPAPI) and is decrypted in memory for the moment of one signature; it is never written in plain
// text, never into a library, a package, a passport or an export. No safeStorage: no key at all.
// Electron-free: the IPC (signingIpc.ts) configures the folder and safeStorage; the verify scripts give a temp folder and a test protector.
//   key.json  {version: 1, name, orcid, publicKey (base64url, 32 raw bytes), encryptedPrivateKey (base64 of the safeStorage output of the PKCS#8 DER as base64), createdAt}
//   .blotkey  {format: 'blotkey', version: 1, name, orcid, publicKey, fingerprint, createdAt, kdf {name: 'scrypt', N: 32768, r: 8, p: 1, salt}, cipher: 'AES-256-GCM', iv, tag, ciphertext}
//             (the public part in clear; the PKCS#8 DER under AES-256-GCM with a key from scrypt of the password; base64)
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fingerprintOf, normalizeOrcid, type SignerIdentity } from '../../shared/openblot/signatureTypes'
import { fromBase64, toBase64Url } from '../../shared/openblot/sha256'

export interface KeyProtector {
  isEncryptionAvailable(): boolean
  encryptString(text: string): Buffer
  decryptString(data: Buffer): string
}

export interface SigningKeyInfo {
  name: string
  orcid: string | null
  publicKey: string // base64url
  fingerprint: string
  createdAt: string
}

interface KeyFile {
  version: 1
  name: string
  orcid: string | null
  publicKey: string
  encryptedPrivateKey: string
  createdAt: string
}

export const KEY_FILE_NAME = 'key.json'
export const BACKUP_MIN_PASSWORD = 10
export const WRONG_BACKUP_PASSWORD_TEXT = 'That password does not open this backup.'
export const SIGNING_UNAVAILABLE_TEXT = 'Signing is not available on this computer: Windows cannot protect the key.'
const SCRYPT = { N: 32768, r: 8, p: 1 } as const

let config: { dir: string; protector: KeyProtector } | null = null

export function configureKeyStore(dir: string, protector: KeyProtector): void {
  config = { dir, protector }
}

function store(): { dir: string; protector: KeyProtector } {
  if (!config) throw new Error('The signing key store is not set up')
  return config
}

export function isSigningAvailable(): boolean {
  try {
    return config !== null && config.protector.isEncryptionAvailable()
  } catch {
    return false
  }
}

const keyPath = (): string => path.join(store().dir, KEY_FILE_NAME)

// ---------------------------------------------------------------- raw public key <-> SPKI DER (Ed25519: a fixed 12-byte prefix, then the 32 raw bytes)
const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')
export const rawPublicKeyOf = (key: crypto.KeyObject): Uint8Array => new Uint8Array(key.export({ format: 'der', type: 'spki' }).subarray(-32))
export function publicKeyFromRaw(raw: Uint8Array): crypto.KeyObject {
  if (raw.length !== 32) throw new Error('An Ed25519 public key has 32 bytes')
  return crypto.createPublicKey({ key: Buffer.concat([SPKI_PREFIX, Buffer.from(raw)]), format: 'der', type: 'spki' })
}
export function publicKeyFromBase64Url(text: string): crypto.KeyObject | null {
  const raw = fromBase64(text)
  if (!raw || raw.length !== 32) return null
  try {
    return publicKeyFromRaw(raw)
  } catch {
    return null
  }
}

function readKeyFile(): KeyFile | null {
  let v: Partial<KeyFile>
  try {
    v = JSON.parse(fs.readFileSync(keyPath(), 'utf8')) as Partial<KeyFile>
  } catch {
    return null
  }
  if (v.version !== 1 || typeof v.name !== 'string' || typeof v.publicKey !== 'string' || typeof v.encryptedPrivateKey !== 'string' || typeof v.createdAt !== 'string') return null
  return { version: 1, name: v.name, orcid: typeof v.orcid === 'string' ? v.orcid : null, publicKey: v.publicKey, encryptedPrivateKey: v.encryptedPrivateKey, createdAt: v.createdAt }
}

const infoOf = (f: { name: string; orcid: string | null; publicKey: string; createdAt: string }): SigningKeyInfo => ({
  name: f.name,
  orcid: f.orcid,
  publicKey: f.publicKey,
  fingerprint: fingerprintOf(fromBase64(f.publicKey) ?? new Uint8Array(0)),
  createdAt: f.createdAt
})

// the key on this computer (its public part), or null
export function loadKeyInfo(): SigningKeyInfo | null {
  if (!config) return null
  const f = readKeyFile()
  if (!f) return null
  try {
    return infoOf(f)
  } catch {
    return null
  }
}

function checkIdentity(name: string, orcid: string | null): { name: string; orcid: string | null } {
  const n = name.trim()
  if (n === '') throw new Error('A signing key needs a name')
  if (orcid === null || orcid.trim() === '') return { name: n, orcid: null }
  const o = normalizeOrcid(orcid)
  if (!o) throw new Error('Not a valid ORCID iD')
  return { name: n, orcid: o }
}

// writes key.json through a temporary file (a half-written key file never replaces a whole one)
function writeKeyFile(f: KeyFile): void {
  const { dir } = store()
  fs.mkdirSync(dir, { recursive: true })
  const tmp = path.join(dir, `.${KEY_FILE_NAME}.tmp-${crypto.randomBytes(4).toString('hex')}`)
  fs.writeFileSync(tmp, JSON.stringify(f, null, 2) + '\n', 'utf8')
  fs.renameSync(tmp, keyPath())
}

function saveKey(identity: { name: string; orcid: string | null }, privateDer: Buffer, publicKey: crypto.KeyObject, createdAt: string): SigningKeyInfo {
  const { protector } = store()
  if (!isSigningAvailable()) throw new Error(SIGNING_UNAVAILABLE_TEXT)
  const encrypted = protector.encryptString(privateDer.toString('base64'))
  privateDer.fill(0)
  const f: KeyFile = { version: 1, name: identity.name, orcid: identity.orcid, publicKey: toBase64Url(rawPublicKeyOf(publicKey)), encryptedPrivateKey: encrypted.toString('base64'), createdAt }
  writeKeyFile(f)
  return infoOf(f)
}

// `Create signing key` (one key at a time: an existing key must be deleted first)
export function createKey(name: string, orcid: string | null, now: Date = new Date()): SigningKeyInfo {
  if (!isSigningAvailable()) throw new Error(SIGNING_UNAVAILABLE_TEXT)
  if (readKeyFile()) throw new Error('There is already a signing key on this computer: delete it first')
  const identity = checkIdentity(name, orcid)
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519')
  return saveKey(identity, privateKey.export({ format: 'der', type: 'pkcs8' }), publicKey, now.toISOString())
}

// `Delete signing key` (after its confirm)
export function deleteKey(): void {
  fs.rmSync(keyPath(), { force: true })
}

// The private key, decrypted for the length of `run` only (the KeyObject is dropped after; nothing is cached)
export function withPrivateKey<T>(run: (key: crypto.KeyObject, info: SigningKeyInfo) => T): T {
  if (!isSigningAvailable()) throw new Error(SIGNING_UNAVAILABLE_TEXT)
  const f = readKeyFile()
  if (!f) throw new Error('There is no signing key on this computer')
  const der = Buffer.from(store().protector.decryptString(Buffer.from(f.encryptedPrivateKey, 'base64')), 'base64')
  try {
    const key = crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' })
    return run(key, infoOf(f))
  } finally {
    der.fill(0)
  }
}

// ---------------------------------------------------------------- the signer the exports use
export interface Signer {
  identity: SignerIdentity
  sign: (data: Uint8Array) => Uint8Array // 64 Ed25519 signature bytes
}

export const identityOf = (info: SigningKeyInfo): SignerIdentity => ({ name: info.name, orcid: info.orcid, publicKey: info.publicKey, fingerprint: info.fingerprint })

// The key on this computer as a Signer (each sign() decrypts the private key for that one signature), or null when there is no key or no safeStorage
export function activeSigner(): Signer | null {
  if (!isSigningAvailable()) return null
  const info = loadKeyInfo()
  if (!info) return null
  return { identity: identityOf(info), sign: (data) => withPrivateKey((key) => new Uint8Array(crypto.sign(null, Buffer.from(data), key))) }
}

// A signer from a key object held by the caller (verify scripts; a key pair that never touches the disk)
export function signerFromKeyPair(privateKey: crypto.KeyObject, publicKey: crypto.KeyObject, name: string, orcid: string | null = null): Signer {
  const raw = rawPublicKeyOf(publicKey)
  return { identity: { name, orcid, publicKey: toBase64Url(raw), fingerprint: fingerprintOf(raw) }, sign: (data) => new Uint8Array(crypto.sign(null, Buffer.from(data), privateKey)) }
}

// ---------------------------------------------------------------- OB-S3 files
export const publicKeyFileName = (name: string): string => `${name} - BlotStudio public key.txt`
export const backupFileName = (name: string): string => `${name}.blotkey`

export function publicKeyFileText(info: SigningKeyInfo): string {
  return [
    'BlotStudio public key (Ed25519)',
    '',
    `Name: ${info.name}`,
    `ORCID iD: ${info.orcid ?? 'none'} (stated, not checked)`,
    `Fingerprint: ${info.fingerprint}`,
    `Public key (base64url): ${info.publicKey}`,
    `Created: ${info.createdAt}`,
    '',
    'How to use it: put this fingerprint where people know it is yours (your lab page or ORCID profile); anyone checking a file you signed compares the fingerprint the check shows with this one.',
    ''
  ].join('\n')
}

export function backupText(password: string): string {
  if (password.length < BACKUP_MIN_PASSWORD) throw new Error(`The password needs at least ${BACKUP_MIN_PASSWORD} characters`)
  return withPrivateKey((key, info) => {
    const der = key.export({ format: 'der', type: 'pkcs8' })
    const salt = crypto.randomBytes(16)
    const iv = crypto.randomBytes(12)
    const aesKey = crypto.scryptSync(password, salt, 32, { ...SCRYPT, maxmem: 64 * 1024 * 1024 })
    const cipher = crypto.createCipheriv('aes-256-gcm', aesKey, iv)
    const ciphertext = Buffer.concat([cipher.update(der), cipher.final()])
    der.fill(0)
    aesKey.fill(0)
    const out = {
      format: 'blotkey',
      version: 1,
      name: info.name,
      orcid: info.orcid,
      publicKey: info.publicKey,
      fingerprint: info.fingerprint,
      createdAt: info.createdAt,
      kdf: { name: 'scrypt', N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, salt: salt.toString('base64') },
      cipher: 'AES-256-GCM',
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      ciphertext: ciphertext.toString('base64')
    }
    return JSON.stringify(out, null, 2) + '\n'
  })
}

// The public part of a backup (shown before the password is asked), or null when the file is not a backup this version reads
export function readBackupInfo(text: string): SigningKeyInfo | null {
  try {
    const v = JSON.parse(text) as Record<string, unknown>
    if (v.format !== 'blotkey' || v.version !== 1 || typeof v.name !== 'string' || typeof v.publicKey !== 'string') return null
    return infoOf({ name: v.name, orcid: typeof v.orcid === 'string' ? v.orcid : null, publicKey: v.publicKey, createdAt: typeof v.createdAt === 'string' ? v.createdAt : '' })
  } catch {
    return null
  }
}

// `Import key backup`: the password opens it (else WRONG_BACKUP_PASSWORD_TEXT), the private key must belong to the stated public key, then it is kept as this computer's key
export function importBackup(text: string, password: string): SigningKeyInfo {
  if (!isSigningAvailable()) throw new Error(SIGNING_UNAVAILABLE_TEXT)
  const info = readBackupInfo(text)
  if (!info) throw new Error('This file is not a BlotStudio key backup.')
  const v = JSON.parse(text) as { kdf?: { name?: string; N?: number; r?: number; p?: number; salt?: string }; iv?: string; tag?: string; ciphertext?: string }
  const kdf = v.kdf
  if (!kdf || kdf.name !== 'scrypt' || typeof kdf.salt !== 'string' || typeof v.iv !== 'string' || typeof v.tag !== 'string' || typeof v.ciphertext !== 'string') throw new Error('This file is not a BlotStudio key backup.')
  let der: Buffer
  try {
    const aesKey = crypto.scryptSync(password, Buffer.from(kdf.salt, 'base64'), 32, { N: kdf.N ?? SCRYPT.N, r: kdf.r ?? SCRYPT.r, p: kdf.p ?? SCRYPT.p, maxmem: 256 * 1024 * 1024 })
    const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, Buffer.from(v.iv, 'base64'))
    decipher.setAuthTag(Buffer.from(v.tag, 'base64'))
    der = Buffer.concat([decipher.update(Buffer.from(v.ciphertext, 'base64')), decipher.final()])
    aesKey.fill(0)
  } catch {
    throw new Error(WRONG_BACKUP_PASSWORD_TEXT)
  }
  const privateKey = crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' })
  const publicKey = crypto.createPublicKey(privateKey)
  if (toBase64Url(rawPublicKeyOf(publicKey)) !== info.publicKey) {
    der.fill(0)
    throw new Error('This backup is damaged: its private key does not belong to its public key.')
  }
  return saveKey(checkIdentity(info.name, info.orcid), der, publicKey, info.createdAt || new Date().toISOString())
}
