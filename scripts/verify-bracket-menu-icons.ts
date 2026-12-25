// Prompt 308 (spec Rev 338 FE-1): every bracket entry of the Borders menu has a 16 px icon drawn with the figure's own bracket geometry.
//   1. pure: bracketIconGeometry uses borderLineFor + bracketTicksFor, so a positive value puts the ticks INTO the small cell on every edge (top: down,
//      bottom: up, left: right, right: left) and a negative one out of it; 0 shows the default direction (in); one line and two ticks per edge;
//   2. source: every bracket entry in the Borders menu (each element marked data-bracket-row) shows <BracketIcon ... /> before its word; the icon is
//      16 px, monochrome (currentColor) and hidden from assistive tech like the border presets; it takes the selection's painted edges and the value.
// Plain Node.   npm run verify -- --lane 308 --only bracket-menu-icons
import fs from 'node:fs'
import path from 'node:path'
import { BRACKET_ICON_LENGTH_PCT, bracketIconGeometry, type BracketEdge } from '../src/shared/bracketIcon'
import { borderLineFor, bracketTicksFor } from '../src/shared/figureLayout'

let failures = 0
const log: string[] = []
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const read = (rel: string): string => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8').replace(/\r\n/g, '\n')

log.push('1. the icon geometry is the figure\'s bracket geometry')
const EDGES: BracketEdge[] = ['top', 'left', 'bottom', 'right']
for (const value of [25, -25, 0]) {
  const g = bracketIconGeometry(EDGES, value)
  check(g.size === 16, `value ${value}: a 16 px icon`)
  check(g.lines.length === 4 && g.ticks.length === 8, `value ${value}: one line and two ticks per edge`)
  const inside = (x: number, y: number): boolean => x >= g.cell.x - 1e-9 && x <= g.cell.x + g.cell.width + 1e-9 && y >= g.cell.y - 1e-9 && y <= g.cell.y + g.cell.height + 1e-9
  const inward = g.ticks.every((t) => inside(t.x2, t.y2))
  const outward = g.ticks.every((t) => !inside(t.x2, t.y2))
  check(value < 0 ? outward : inward, `value ${value}: every tick runs ${value < 0 ? 'out of' : 'into'} the cell`)
  check([...g.lines, ...g.ticks].every((l) => [l.x1, l.y1, l.x2, l.y2].every((v) => v >= 0 && v <= 16)), `value ${value}: nothing is cut off (all inside 0..16)`)
  // the same functions as the figure: rebuild edge by edge
  const full = { lengthPct: BRACKET_ICON_LENGTH_PCT, dashed: false, color: '#000000', thickness: 1 }
  const borders = { top: full, left: full, bottom: full, right: full }
  const same = EDGES.every((edge, i) => {
    const line = borderLineFor(edge, g.cell, g.cell.y, g.cell.height, borders)
    const [t1, t2] = bracketTicksFor(edge, line, value < 0 ? -2.5 : 2.5)
    return JSON.stringify(g.lines[i]) === JSON.stringify(line) && JSON.stringify(g.ticks.slice(i * 2, i * 2 + 2)) === JSON.stringify([t1, t2])
  })
  check(same, `value ${value}: lines and ticks equal borderLineFor + bracketTicksFor (one source of truth)`)
}
// with all four sides painted, no tick lies on another side's line (each tick end stays clear of the cell's corners)
const all = bracketIconGeometry(EDGES, 10)
const corners = [[all.cell.x, all.cell.y], [all.cell.x + all.cell.width, all.cell.y], [all.cell.x, all.cell.y + all.cell.height], [all.cell.x + all.cell.width, all.cell.y + all.cell.height]]
check(all.ticks.every((t) => corners.every(([x, y]) => Math.hypot(t.x1 - x, t.y1 - y) > 0.5)), 'all four sides: every tick starts clear of the corners, so it reads as a bracket')
const top = bracketIconGeometry(['top'], 10)
check(top.lines.length === 1 && top.ticks.every((t) => t.y2 > t.y1), 'one side only: the top edge, ticks pointing down into the cell')
const right = bracketIconGeometry(['right'], -10)
check(right.ticks.every((t) => t.x2 > t.x1), 'a negative bracket on the right edge points right, out of the cell')

log.push('2. every bracket entry of the Borders menu has the icon')
const figure = read('src/renderer/src/components/figures/FigureGridCanvas.tsx')
const icons = read('src/renderer/src/components/figures/figureMenuIcons.tsx')
const start = figure.indexOf('className="bs-figure-grid-borders-menu"')
const end = figure.indexOf('</ToolbarPopover>', start)
const menu = start >= 0 && end > start ? figure.slice(start, end) : ''
check(menu.length > 0, 'the Borders menu source is found')
const entries = [...menu.matchAll(/data-bracket-row=[^>]*>([\s\S]*?)<\/div>/g)]
check(entries.length >= 1, `the menu has ${entries.length} bracket entr${entries.length === 1 ? 'y' : 'ies'}`)
const bracketWords = [...menu.matchAll(/>\s*(Bracket[^<{]*)</g)].map((m) => m[1].trim())
check(bracketWords.length === entries.length, `every bracket word in the menu sits in a bracket entry (${bracketWords.join(' / ')})`)
for (const [i, m] of entries.entries()) {
  const body = m[1]
  const iconAt = body.search(/<BracketIcon\b/)
  const wordAt = body.search(/\bBracket\b(?!Icon)/)
  check(iconAt >= 0 && wordAt > iconAt, `entry ${i + 1}: <BracketIcon /> before its word`)
  check(/<BracketIcon edges=\{bracketIconEdges\} value=\{currentBracketValue \?\? 0\}/.test(body), `entry ${i + 1}: the icon gets the selection's painted edges and the value`)
}
const comp = /export function BracketIcon[\s\S]*?\n}\n/.exec(icons)?.[0] ?? ''
check(/bracketIconGeometry\(/.test(comp), 'BracketIcon draws bracketIconGeometry')
check(/width=\{g\.size\} height=\{g\.size\}/.test(comp) && /aria-hidden="true"/.test(comp), 'BracketIcon is 16 px and hidden from assistive tech (its word names the entry)')
check(/stroke="currentColor"/.test(comp) && !/#[0-9a-fA-F]{3,6}/.test(comp), 'BracketIcon is monochrome (currentColor), so it greys with a disabled entry')

console.log(log.join('\n'))
if (failures === 0) console.log('verify-bracket-menu-icons: all checks passed')
else console.log(`verify-bracket-menu-icons: ${failures} check(s) FAILED`)
process.exit(failures === 0 ? 0 : 1)
