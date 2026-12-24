// Prompt 300 (spec Rev 337 OB-D1..OB-D4, OB-S4, OB-V1) - the in-app Open Blot export, end to end, and the in-app check of an `.openblot.zip`.
//   writeOpenBlotPackage: P297's writer (buildOpenBlotPackage) + viewer.html (P299's builder with THIS package's data) + signature/signature.json (P298's signer).
//     Order (the only one without a circular hash): viewer.html is staged in its EMPTY form (data block `null`) before openblot.json is written, so openblot.json and
//     the signature list it in that form (shared/openblot/viewerListedForm.ts); once openblot.json and the signature exist, viewer.html is rewritten with the
//     package's files embedded. The checkers (openblotCheck.js, verifyOpenBlotZip below) hash a package's viewer.html in that same empty form.
//   writeInteractiveFigure: the same package built in a temporary folder, its filled viewer.html written as `<figure name> - interactive.html`; the package is not kept.
//   verifyOpenBlotZip: the files against openblot.json (`Unchanged` / `Changed` / `Missing` / `Not listed`) and the signature (OB-S6) for VerifyPassportDialog.
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import type Database from 'better-sqlite3'
import { buildOpenBlotPackage, type OpenBlotBuildResult, type OpenBlotStage } from './buildOpenBlotPackage'
import { buildViewerHtml, isViewerFile } from './buildViewerHtml'
import { signFileEntries } from '../signing/sign'
import { checkSignatureJsonHashed } from '../signing/sign'
import type { Signer } from '../signing/keyStore'
import { readZipMembers } from '../import/zipReader'
import { viewerListedForm, VIEWER_PACKAGE_PATH } from '../../shared/openblot/viewerListedForm'
import { OPENBLOT_JSON, OPENBLOT_PASSPORT, OPENBLOT_SIGNATURE, OPENBLOT_SIGNATURE_DIR, OPENBLOT_VIEWER, type OpenBlotDeposit, type OpenBlotJson } from '../../shared/openblot/openBlotTypes'
import { verifySummary, type PassportVerifyOutcome, type VerifyRow } from '../../shared/passport/verifyTypes'
import type { ExportLayoutRecord } from '../../shared/passport/passportTypes'
import type { SignatureCheckResult } from '../../shared/openblot/signatureTypes'

export interface OpenBlotWriteArgs {
  panelId: string
  png: Uint8Array
  pngLayout: ExportLayoutRecord
  svg: string
  failedCropCells: number
  sourceChangedSinceLock: boolean
  appVersion: string
  deposit: OpenBlotDeposit
  signer: Signer | null // null: unsigned
  jobId?: string
  now?: Date
}

export interface OpenBlotWriteResult extends OpenBlotBuildResult {
  signed: boolean
  viewerHtml: string // the filled viewer.html of the package
}

const sha256Hex = (b: Uint8Array): string => crypto.createHash('sha256').update(b).digest('hex')

async function readStaged(stage: OpenBlotStage, rel: string): Promise<Uint8Array> {
  return new Uint8Array(await fsp.readFile(path.join(stage.dir, ...rel.split('/'))))
}

