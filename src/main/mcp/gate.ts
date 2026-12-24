// Prompt 229 (spec 10D AI-2, AI-6, AI-7, AI-8) - the safety core, run on EVERY tool call before any database work:
//  1. settings.json is read fresh (a switch or a library change in the app is followed at the next call); `aiAccessEnabled` must be true (AI-2);
//  2. the library: `--library <path>` if given, else `lastOpenedLibraryPath` (AI-6); a folder holding project.sqlite; a `.blotreview` file and a review-package
//     cache folder are refused (the app unpacks a package into `<userData>/review-packages/<sha12>/` with `manifest.json` beside its `library/` folder);
//  3. opened read-only (AI-7): `readonly: true, fileMustExist: true`, busy timeout 2 s, no other pragma, no migration, nothing written; the schema version
//     (PRAGMA user_version, where connection.ts stamps SCHEMA_VERSION) must equal this build's;
//  4. busy (AI-8): one retry, then the AI-8 text; the handle is closed after the call (no handle is kept between calls).
// This module imports nothing from Electron, sharp, mutate or the app's repositories (AI-14).
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { SCHEMA_VERSION } from '../db/schema'
import { REVIEW_PACKAGE_LIBRARY_DIR, REVIEW_PACKAGE_MANIFEST } from '../../shared/reviewPackageTypes'
import type { AiAllow } from '../../shared/appSettingsTypes'
import { MSG_BUSY, MSG_NEWER, MSG_NO_LIBRARY, MSG_NOT_A_LIBRARY, MSG_OFF, MSG_OLDER, MSG_REVIEW_PACKAGE, MSG_UNFINISHED_SAVE, MSG_UNREADABLE, MSG_UPGRADE_BLOCKED, Refusal } from './messages'

export const SETTINGS_FILE = 'settings.json'
export const LIBRARY_DB_FILE = 'project.sqlite'
export const REVIEW_CACHE_DIR = 'review-packages'
export const BUSY_TIMEOUT_MS = 2000
// connection.ts CROP_GEOMETRY_VERSION - 1: the version a library stays at while some crops block the crop upgrade
const BLOCKED_UPGRADE_VERSION = 30

export interface ServerContext {
  userData: string
  libraryArg: string | null
}

export interface OpenLibrary {
  db: Database.Database
  root: string
  name: string
}

export interface AiSettings {
  enabled: boolean
  lastOpenedLibraryPath: string | null
  // AI-16 (Prompt 232): the picture permissions, each off unless exactly `true` (a missing key, a missing `aiAllow` or a broken file = all off)
  allow: AiAllow
  // Prompt 266 (SG-1): `Suggest changes (you accept each one in BlotStudio)`, settings.json `aiSuggestEnabled`; off unless exactly `true`
  suggest: boolean
}

export const NOTHING_ALLOWED: AiAllow = { images: false, original: false, overlays: false, profiles: false, figures: false }

// the same rule as appSettings' normalizeAiAllow (only exactly `true` is on), repeated here so the gate imports no settings module
function allowOf(value: unknown): AiAllow {
  const v = value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  return { images: v['images'] === true, original: v['original'] === true, overlays: v['overlays'] === true, profiles: v['profiles'] === true, figures: v['figures'] === true }
}

// settings.json as the app writes it (a BOM or a broken file reads as "off", never a crash)
export function readAiSettings(userData: string): AiSettings {
  let raw: string
  try {
    raw = fs.readFileSync(path.join(userData, SETTINGS_FILE), 'utf8')
  } catch {
    return { enabled: false, lastOpenedLibraryPath: null, allow: NOTHING_ALLOWED, suggest: false }
  }
  try {
    const value = JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw) as Record<string, unknown> | null
    if (!value || typeof value !== 'object') return { enabled: false, lastOpenedLibraryPath: null, allow: NOTHING_ALLOWED, suggest: false }
    const last = value['lastOpenedLibraryPath']
    return { enabled: value['aiAccessEnabled'] === true, lastOpenedLibraryPath: typeof last === 'string' && last.trim() ? last : null, allow: allowOf(value['aiAllow']), suggest: value['aiSuggestEnabled'] === true }
  } catch {
    return { enabled: false, lastOpenedLibraryPath: null, allow: NOTHING_ALLOWED, suggest: false }
  }
}

