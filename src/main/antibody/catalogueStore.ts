// Prompt 191 (AB-4) - the antibody catalogue FILE: app-level (every library shares it), in the app's data folder, so it works with no library open. A JSON file written whole
// (temp file + rename, so a crash never leaves half a catalogue); read once and cached until it is written again. A missing or unreadable file is an empty catalogue.
import fs from 'node:fs'
import path from 'node:path'
import { mergeCatalogue, parseCatalogueCsv, CATALOGUE_MAX_BYTES } from '../../shared/antibodyCatalogue'
import type { CatalogueEntry, CatalogueImportResult } from '../../shared/antibodyTypes'

export const CATALOGUE_FILE_NAME = 'antibody-catalogue.json'

const cache = new Map<string, CatalogueEntry[]>()
const fileOf = (dir: string): string => path.join(dir, CATALOGUE_FILE_NAME)

export function loadCatalogue(dir: string): CatalogueEntry[] {
  const hit = cache.get(dir)
  if (hit) return hit
  let entries: CatalogueEntry[] = []
  try {
    const raw = JSON.parse(fs.readFileSync(fileOf(dir), 'utf8')) as { entries?: unknown }
    if (Array.isArray(raw.entries)) {
      entries = raw.entries
        .filter((e): e is Record<string, unknown> => typeof e === 'object' && e !== null)
        .map((e) => ({ antibody: String(e.antibody ?? ''), productCode: String(e.productCode ?? ''), supplier: String(e.supplier ?? '') }))
        .filter((e) => e.antibody !== '')
    }
  } catch {
    entries = []
  }
  cache.set(dir, entries)
  return entries
}

export function saveCatalogue(dir: string, entries: readonly CatalogueEntry[]): void {
  fs.mkdirSync(dir, { recursive: true })
  const target = fileOf(dir)
  if (entries.length === 0) {
    fs.rmSync(target, { force: true })
  } else {
    const tmp = `${target}.tmp`
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, entries }, null, 1), 'utf8')
    fs.renameSync(tmp, target)
  }
  cache.set(dir, [...entries])
}

export function forgetCatalogueCache(): void {
  cache.clear()
}

// the whole `Import list (CSV)` after the user picked `filePath`: read, parse, and ONLY on success write (a refused file changes nothing)
export function importCatalogueFile(dir: string, filePath: string, mode: 'add' | 'replace'): CatalogueImportResult {
  const before = loadCatalogue(dir)
  let text: string
  try {
    if (fs.statSync(filePath).size > CATALOGUE_MAX_BYTES) return { ok: false, message: 'The file is larger than 8 MB, which is more than a catalogue list needs.', count: before.length }
    text = fs.readFileSync(filePath, 'utf8')
  } catch {
    return { ok: false, message: 'The file could not be read.', count: before.length }
  }
  const parsed = parseCatalogueCsv(text)
  if (!parsed.ok) return { ok: false, message: parsed.message, count: before.length }
  const next = mode === 'replace' ? parsed.entries : mergeCatalogue(before, parsed.entries)
  try {
    saveCatalogue(dir, next)
  } catch {
    return { ok: false, message: 'The catalogue could not be saved in the app data folder.', count: before.length }
  }
  return { ok: true, count: next.length, added: mode === 'replace' ? next.length : next.length - before.length }
}
