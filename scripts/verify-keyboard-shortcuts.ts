// Prompt 203 (KB-4, Rev 298) - the keyboard shortcut table (src/shared/keyboardShortcuts.ts), checked as data and as source. Plain Node, no Electron.
// (1) no key repeats within one place; every place has at least one row; (2) every Ctrl or Alt key named in the table appears in a key handler's source (a static scan of
// src/renderer/src and src/shared: the literal `'z'`, `'='`, `Digit2` ... ; an Alt+drag is `altKey`); (3) Settings draws the table (the section title and the shared list).
//   npm run verify -- --only keyboard-shortcuts
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { KEYBOARD_SHORTCUTS, SHORTCUT_PLACES } from '../src/shared/keyboardShortcuts'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) return sourceFiles(full)
    return /\.(ts|tsx)$/.test(name) && !/\.d\.ts$/.test(name) ? [full] : []
  })
}
const handlers = [...sourceFiles('src/renderer/src'), ...sourceFiles('src/shared')].map((file) => readFileSync(file, 'utf8')).join('\n')

// (1) one key, one meaning, per place
const seen = new Set<string>()
for (const shortcut of KEYBOARD_SHORTCUTS) {
  const id = `${shortcut.place}|${shortcut.keys}`
  assert(!seen.has(id), `a key repeats in one place: ${id}`)
  seen.add(id)
  assert(shortcut.does.length > 0, `${id} says what it does`)
}
for (const place of SHORTCUT_PLACES) {
  assert(KEYBOARD_SHORTCUTS.some((shortcut) => shortcut.place === place.id), `the place ${place.label} has at least one row`)
}
console.log(`ok: ${KEYBOARD_SHORTCUTS.length} rows, no key repeats in one place, all ${SHORTCUT_PLACES.length} places have rows`)

// (2) every Ctrl / Alt key is handled somewhere
const checked: string[] = []
for (const shortcut of KEYBOARD_SHORTCUTS) {
  const parts = shortcut.keys.split('+')
  if (!parts.includes('Ctrl') && !parts.includes('Alt')) continue
  const last = parts[parts.length - 1]
  if (last === 'drag') {
    assert(handlers.includes('e.altKey'), `${shortcut.keys} (${shortcut.place}): no handler reads altKey`)
    checked.push(`${shortcut.keys} altKey`)
    continue
  }
  const literals = /^\d$/.test(last) ? [`'${last}'`, `Digit${last}`] : [`'${last.toLowerCase()}'`, `'${last}'`]
  assert(literals.some((literal) => handlers.includes(literal)), `${shortcut.keys} (${shortcut.place}): no key handler has ${literals.join(' or ')}`)
  checked.push(`${shortcut.keys} ${literals[0]}`)
}
console.log(`ok: every Ctrl or Alt key in the table has a handler (${checked.length} checked)`)

// (3) Settings draws the table
const settings = ['SettingsModal.tsx', 'settings/ShortcutSettings.tsx'].map((f) => readFileSync(`src/renderer/src/components/${f}`, 'utf8')).join('\n') // Prompt 343: each page has its own file
// Prompt 250 (SP-1): the section is a page, its title in the one page table
assert(settings.includes('<SettingsSection page="shortcuts">') && readFileSync('src/shared/settingsPages.ts', 'utf8').includes("title: 'Keyboard shortcuts'") && settings.includes('KEYBOARD_SHORTCUTS') && settings.includes('SHORTCUT_PLACES'), 'Settings has the Keyboard shortcuts section drawn from the shared table')
assert(/Alt\+1/.test(KEYBOARD_SHORTCUTS.map((s) => s.keys).join(' ')), 'the table names Alt+1')
console.log('ok: Settings > Keyboard shortcuts draws the shared table')
console.log('verify-keyboard-shortcuts: all checks passed')