function realOrResolved(p: string): string {
  try {
    return fs.realpathSync.native(p)
  } catch {
    return path.resolve(p)
  }
}

function isInside(child: string, parent: string): boolean {
  const norm = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p)
  const rel = path.relative(norm(parent), norm(child))
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

// AI-6: refused by the marks the app itself uses for a review package
export function isReviewPackagePath(libraryPath: string, userData: string): boolean {
  if (/\.blotreview$/i.test(libraryPath)) return true
  const real = realOrResolved(libraryPath)
  if (isInside(real, realOrResolved(path.join(userData, REVIEW_CACHE_DIR)))) return true
  return path.basename(real).toLowerCase() === REVIEW_PACKAGE_LIBRARY_DIR && fs.existsSync(path.join(path.dirname(real), REVIEW_PACKAGE_MANIFEST))
}

export function resolveLibrary(ctx: ServerContext, settings: AiSettings): { root: string; name: string } {
  const given = ctx.libraryArg ?? settings.lastOpenedLibraryPath
  if (!given) throw new Refusal('no-library', MSG_NO_LIBRARY)
  if (isReviewPackagePath(given, ctx.userData)) throw new Refusal('review-package', MSG_REVIEW_PACKAGE)
  const root = path.resolve(given)
  let isLibrary: boolean
  try {
    isLibrary = fs.statSync(root).isDirectory() && fs.statSync(path.join(root, LIBRARY_DB_FILE)).isFile()
  } catch {
    isLibrary = false
  }
  if (!isLibrary) throw new Refusal('not-a-library', MSG_NOT_A_LIBRARY)
  return { root, name: path.basename(root) }
}

function sqliteCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' ? code : ''
}

function isBusy(error: unknown): boolean {
  const code = sqliteCode(error)
  return code === 'SQLITE_BUSY' || code.startsWith('SQLITE_BUSY_') || code === 'SQLITE_LOCKED' || code.startsWith('SQLITE_LOCKED_')
}

// AI-7: never `new Database(path)` with write access, never a journal-mode pragma, never a migration
function openReadOnly(root: string): Database.Database {
  return new Database(path.join(root, LIBRARY_DB_FILE), { readonly: true, fileMustExist: true, timeout: BUSY_TIMEOUT_MS })
}

function checkVersion(db: Database.Database): void {
  const version = Number(db.pragma('user_version', { simple: true }))
  const hasTables = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'filesystem_items'").get() !== undefined
  if (!hasTables) throw new Refusal('not-a-library', MSG_NOT_A_LIBRARY)
  if (version < SCHEMA_VERSION) {
    // Prompt 233 (AI-7 amended): the app ONLY leaves a library on v30 when its v31 crop upgrade is blocked (connection.ts stayOnV30). Every other old library is below v30, or is a v30
    // file this build's app never opened; the app's v32 step (the crop_antibodies table, made before the v31 step, IF NOT EXISTS) has run on a blocked one and not on those.
    const openedByThisApp = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'crop_antibodies'").get() !== undefined
    if (version === BLOCKED_UPGRADE_VERSION && openedByThisApp) throw new Refusal('upgrade-blocked', MSG_UPGRADE_BLOCKED)
    throw new Refusal('older-schema', MSG_OLDER)
  }
  if (version > SCHEMA_VERSION) throw new Refusal('newer-schema', MSG_NEWER)
}

