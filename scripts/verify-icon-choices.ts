// Prompt 287 (wave 281, K-21 / K-5..K-20, D-6) - the icons the user picked are the ones the app draws, and no icon-only button is nameless. Plain node, reads the source.
//   1. for every `I-n: <number>` line under `## Choices` in wave-281/ICON_DECISIONS.md, src/renderer/src/components/pickedIcons.tsx holds an entry with that option and
//      its icon(s), each icon is drawn by the module, and each is used by a renderer component (`<PickedIcon name=...>`);
//   2. every icon-only <button> in the renderer (its content has no words: an svg, an icon component or a glyph such as ▾ ↺ ×) has an accessible name
//      (aria-label, aria-labelledby or title); a button drawn with a picked icon and no words has BOTH aria-label and a native title (D-6: the tooltip says the same words).
//   npm run verify -- --lane 287 --only icon-choices
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, relative } from 'node:path'

const PROJECT = join(__dirname, '..', '..')
const ROOT = join(PROJECT, 'src', 'renderer', 'src')
let failures = 0
const log: string[] = []
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
function walk(dir: string, ext: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) walk(p, ext, out)
    else if (p.endsWith(ext)) out.push(p)
  }
  return out
}
const rel = (p: string): string => relative(ROOT, p).replace(/\\/g, '/')

// ---- 1. the decisions against the icon module
const decisionsFile = join(PROJECT, 'wave-281', 'ICON_DECISIONS.md')
const moduleFile = join(ROOT, 'components', 'pickedIcons.tsx')
check(existsSync(decisionsFile) && existsSync(moduleFile), 'ICON_DECISIONS.md and pickedIcons.tsx exist')
const decisions = readFileSync(decisionsFile, 'utf8')
const choices = decisions.slice(decisions.indexOf('## Choices'))
const picked = [...choices.matchAll(/^(I-\d+):\s*(\d+)\s*$/gm)].map((m) => ({ id: m[1], option: Number(m[2]) }))
check(picked.length > 0 && /^SUBMITTED\s*$/m.test(choices), `the Choices list has numbered picks and SUBMITTED (${picked.length} picks)`)
const mod = readFileSync(moduleFile, 'utf8')
const icons = new Set([...mod.matchAll(/^ {2}(\w+): \(\) =>/gm)].map((m) => m[1]))
const table = new Map([...mod.matchAll(/'(I-\d+)': \{ option: (\d+), icons: \[([^\]]*)\] \}/g)].map((m) => [m[1], { option: Number(m[2]), icons: [...m[3].matchAll(/'(\w+)'/g)].map((x) => x[1]) }]))
// TB2-2 (Prompt 320, spec Rev 343): the top bar's `Cite` is a WORD now (the contract), so the I-22 quotation-marks icon is still drawn by the module but no longer used
const RETIRED_ICONS = new Set(['cite'])
const renderer = walk(ROOT, '.tsx').filter((f) => f !== moduleFile).map((f) => readFileSync(f, 'utf8')).join('\n')
for (const { id, option } of picked) {
  const entry = table.get(id)
  check(entry !== undefined && entry.option === option, `${id}: the module records option ${option} (${entry ? `option ${entry.option}` : 'no entry'})`)
  for (const name of entry?.icons ?? []) {
    check(icons.has(name), `${id}: the icon \`${name}\` is drawn by the module`)
    const used = new RegExp(`<PickedIcon name=(?:"${name}"|\\{[^}]*'${name}'[^}]*\\})`).test(renderer)
    check(used || RETIRED_ICONS.has(name), `${id}: \`${name}\` is used by a renderer component`)
  }
}

// ---- 1b. Prompt 291: the user's spacing drawing (S-1), `+ Column` = `Add column right` (S-2), the strip's browse button (S-3)
const figureSrc = readFileSync(join(ROOT, 'components', 'figures', 'FigureGridCanvas.tsx'), 'utf8')
const menuIconSrc = readFileSync(join(ROOT, 'components', 'figures', 'figureMenuIcons.tsx'), 'utf8')
for (const [words, name] of [['Column width', 'columnWidth'], ['Row height', 'rowHeight'], ['Row spacing', 'rowSpacing'], ['Column spacing', 'columnSpacing']] as const) {
  check(icons.has(name) && mod.includes(`'${words}': '${name}'`), `S-1: ${words} has its own icon \`${name}\` in the module`)
  // Prompt 293 (H-2): the icon, then its word right of it (Width / Height / Row spacing / Column spacing); the steppers keep their own names
  const word = words === 'Column width' ? 'Width' : words === 'Row height' ? 'Height' : words
  // Prompt 308 (FE-3): Row spacing / Column spacing may carry their `(selected rows)` / `(selected columns)` scope as one JSX expression after the word
  const label = new RegExp(`data-icon-label="\\w+">\\s*<PickedIcon name="${name}" />\\s*</span>\\s*<span[^>]*cellsize-word[^>]*>${word}(?:\\{[^{}]*\\})?</span>`).test(figureSrc)
  check(label, `S-1 / H-2: the ${words} icon in Cell size has its word \`${word}\` right of it`)
}
check(/rowSpacing: \(\) => <PickedIcon name="rowSpacing" \/>/.test(menuIconSrc), 'S-1: the cell right-click `Row spacing override` icon is the new row spacing icon')
check(table.get('I-20')?.icons.join() === table.get('I-17')?.icons.join() && table.get('I-17')?.icons.join() === 'insertColumnRight', 'S-2: I-20 (+ Column) draws the same icon as I-17 (Add column right)')
check(/data-toolbar="add-column"[^>]*>\s*<PickedIcon name="insertColumnRight" \/>/.test(figureSrc) && !icons.has('addColumn'), 'S-2: the toolbar + Column button uses it (no plus icon is left)')
const stripSrc = readFileSync(join(ROOT, 'components', 'fileNav', 'ImportStrip.tsx'), 'utf8')
check(table.get('I-1')?.icons.join() === 'openOutside' && /aria-label="Browse for a folder to show here">\s*<PickedIcon name="openOutside" \/>/.test(stripSrc), 'S-3 (I-1): the diagonal-arrow icon is the `Browse for a folder to show here` button')
check(!stripSrc.includes('Show this folder in File Explorer') && !stripSrc.includes('folder-arrow'), 'S-3: the strip has no `Show this folder in File Explorer` button and no old folder-arrow browse button')

