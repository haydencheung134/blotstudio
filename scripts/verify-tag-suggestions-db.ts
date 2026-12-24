// §8.3.8.1 — the suggestion query: wildcard-escaped, exact/prefix first. Runs under Electron like the
// other DB-backed verify-*.ts scripts.
import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { tagSuggestions } from '../src/main/db/annotationRepository'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

function run(): void {
  const root = mkdtempSync(join(tmpdir(), 'bs-tags-'))
  const db = openOrCreateProjectDatabase(root)
  try {
    const names = ['actin', 'beta-actin', 'ACTN', 'my_actin', '50%', 'a_b', 'axb', 'GAPDH']
    names.forEach((name, index) => db.prepare('INSERT INTO tags (id, name) VALUES (?, ?)').run(`t${index}`, name))
    const names_of = (query: string): string[] => tagSuggestions(db, query).map((row) => row.name)

    const act = names_of('act')
    assert(act[0] === 'actin' && act.includes('beta-actin') && act.includes('my_actin'), `prefix/substring: ${act}`)
    assert(act.indexOf('beta-actin') > act.indexOf('actin'), 'prefix matches sort before substring matches')
    assert(names_of('ACTIN')[0] === 'actin', 'case-insensitive; exact match first')
    assert(names_of('a_b').join(',') === 'a_b', `underscore is literal, not a wildcard: ${names_of('a_b')}`)
    assert(names_of('%').join(',') === '50%', `percent is literal: ${names_of('%')}`)
    assert(names_of('   ').length === 0, 'blank query returns nothing')
    console.log('verify-tag-suggestions-db: all checks passed')
  } finally {
    db.close()
    rmSync(root, { recursive: true, force: true })
  }
}

void app.whenReady().then(run).then(
  () => app.quit(),
  (error) => {
    console.error(error)
    app.exit(1)
  }
)
