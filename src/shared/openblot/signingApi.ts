// Wave 296 OB-S3 (Prompt 298) - the renderer's bridge to Settings > Signing (window.api.signing). The private key and the passwords' results stay in main.
export interface SigningKeyDto {
  name: string
  orcid: string | null
  publicKey: string
  fingerprint: string
  createdAt: string
}

export interface SigningStatus {
  available: boolean // safeStorage can protect the key on this computer
  key: SigningKeyDto | null
  signExports: boolean // the `Sign everything I export` setting (signs only while a key exists)
}

export type SigningFileResult = { ok: true; filePath: string } | { ok: false; reason: string } | null // null: the dialog was cancelled

export interface SigningApi {
  status(): Promise<SigningStatus>
  create(name: string, orcid: string | null): Promise<{ ok: true; status: SigningStatus } | { ok: false; reason: string }>
  deleteKey(): Promise<SigningStatus>
  setSignExports(on: boolean): Promise<SigningStatus>
  exportPublicKey(): Promise<SigningFileResult>
  exportBackup(password: string): Promise<SigningFileResult>
  pickBackup(): Promise<{ ok: true; fileName: string; name: string; fingerprint: string } | { ok: false; reason: string } | null>
  importBackup(password: string): Promise<{ ok: true; status: SigningStatus } | { ok: false; reason: string }>
}