// ---- 2. icon-only buttons have an accessible name
interface Btn { file: string; line: number; tag: string; body: string }
const buttons: Btn[] = []
for (const file of walk(ROOT, '.tsx')) {
  const s = readFileSync(file, 'utf8')
  for (const m of s.matchAll(/<button\b/g)) {
    const i = m.index ?? 0
    let depth = 0
    let j = i
    for (; j < s.length; j++) {
      const c = s[j]
      if (c === '{') depth++
      else if (c === '}') depth--
      else if (c === '>' && depth === 0) break
    }
    if (s[j - 1] === '/') continue // <button ... /> has no content (never in this app)
    const end = s.indexOf('</button>', j)
    buttons.push({ file: rel(file), line: s.slice(0, i).split('\n').length, tag: s.slice(i, j + 1), body: end > 0 ? s.slice(j + 1, end) : '' })
  }
}
// The words a button's content shows: literal text between tags, and string literals inside {expressions} (`{on ? 'Unlock' : 'Lock'}`). A bare identifier ({label},
// {children}) or a call is counted as words (it usually is a label), so only content that is certainly wordless is judged icon-only.
function contentWords(body: string): { words: boolean; content: boolean } {
  const src = body.replace(/\{\/\*[^]*?\*\/\}/g, '')
  let words = false
  let content = false
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (c === '<' && /[A-Za-z/>]/.test(src[i + 1] ?? '')) {
      // a tag: skip to its closing >, braces balanced
      let depth = 0
      let j = i + 1
      for (; j < src.length; j++) {
        if (src[j] === '{') depth++
        else if (src[j] === '}') depth--
        else if (src[j] === '>' && depth === 0) break
      }
      const tag = src.slice(i, j + 1)
      if (/^<(svg|[A-Z]\w*)/.test(tag)) content = true
      if (/^<[A-Z]/.test(tag) && /\b(label|text|children)=["'{]/.test(tag)) words = true // a label component (`<CopiedLabel label="Copy hash" />`)
      i = j + 1
      continue
    }
    if (c === '{') {
      let depth = 1
      let j = i + 1
      for (; j < src.length && depth > 0; j++) {
        if (src[j] === '{') depth++
        else if (src[j] === '}') depth--
      }
      const expr = src.slice(i + 1, j - 1)
      if (/<(svg|[A-Z]\w*)/.test(expr)) content = true
      const strings = [...expr.matchAll(/'([^']*)'|"([^"]*)"|`([^`]*)`/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? '')
      if (strings.some((t) => /[A-Za-z0-9]/.test(t.replace(/\$\{[^}]*\}/g, '')))) words = true
      if (strings.some((t) => t.trim() !== '')) content = true
      // an expression that is not just JSX / string literals / a condition picking between them is assumed to be words
      const stripped = expr.replace(/'[^']*'|"[^"]*"|`[^`]*`/g, '').replace(/<[^]*>/g, '')
      if (/[A-Za-z_]/.test(stripped) && !stripped.includes('?')) words = true // a variable or a call (`{label}`, `{MESSAGE(n)}`); a condition picking glyphs is not
      i = j
      continue
    }
    if (/[A-Za-z0-9]/.test(c)) words = true
    else if (!/\s/.test(c)) content = true
    i++
  }
  return { words, content }
}
let iconOnly = 0
let pickedOnly = 0
for (const b of buttons) {
  const { words, content } = contentWords(b.body)
  if (words || !content) continue
  iconOnly++
  const named = /\baria-label=|\baria-labelledby=|\btitle=/.test(b.tag)
  check(named, `${b.file}:${b.line} icon-only button has an accessible name (aria-label or title)`)
  if (/<PickedIcon\b/.test(b.body)) {
    pickedOnly++
    check(/\baria-label=/.test(b.tag) && /\btitle=/.test(b.tag), `${b.file}:${b.line} picked-icon button has both its words as aria-label and a native title tooltip`)
  }
}
check(buttons.length >= 300 && iconOnly >= 40, `the scan found the renderer's buttons (${buttons.length}) and its icon-only ones (${iconOnly}, ${pickedOnly} with a picked icon)`)

const fails = log.filter((l) => l.includes('FAIL'))
console.log(fails.length ? fails.join('\n') : `  ok   ${log.length} checks`)
console.log(failures === 0 ? 'verify-icon-choices: all checks passed' : `verify-icon-choices: ${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