export async function writeOpenBlotPackage(db: Database.Database, projectRoot: string, zipPath: string, args: OpenBlotWriteArgs): Promise<OpenBlotWriteResult> {
  const emptyViewer = buildViewerHtml(null, { appVersion: args.appVersion })
  let viewerHtml = ''
  const result = await buildOpenBlotPackage(db, projectRoot, {
    panelId: args.panelId,
    zipPath,
    png: args.png,
    pngLayout: args.pngLayout,
    svg: args.svg,
    failedCropCells: args.failedCropCells,
    sourceChangedSinceLock: args.sourceChangedSinceLock,
    appVersion: args.appVersion,
    deposit: args.deposit,
    willAddSignature: args.signer !== null,
    extraFiles: [{ path: OPENBLOT_VIEWER, data: emptyViewer }],
    jobId: args.jobId,
    now: args.now,
    afterOpenBlotJson: async (stage, json) => {
      const files = await stage.listFiles()
      // OB-S4: the statement names every file except signature/*, openblot.json included; viewer.html is still its empty (listed) form here
      if (args.signer) {
        const entries = await Promise.all(files.filter((f) => !f.startsWith(OPENBLOT_SIGNATURE_DIR)).map((f) => stage.entryOf(f)))
        const text = signFileEntries({ packageId: json.packageId, subject: { kind: 'openblot-package', openblotJsonSha256: '' } }, entries, args.signer, args.now)
        await stage.addFile(OPENBLOT_SIGNATURE, text)
      }
      // OB-V1: viewer.html with this package's data (openblot.json and the signature included)
      const data: Record<string, Uint8Array> = {}
      for (const f of await stage.listFiles()) if (isViewerFile(f)) data[f] = await readStaged(stage, f)
      viewerHtml = buildViewerHtml({ files: data }, { appVersion: args.appVersion })
      const listed = viewerListedForm(new TextEncoder().encode(viewerHtml))
      const entry = json.files.find((f) => f.path === OPENBLOT_VIEWER)
      if (!entry || entry.sha256 !== sha256Hex(listed) || entry.sizeBytes !== listed.length) throw new Error('viewer.html: the filled viewer does not reduce to the listed empty form')
      await stage.addFile(OPENBLOT_VIEWER, viewerHtml)
    }
  })
  return { ...result, signed: args.signer !== null, viewerHtml }
}

// `Export interactive figure (HTML)`: the viewer of a package built for it (signed when a signer is given), as one file. Nothing else is left behind.
export async function writeInteractiveFigure(db: Database.Database, projectRoot: string, htmlPath: string, args: OpenBlotWriteArgs): Promise<{ sizeBytes: number; signed: boolean; warnings: string[] }> {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'bs-openblot-html-'))
  try {
    const built = await writeOpenBlotPackage(db, projectRoot, path.join(tmp, 'figure.openblot.zip'), args)
    const temp = path.join(path.dirname(htmlPath), `.${path.basename(htmlPath)}.tmp-${crypto.randomBytes(4).toString('hex')}`)
    await fsp.writeFile(temp, built.viewerHtml, 'utf8')
    await fsp.rm(htmlPath, { force: true })
    await fsp.rename(temp, htmlPath)
    return { sizeBytes: (await fsp.stat(htmlPath)).size, signed: built.signed, warnings: built.warnings }
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => undefined)
  }
}

// ---------------------------------------------------------------- OB-D4: the in-app check of an .openblot.zip
export const isOpenBlotZip = (p: string): boolean => p.toLowerCase().endsWith('.openblot.zip')
const MEMORY_CAP = 512 * 1024 * 1024
const ROOT_TEXT_CAP = 64 * 1024 * 1024

interface ZipFacts {
  paths: string[]
  facts: Map<string, { sizeBytes: number; sha256: string }> // as listed: viewer.html in its empty form
  text: Map<string, string> // openblot.json, signature/signature.json, figure/passport.json
}

async function zipFacts(zipPath: string): Promise<ZipFacts> {
  const keepText = new Set([OPENBLOT_JSON, OPENBLOT_SIGNATURE, OPENBLOT_PASSPORT])
  const members = await readZipMembers(zipPath, (e) => (e.name === VIEWER_PACKAGE_PATH || keepText.has(e.name) ? 'memory' : 'hash'), { memoryCapBytes: MEMORY_CAP })
  const facts = new Map<string, { sizeBytes: number; sha256: string }>()
  const text = new Map<string, string>()
  for (const m of members) {
    if (m.name === VIEWER_PACKAGE_PATH && m.bytes) {
      const listed = viewerListedForm(new Uint8Array(m.bytes))
      facts.set(m.name, { sizeBytes: listed.length, sha256: sha256Hex(listed) })
    } else facts.set(m.name, { sizeBytes: m.size, sha256: m.sha256 })
    if (keepText.has(m.name) && m.bytes && m.bytes.length <= ROOT_TEXT_CAP) text.set(m.name, m.bytes.toString('utf8'))
  }
  return { paths: members.map((m) => m.name).sort(), facts, text }
}

export const FILE_STATUS_WORDS = { unchanged: 'Unchanged', changed: 'Changed', missing: 'Missing', notListed: 'Not listed' } as const

