// §8.9.7 — "Copy table" copies the WHOLE table INCLUDING the header row; Ctrl/Cmd+C on selected rows stays rows-only.
// Checked for every variant of the table. Plain node, no DB/Electron.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-quant-table-copy.js
import type { QuantResultRow } from '../src/shared/quantificationTypes'
import { buildQuantColumns, rowsToTsv, tableToTsv } from '../src/shared/quantTable'
import { NORM_REASONS } from '../src/shared/quantNormalisation'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

const signal = (n: number, channel: string | null, bsv: number | null, extra: Partial<QuantResultRow> = {}): QuantResultRow => ({
  regionId: `s${n}${channel ?? ''}`, entryLabel: String(n), role: 'signal', channelLabel: channel, pixelCount: 1200,
  rawIntegratedDensity: 123456.789, meanPerPixel: 100.5, backgroundSubtractedValue: bsv, ...extra
})
const background = (channel: string | null): QuantResultRow => ({
  regionId: `bg${channel ?? ''}`, entryLabel: channel ? `BG (${channel})` : 'BG', role: 'background', channelLabel: channel, pixelCount: 900,
  rawIntegratedDensity: 90000, meanPerPixel: 100, backgroundSubtractedValue: 0
})

// Every variant of the table the app can show.
const variants: Array<{ name: string; rows: QuantResultRow[]; headers: string[] }> = [
  {
    name: 'plain RGB / standalone image, no control',
    rows: [signal(1, null, 120000.25), signal(2, null, 40000), background(null)],
    headers: ['Entry', 'Group', 'Type', 'Area', 'Raw Integrated Density', 'Background Subtracted Value', 'Scaled BS (0-1)']
  },
  {
    name: 'one channel of a multi-channel set, no control',
    rows: [signal(1, 'C1', 120000.25), signal(2, 'C1', null), background('C1')],
    headers: ['Entry', 'Group', 'Type', 'Channel', 'Area', 'Raw Integrated Density', 'Background Subtracted Value', 'Scaled BS (0-1)']
  },
  {
    name: 'a TARGET channel whose set has a loading control (Control value + Normalised)',
    rows: [
      signal(1, 'C1', 120000, { normalisation: { controlValue: 60000, normalised: 2, reason: null } }),
      signal(2, 'C1', 40000, { normalisation: { controlValue: null, normalised: null, reason: NORM_REASONS.noControlLane } }),
      { ...background('C1'), normalisation: { controlValue: null, normalised: null, reason: NORM_REASONS.background } }
    ],
    headers: ['Entry', 'Group', 'Type', 'Channel', 'Area', 'Raw Integrated Density', 'Background Subtracted Value', 'Scaled BS (0-1)', 'Control value', 'Normalised', 'Scaled Normalised (0-1)']
  },
  {
    name: 'the CONTROL channel itself',
    rows: [
      signal(1, 'C2 (LC)', 60000, { normalisation: { controlValue: null, normalised: null, reason: NORM_REASONS.isControl } }),
      { ...background('C2 (LC)'), normalisation: { controlValue: null, normalised: null, reason: NORM_REASONS.background } }
    ],
    headers: ['Entry', 'Group', 'Type', 'Channel', 'Area', 'Raw Integrated Density', 'Background Subtracted Value', 'Scaled BS (0-1)', 'Control value', 'Normalised', 'Scaled Normalised (0-1)']
  }
]

for (const variant of variants) {
  const columns = buildQuantColumns(variant.rows)
  assert(JSON.stringify(columns.map((c) => c.header)) === JSON.stringify(variant.headers), `${variant.name}: the visible column titles are ${variant.headers.join(' | ')} (got ${columns.map((c) => c.header).join(' | ')})`)

  const tsv = tableToTsv(variant.rows)
  const lines = tsv.split('\n')
  assert(lines[0] === variant.headers.join('\t'), `${variant.name}: Copy table's FIRST line is the header row, tab-separated: ${JSON.stringify(lines[0])}`)
  assert(lines.length === variant.rows.length + 1, `${variant.name}: header + every row (${lines.length} lines for ${variant.rows.length} rows)`)
  for (const [index, line] of lines.entries()) {
    assert(line.split('\t').length === variant.headers.length, `${variant.name}: line ${index} has ${variant.headers.length} columns (header and data agree)`)
  }
  // numbers unformatted (no thousands separators / rounding); nulls are empty cells, never an em dash
  assert(!tsv.includes('—') && !/\d,\d{3}/.test(tsv), `${variant.name}: no formatting leaks into the copy`)
  assert(lines[1].includes('123456.789'), `${variant.name}: numbers are full precision`)

  // Ctrl/Cmd+C on selected rows: rows only, never a header
  const selected = rowsToTsv(columns, [variant.rows[0]], false)
  assert(selected.split('\n').length === 1 && selected !== lines[0] && !selected.startsWith('Entry'), `${variant.name}: copying selected rows stays rows-only (no header)`)
  assert(selected === lines[1], `${variant.name}: selected-row copy equals the table's data line`)
  console.log(`ok: ${variant.name}`)
}

// specifics worth pinning
{
  const target = variants[2]
  const lines = tableToTsv(target.rows).split('\n')
  assert(lines[1].endsWith('\t60000\t2\t') && lines[2].endsWith('\t\t\t\t'), 'Control value / Normalised copy as raw numbers, blank when not computable (the rows here carry no scaled values, so those columns copy blank)')
  assert(tableToTsv([]) === buildQuantColumns([]).map((c) => c.header).join('\t'), 'an empty table still copies just its header (the button is disabled with no rows anyway)')
}

console.log('verify-quant-table-copy: all checks passed (Copy table already included the header row in every variant)')