// test-only (env BS_MCP_TEST_TOTAL_CHANGES=1): the handle's total_changes() before it closes, on stderr (stdout carries only MCP messages)
function reportTotalChanges(db: Database.Database): void {
  if (process.env['BS_MCP_TEST_TOTAL_CHANGES'] !== '1') return
  const row = db.prepare('SELECT total_changes() AS n').get() as { n: number }
  process.stderr.write(`bs-mcp-test total_changes=${row.n}\n`)
}

function attempt<T>(root: string, name: string, work: (lib: OpenLibrary) => T): T {
  const db = openReadOnly(root)
  try {
    checkVersion(db)
    return work({ db, root, name })
  } finally {
    reportTotalChanges(db)
    db.close()
  }
}

// One tool call's database work. Every refusal is a Refusal (its message goes to the assistant); nothing here can crash the server.
export function withLibrary<T>(ctx: ServerContext, work: (lib: OpenLibrary) => T): { value: T; libraryName: string } {
  const settings = readAiSettings(ctx.userData)
  if (!settings.enabled) throw new Refusal('off', MSG_OFF)
  const { root, name } = resolveLibrary(ctx, settings)
  for (let tries = 0; ; tries++) {
    try {
      return { value: attempt(root, name, work), libraryName: name }
    } catch (error) {
      if (error instanceof Refusal) throw error
      if (isBusy(error)) {
        if (tries === 0) continue // AI-8: one retry (the busy timeout already waited 2 s)
        throw new Refusal('busy', MSG_BUSY)
      }
      // a hot journal left by a crash: a read-only handle cannot roll it back
      if (sqliteCode(error) === 'SQLITE_READONLY_ROLLBACK' || sqliteCode(error) === 'SQLITE_READONLY_RECOVERY') throw new Refusal('unfinished-save', MSG_UNFINISHED_SAVE)
      process.stderr.write(`blotstudio-mcp: read failed (${sqliteCode(error) || (error instanceof Error ? error.name : 'error')})\n`)
      throw new Refusal('unreadable', MSG_UNREADABLE)
    }
  }
}

// Prompt 232 - the same gate for a tool whose work is asynchronous (the picture tools draw with sharp). `check` runs after the AI-2 switch and BEFORE the library is
// resolved or opened (AI-16: a permission that is off refuses at once); the settings it gets were read fresh for this call. The handle stays open, read-only,
// until the work has finished, and is closed in `finally` as for every call.
async function attemptAsync<T>(root: string, name: string, work: (lib: OpenLibrary) => Promise<T>): Promise<T> {
  const db = openReadOnly(root)
  try {
    checkVersion(db)
    return await work({ db, root, name })
  } finally {
    reportTotalChanges(db)
    db.close()
  }
}

export async function withLibraryAsync<T>(ctx: ServerContext, check: (settings: AiSettings) => void, work: (lib: OpenLibrary, settings: AiSettings) => Promise<T>): Promise<{ value: T; libraryName: string }> {
  const settings = readAiSettings(ctx.userData)
  if (!settings.enabled) throw new Refusal('off', MSG_OFF)
  check(settings)
  const { root, name } = resolveLibrary(ctx, settings)
  for (let tries = 0; ; tries++) {
    try {
      return { value: await attemptAsync(root, name, (lib) => work(lib, settings)), libraryName: name }
    } catch (error) {
      if (error instanceof Refusal) throw error
      if (isBusy(error)) {
        if (tries === 0) continue // AI-8: one retry (the busy timeout already waited 2 s)
        throw new Refusal('busy', MSG_BUSY)
      }
      if (sqliteCode(error) === 'SQLITE_READONLY_ROLLBACK' || sqliteCode(error) === 'SQLITE_READONLY_RECOVERY') throw new Refusal('unfinished-save', MSG_UNFINISHED_SAVE)
      if (sqliteCode(error) === '') throw error // not a database error (a decode or drawing failure): the caller reports it
      process.stderr.write(`blotstudio-mcp: read failed (${sqliteCode(error)})\n`)
      throw new Refusal('unreadable', MSG_UNREADABLE)
    }
  }
}