export async function openBlotSignatureOf(z: ZipFacts): Promise<SignatureCheckResult> {
  return checkSignatureJsonHashed(z.text.get(OPENBLOT_SIGNATURE) ?? null, async (p) => z.facts.get(p) ?? null, async () => z.paths)
}

export async function verifyOpenBlotZip(zipPath: string, ctx: { figureInLibrary?: (figureId: string) => { name: string } | null; now?: Date; checkedAt?: string } = {}): Promise<PassportVerifyOutcome> {
  if (!fs.existsSync(zipPath)) return { ok: false, reason: 'That file or folder no longer exists.' }
  let z: ZipFacts
  try {
    z = await zipFacts(zipPath)
  } catch (error) {
    return { ok: false, reason: `This .openblot.zip cannot be read: ${error instanceof Error ? error.message : String(error)}` }
  }
  const rootText = z.text.get(OPENBLOT_JSON)
  let json: OpenBlotJson | null
  try {
    json = rootText ? (JSON.parse(rootText) as OpenBlotJson) : null
  } catch {
    json = null
  }
  const signature = await openBlotSignatureOf(z)
  if (!json || json.format !== 'openblot') return { ok: false, reason: rootText ? 'This file is not an Open Blot package BlotStudio can read: openblot.json is damaged or of another format.' : 'This file is not an Open Blot package: it has no openblot.json.', signature, inputName: path.basename(zipPath) }
  const rows: VerifyRow[] = []
  const listed = new Set<string>()
  for (const f of Array.isArray(json.files) ? json.files : []) {
    listed.add(f.path)
    const now = z.facts.get(f.path)
    if (!now) rows.push({ key: `file:${f.path}`, title: f.path, status: 'missing', statusText: FILE_STATUS_WORDS.missing, details: ['Listed in openblot.json but not in the package.'] })
    else if (now.sha256 === String(f.sha256).toLowerCase() && now.sizeBytes === f.sizeBytes) rows.push({ key: `file:${f.path}`, title: f.path, status: 'matches', statusText: FILE_STATUS_WORDS.unchanged, details: [] })
    else {
      const d: string[] = []
      if (now.sizeBytes !== f.sizeBytes) d.push(`Size ${now.sizeBytes} bytes (listed ${f.sizeBytes}).`)
      if (now.sha256 !== f.sha256) d.push(`SHA-256 ${now.sha256.slice(0, 12)}… (listed ${String(f.sha256).slice(0, 12)}…).`)
      rows.push({ key: `file:${f.path}`, title: f.path, status: 'differs', statusText: FILE_STATUS_WORDS.changed, details: d })
    }
  }
  for (const p of z.paths) {
    if (listed.has(p) || p === OPENBLOT_JSON || p.startsWith(OPENBLOT_SIGNATURE_DIR)) continue
    rows.push({ key: `file:${p}`, title: p, status: 'differs', statusText: FILE_STATUS_WORDS.notListed, details: ['In the package but not listed in openblot.json.'] })
  }
  const inLibrary = ctx.figureInLibrary ? ctx.figureInLibrary(json.figure.id) : null
  const figureRow: VerifyRow = inLibrary
    ? { key: 'figure', title: `Figure ${inLibrary.name}`, status: 'info', statusText: 'In this library', details: [`Package made on ${json.createdAt} with BlotStudio ${json.createdWith?.version ?? '?'}.`] }
    : { key: 'figure', title: `Figure ${json.figure.name}`, status: 'not-in-library', statusText: 'Not in this library', details: [`Package made on ${json.createdAt} with BlotStudio ${json.createdWith?.version ?? '?'}.`] }
  const { summary, differences } = verifySummary(rows, false)
  let passportId = json.packageId
  try {
    const passport = z.text.get(OPENBLOT_PASSPORT)
    if (passport) passportId = (JSON.parse(passport) as { passportId?: string }).passportId ?? passportId
  } catch {
    // the package id stands in
  }
  return {
    ok: true,
    result: {
      passportId,
      checkedAt: ctx.checkedAt ?? (ctx.now ?? new Date()).toISOString(),
      inputName: path.basename(zipPath),
      figureName: json.figure.name,
      copy: 'sidecar',
      summary,
      differences,
      filesOnly: true,
      files: rows,
      figure: figureRow,
      panels: [],
      signature
    }
  }
}
