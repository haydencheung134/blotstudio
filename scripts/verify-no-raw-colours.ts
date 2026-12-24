// Prompt 277 (spec Rev 328 SURF-2, SURF-4) - renderer CSS holds no raw colour: no hex, rgb() / rgba(), hsl() or the named white / black outside tokens.css and themes.ts, except the
// allow-list (the colour picker's swatches and the display histogram's data colours, TH-3; a line marked `raw-colour-ok: <why>` in a comment, for figure / image / channel colours).
// And the shadows: every box-shadow layer that casts a shadow (a blur) is --bs-shadow-raised or --bs-shadow-lift; rings and inset bars (no blur) are not shadows. Plain node.
//   npm run verify -- --lane 277 --only no-raw-colours
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { THEME_TOKEN_NAMES } from '../src/shared/themes'

let failures = 0
const log: string[] = []
function check(cond: boolean, label: string): void {
  if (!cond) {
    failures++
    log.push(`  FAIL ${label}`)
  }
}

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (p.endsWith('.css')) out.push(p)
  }
  return out
}

// whole files that ARE colour data (never themed, TH-3)
const ALLOW_FILES = ['tokens.css', 'ColorPicker.css', 'DisplayHistogram.css']
const RAW = /#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/gi
const NAMED = /(?:^|[\s:,(])(white|black)(?=[\s;,)!]|$)/gi
const SHADOW_OK = /^(none|var\(--bs-(shadow-raised|shadow-lift|panel-shadow)\))$/

// split on commas that are not inside brackets
function layers(value: string): string[] {
  const out: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of value) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) {
      out.push(cur.trim())
      cur = ''
    } else cur += ch
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}

let files = 0
let raw = 0
let shadows = 0
for (const f of walk('src/renderer/src')) {
  const name = relative('src/renderer/src', f).replace(/\\/g, '/')
  if (ALLOW_FILES.some((a) => f.endsWith(a))) continue
  files++
  const text = readFileSync(f, 'utf8')
  const lines = text.split(/\r?\n/)
  // blank out comments (keeping line breaks), remembering the lines a `raw-colour-ok` comment covers (its own and the next)
  const okLines = new Set<number>()
  const code = text.replace(/\/\*[\s\S]*?\*\//g, (c, offset: number) => {
    const startLine = text.slice(0, offset).split('\n').length - 1
    const endLine = startLine + c.split('\n').length - 1
    if (/raw-colour-ok:/.test(c)) for (let l = startLine; l <= endLine + 1; l++) okLines.add(l)
    return c.replace(/[^\n]/g, ' ')
  })
  const codeLines = code.split('\n')
  codeLines.forEach((line, i) => {
    const hits = [...(line.match(RAW) ?? []), ...[...line.replace(/white-space/g, '').matchAll(NAMED)].map((m) => m[1])]
    if (hits.length === 0) return
    raw += hits.length
    check(okLines.has(i), `${name}:${i + 1} holds a raw colour (${hits.join(', ')}): ${lines[i].trim().slice(0, 120)}`)
  })
  for (const m of code.matchAll(/box-shadow\s*:\s*([^;}]+)/g)) {
    shadows++
    const value = m[1].replace(/!important/, '').trim()
    if (SHADOW_OK.test(value)) continue
    for (const layer of layers(value)) {
      if (SHADOW_OK.test(layer) || /^inset\b/.test(layer) || /^transparent$/.test(layer)) continue
      const lengths = layer.split(/\s+/).filter((t) => /^-?\d*\.?\d+(px)?$/.test(t))
      const blur = lengths[2] ? parseFloat(lengths[2]) : 0
      const line = code.slice(0, m.index).split('\n').length
      check(blur === 0, `${name}:${line} casts a shadow that is not a shadow token (SURF-4): ${layer}`)
    }
  }
}

// the shadow tokens exist in every theme and the old name is an alias of the raised one
check((THEME_TOKEN_NAMES as readonly string[]).includes('shadow-raised') && (THEME_TOKEN_NAMES as readonly string[]).includes('shadow-lift'), 'the themes define --bs-shadow-raised and --bs-shadow-lift')
const tokensCss = readFileSync('src/renderer/src/styles/tokens.css', 'utf8')
check(/--bs-panel-shadow:\s*var\(--bs-shadow-raised\)/.test(tokensCss), '--bs-panel-shadow is an alias of --bs-shadow-raised')
check(files > 50, `the renderer CSS was found (${files} files)`)

console.log(log.join('\n'))
console.log(failures === 0 ? `verify-no-raw-colours: all checks passed (${files} CSS files, ${raw} allow-listed raw colours, ${shadows} box-shadows)` : `verify-no-raw-colours: ${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
