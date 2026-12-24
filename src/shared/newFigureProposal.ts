// Prompt 306 (spec Rev 338 AF-1..AF-3) - converting the picture of an old figure into a BlotStudio figure with an AI assistant. The assistant SUGGESTS one whole figure
// (`suggest_figure`, kind `new_figure`); nothing changes until the user accepts it in BlotStudio's Suggestions window. Pure: the shape of the proposal, its limits, the
// check the MCP server runs (as the app checks a human edit; one bad item refuses the whole call, naming it) and the texts of the help page. No DB, no Electron.
// Rows and columns are numbered from 1 (as get_figure_layout numbers them). A rect is in the image's ORIENTED pixels (as BlotStudio shows it; crops are stored so).
import { FIGURE_SYMBOL_IDS, figureSymbolChar } from './figureSymbols'
import { SUGGEST_FIELD_MAX, SUGGEST_REASON_MAX } from './aiSuggestionTypes'

export const SUGGEST_FIGURE_TOOL_NAME = 'suggest_figure'
export const NEW_FIGURE_KIND = 'new_figure'

// AF-1 limits
export const FIGURE_MAX_ROWS = 40
export const FIGURE_MAX_COLS = 40
export const FIGURE_MAX_PANELS = 60
export const FIGURE_TEXT_MAX = SUGGEST_FIELD_MAX
export const FIGURE_SAMPLE_KEY_MAX = 40
// DEFAULTED: sizes in figure px (the figure's own units, as get_figure_layout gives them)
export const FIGURE_SIZE_MIN = 4
export const FIGURE_SIZE_MAX = 2000
export const FIGURE_BRACKET_MAX = 50 // px, the bracket ticks at the ends of a border (positive = into the cell)
export const FIGURE_CROP_MIN_PX = 2

export type ProposalEdge = 'top' | 'right' | 'bottom' | 'left'
export const PROPOSAL_EDGES: readonly ProposalEdge[] = ['top', 'right', 'bottom', 'left']
export type ProposalAlign = 'left' | 'center' | 'right'

export interface ProposalRun {
  text: string
  bold?: boolean
  italic?: boolean
  sub?: boolean
  super?: boolean
  colour?: string // #rrggbb
}

export interface ProposalCell {
  row: number
  col: number
  text?: string
  runs?: ProposalRun[]
  align?: ProposalAlign
  rotation?: number // degrees, -180..180
  symbol?: string // an FE-5 symbol id
}

export interface ProposalMerge {
  row: number
  col: number
  rowSpan: number
  colSpan: number
}

export interface ProposalBorder {
  row: number
  col: number
  edges: ProposalEdge[]
  bracket?: number
}

export interface ProposalRect {
  x: number
  y: number
  width: number
  height: number
}

export type ProposalSource = { cropId: string } | { imageId: string; rect: ProposalRect }

export interface ProposalPanel {
  row: number
  col: number
  rowSpan?: number
  colSpan?: number
  cropName: string
  protein?: string
  source: ProposalSource
}

export interface ProposalSampleKeyEntry {
  code: string
  description: string
}

// the stored value of a `new_figure` suggestion (normalised: texts trimmed, optional lists present)
export interface NewFigureProposal {
  name: string
  imageId: string
  rows: number
  cols: number
  colWidths?: number[]
  rowHeights?: Array<number | null>
  cells: ProposalCell[]
  merges: ProposalMerge[]
  borders: ProposalBorder[]
  panels: ProposalPanel[]
  sampleKey?: ProposalSampleKeyEntry[]
}

// what the check needs to know about the library (the server answers from its read-only handle)
export interface ProposalLookup {
  image(id: string): { width: number; height: number; inImageSet: boolean } | null // live images only
  crop(id: string): { locked: boolean } | null // live crops only
}

// AF-3 texts (the contract's wording)
export const CONVERT_HELP_TITLE = 'Convert an old figure with AI'
export const CONVERT_MENU_LABEL = 'Convert to figure with AI…'
export const COPY_REQUEST_LABEL = 'Copy request'
export const convertRequestText = (imageName: string): string => `Convert the image "${imageName}" in BlotStudio into a BlotStudio figure.`
export const CONVERT_NAME_PLACEHOLDER = '<name>'
export function convertHelpSteps(imageName: string | null): string[] {
  return [
    '1. Import the picture of your old figure.',
    `2. In your AI assistant (connected in Settings > AI assistants, with Pictures allowed), ask: ${convertRequestText(imageName ?? CONVERT_NAME_PLACEHOLDER)}`,
    '3. Open Suggestions and accept the new figure. Check every label: AI can misread text.'
  ]
}

// AF-2 card texts
export const newFigureSizeText = (rows: number, cols: number): string => `${rows} × ${cols}`
export const newFigurePanelsText = (n: number): string => `${n} ${n === 1 ? 'panel' : 'panels'}`
export const MSG_PICTURE_CHANGED = 'The picture changed since it was suggested'

// ---------------------------------------------------------------- the check
class Bad extends Error {}
const fail = (message: string): never => {
  throw new Bad(message)
}

const at = (row: number, col: number): string => `R${row}C${col}`

function obj(v: unknown, what: string): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) fail(`${what} must be an object.`)
  return v as Record<string, unknown>
}

function onlyKeys(o: Record<string, unknown>, allowed: readonly string[], what: string): void {
  const extra = Object.keys(o).find((k) => !allowed.includes(k))
  if (extra) fail(`${what} has no field "${extra.slice(0, 40)}" (allowed: ${allowed.join(', ')}).`)
}

function int(v: unknown, what: string, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isInteger(v)) fail(`${what} must be a whole number.`)
  const n = v as number
  if (n < min || n > max) fail(`${what} must be from ${min} to ${max} (it is ${n}).`)
  return n
}

function num(v: unknown, what: string, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) fail(`${what} must be a number.`)
  const n = v as number
  if (n < min || n > max) fail(`${what} must be from ${min} to ${max} (it is ${n}).`)
  return n
}

function text(v: unknown, what: string, required: boolean, max = FIGURE_TEXT_MAX): string {
  if (typeof v !== 'string') fail(`${what} must be a text.`)
  const t = (v as string).trim()
  if (required && t === '') fail(`${what} cannot be empty.`)
  if (t.length > max) fail(`${what} is longer than ${max} characters.`)
  return t
}

function bool(v: unknown, what: string): boolean | undefined {
  if (v === undefined) return undefined
  if (typeof v !== 'boolean') fail(`${what} must be true or false.`)
  return v as boolean
}

function list(v: unknown, what: string, max: number): unknown[] {
  if (v === undefined) return []
  if (!Array.isArray(v)) fail(`${what} must be a list.`)
  const a = v as unknown[]
  if (a.length > max) fail(`${what} has ${a.length} entries; at most ${max}.`)
  return a
}

interface Range {
  r0: number
  c0: number
  r1: number
  c1: number
} // inclusive, 1-based

const overlaps = (a: Range, b: Range): boolean => a.r0 <= b.r1 && b.r0 <= a.r1 && a.c0 <= b.c1 && b.c0 <= a.c1
const sameRange = (a: Range, b: Range): boolean => a.r0 === b.r0 && a.c0 === b.c0 && a.r1 === b.r1 && a.c1 === b.c1
const rangeText = (r: Range): string => (r.r0 === r.r1 && r.c0 === r.c1 ? at(r.r0, r.c0) : `${at(r.r0, r.c0)}:${at(r.r1, r.c1)}`)

export interface ProposalCheck {
  proposal: NewFigureProposal | null
  reason: string
  problems: string[] // empty = good; each names the item (`cells[3] (R2C5): ...`)
}

// One item at a time; every bad item is listed (the server shows the first few). Nothing is stored unless `problems` is empty.
export function checkNewFigureProposal(raw: unknown, lookup: ProposalLookup): ProposalCheck {
  const problems: string[] = []
  const attempt = <T>(where: string, work: () => T): T | undefined => {
    try {
      return work()
    } catch (error) {
      problems.push(`${where}: ${error instanceof Error ? error.message : String(error)}`)
      return undefined
    }
  }
  let args: Record<string, unknown>
  try {
    args = obj(raw, 'the arguments')
    onlyKeys(args, ['name', 'imageId', 'rows', 'cols', 'colWidths', 'rowHeights', 'cells', 'merges', 'borders', 'panels', 'sampleKey', 'reason'], 'suggest_figure')
  } catch (error) {
    return { proposal: null, reason: '', problems: [error instanceof Error ? error.message : String(error)] }
  }
  const reason = attempt('reason', () => text(args['reason'], 'reason', true, SUGGEST_REASON_MAX)) ?? ''
  const name = attempt('name', () => text(args['name'], 'the figure name', true)) ?? ''
  const imageId = attempt('imageId', () => {
    const id = args['imageId']
    if (typeof id !== 'string' || id.length > 200) fail('imageId must be the id of the imported picture from an earlier result.')
    const image = lookup.image(id as string)
    if (!image) fail('no live image with that id (it may be in the Recycle Bin).')
    if (image!.inImageSet) fail('the picture is a channel of an image set; import the picture of the old figure as a lone image.')
    return id as string
  })
  const rows = attempt('rows', () => int(args['rows'], 'rows', 1, FIGURE_MAX_ROWS))
  const cols = attempt('cols', () => int(args['cols'], 'cols', 1, FIGURE_MAX_COLS))
  if (rows === undefined || cols === undefined || imageId === undefined) {
    return { proposal: null, reason, problems }
  }
  const inGrid = (row: unknown, col: unknown, what: string): { row: number; col: number } => ({ row: int(row, `${what} row`, 1, rows), col: int(col, `${what} col`, 1, cols) })

  const colWidths =
    args['colWidths'] === undefined
      ? undefined
      : attempt('colWidths', () => {
          const a = list(args['colWidths'], 'colWidths', FIGURE_MAX_COLS)
          if (a.length !== cols) fail(`colWidths has ${a.length} entries; the figure has ${cols} columns.`)
          return a.map((w, i) => num(w, `colWidths[${i}]`, FIGURE_SIZE_MIN, FIGURE_SIZE_MAX))
        })
  const rowHeights =
    args['rowHeights'] === undefined
      ? undefined
      : attempt('rowHeights', () => {
          const a = list(args['rowHeights'], 'rowHeights', FIGURE_MAX_ROWS)
          if (a.length !== rows) fail(`rowHeights has ${a.length} entries; the figure has ${rows} rows.`)
          return a.map((h, i) => (h === null ? null : num(h, `rowHeights[${i}]`, FIGURE_SIZE_MIN, FIGURE_SIZE_MAX)))
        })

  // merges first: every other item is checked against them
  const merges: ProposalMerge[] = []
  const mergeRanges: Range[] = []
  ;(attempt('merges', () => list(args['merges'], 'merges', FIGURE_MAX_ROWS * FIGURE_MAX_COLS)) ?? []).forEach((m, i) => {
    attempt(`merges[${i}]`, () => {
      const o = obj(m, 'a merge')
      onlyKeys(o, ['row', 'col', 'rowSpan', 'colSpan'], 'a merge')
      const { row, col } = inGrid(o['row'], o['col'], 'the merge')
      const rowSpan = int(o['rowSpan'], 'rowSpan', 1, rows - row + 1)
      const colSpan = int(o['colSpan'], 'colSpan', 1, cols - col + 1)
      if (rowSpan * colSpan < 2) fail('a merge covers at least two cells.')
      const r: Range = { r0: row, c0: col, r1: row + rowSpan - 1, c1: col + colSpan - 1 }
      const other = mergeRanges.find((x) => overlaps(x, r))
      if (other) fail(`${rangeText(r)} overlaps the merge ${rangeText(other)}.`)
      mergeRanges.push(r)
      merges.push({ row, col, rowSpan, colSpan })
    })
  })
  // a slot inside a merge but not its top-left cell (where the merged cell's content, borders and panels go)
  const hiddenBy = (row: number, col: number): Range | undefined => mergeRanges.find((r) => overlaps(r, { r0: row, c0: col, r1: row, c1: col }) && !(r.r0 === row && r.c0 === col))

  // panels
  const panels: ProposalPanel[] = []
  const panelRanges: Range[] = []
  const rawPanels = attempt('panels', () => list(args['panels'], 'panels', FIGURE_MAX_PANELS)) ?? []
  rawPanels.forEach((p, i) => {
    attempt(`panels[${i}]`, () => {
      const o = obj(p, 'a panel')
      onlyKeys(o, ['row', 'col', 'rowSpan', 'colSpan', 'cropName', 'protein', 'source'], 'a panel')
      const { row, col } = inGrid(o['row'], o['col'], 'the panel')
      const rowSpan = o['rowSpan'] === undefined ? 1 : int(o['rowSpan'], 'rowSpan', 1, rows - row + 1)
      const colSpan = o['colSpan'] === undefined ? 1 : int(o['colSpan'], 'colSpan', 1, cols - col + 1)
      let r: Range = { r0: row, c0: col, r1: row + rowSpan - 1, c1: col + colSpan - 1 }
      const where = rangeText(r)
      const hidden = hiddenBy(row, col)
      if (hidden) fail(`${where} starts inside the merge ${rangeText(hidden)}; place the panel at its top-left cell.`)
      const own = mergeRanges.find((m) => m.r0 === row && m.c0 === col)
      if (own) {
        // a panel at a merge's top-left cell fills the merged cell; spans, when given, must be the merge's
        if ((rowSpan > 1 || colSpan > 1) && !sameRange(own, r)) fail(`${where} does not match the merge ${rangeText(own)} it starts in.`)
        r = own
      } else {
        const crossing = mergeRanges.find((m) => overlaps(m, r))
        if (crossing) fail(`${where} cuts across the merge ${rangeText(crossing)}.`)
      }
      const clash = panelRanges.find((x) => overlaps(x, r))
      if (clash) fail(`${where} overlaps the panel at ${rangeText(clash)}.`)
      const cropName = text(o['cropName'], 'cropName', true)
      const protein = o['protein'] === undefined ? undefined : text(o['protein'], 'protein', false)
      const s = obj(o['source'], 'source')
      let source: ProposalSource
      if ('cropId' in s) {
        onlyKeys(s, ['cropId'], 'source')
        const id = s['cropId']
        if (typeof id !== 'string' || id.length > 200) fail('source.cropId must be the id of a crop from an earlier result.')
        const crop = lookup.crop(id as string)
        if (!crop) fail('source.cropId: no live crop with that id (it may be in the Recycle Bin).')
        if (crop!.locked) fail('source.cropId: that crop is locked; suggestions are not accepted for it.')
        source = { cropId: id as string }
      } else {
        onlyKeys(s, ['imageId', 'rect'], 'source')
        const id = s['imageId']
        if (typeof id !== 'string' || id.length > 200) fail('source needs a cropId, or an imageId and a rect.')
        const image = lookup.image(id as string)
        if (!image) fail('source.imageId: no live image with that id.')
        if (image!.inImageSet) fail('source.imageId: that image is a channel of an image set; crops on a set are made in BlotStudio.')
        const rr = obj(s['rect'], 'source.rect')
        onlyKeys(rr, ['x', 'y', 'width', 'height'], 'source.rect')
        const W = image!.width
        const H = image!.height
        const x = num(rr['x'], 'rect.x', 0, W)
        const y = num(rr['y'], 'rect.y', 0, H)
        const width = num(rr['width'], 'rect.width', FIGURE_CROP_MIN_PX, W)
        const height = num(rr['height'], 'rect.height', FIGURE_CROP_MIN_PX, H)
        if (x + width > W + 1e-6 || y + height > H + 1e-6) fail(`rect {x ${x}, y ${y}, width ${width}, height ${height}} is not inside the image (${W} x ${H} px).`)
        source = { imageId: id as string, rect: { x, y, width, height } }
      }
      panelRanges.push(r)
      panels.push({ row, col, ...(rowSpan > 1 ? { rowSpan } : {}), ...(colSpan > 1 ? { colSpan } : {}), cropName, ...(protein !== undefined ? { protein } : {}), source })
    })
  })

  // text cells
  const cells: ProposalCell[] = []
  const textAt = new Set<string>()
  ;(attempt('cells', () => list(args['cells'], 'cells', FIGURE_MAX_ROWS * FIGURE_MAX_COLS)) ?? []).forEach((c, i) => {
    const label = (): string => {
      const o = c as Record<string, unknown> | null
      return o && typeof o['row'] === 'number' && typeof o['col'] === 'number' ? ` (${at(o['row'] as number, o['col'] as number)})` : ''
    }
    attempt(`cells[${i}]${label()}`, () => {
      const o = obj(c, 'a cell')
      onlyKeys(o, ['row', 'col', 'text', 'runs', 'align', 'rotation', 'symbol'], 'a cell')
      const { row, col } = inGrid(o['row'], o['col'], 'the cell')
      const key = at(row, col)
      if (textAt.has(key)) fail('two cells at the same place.')
      const hidden = hiddenBy(row, col)
      if (hidden) fail(`it is inside the merge ${rangeText(hidden)}; put its text in ${at(hidden.r0, hidden.c0)}.`)
      const panel = panelRanges.find((r) => overlaps(r, { r0: row, c0: col, r1: row, c1: col }))
      if (panel) fail(`it is a blot panel's cell (${rangeText(panel)}); a cell holds text or a panel, not both.`)
      const out: ProposalCell = { row, col }
      if (o['text'] !== undefined && o['runs'] !== undefined) fail('give text or runs, not both.')
      if (o['text'] !== undefined) out.text = text(o['text'], 'text', false)
      if (o['runs'] !== undefined) {
        const runs = list(o['runs'], 'runs', 50).map((rr, j) => {
          const ro = obj(rr, `runs[${j}]`)
          onlyKeys(ro, ['text', 'bold', 'italic', 'sub', 'super', 'colour'], `runs[${j}]`)
          if (typeof ro['text'] !== 'string' || ro['text'] === '') fail(`runs[${j}].text must be a text that is not empty.`)
          const run: ProposalRun = { text: ro['text'] as string }
          for (const flag of ['bold', 'italic', 'sub', 'super'] as const) {
            const b = bool(ro[flag], `runs[${j}].${flag}`)
            if (b) run[flag] = true
          }
          if (run.sub && run.super) fail(`runs[${j}] cannot be both sub and super.`)
          if (ro['colour'] !== undefined) {
            if (typeof ro['colour'] !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(ro['colour'] as string)) fail(`runs[${j}].colour must be #rrggbb.`)
            run.colour = (ro['colour'] as string).toLowerCase()
          }
          return run
        })
        const whole = runs.map((r) => r.text).join('')
        if (whole.length > FIGURE_TEXT_MAX) fail(`the text is longer than ${FIGURE_TEXT_MAX} characters.`)
        out.runs = runs
      }
      if (o['align'] !== undefined) {
        if (o['align'] !== 'left' && o['align'] !== 'center' && o['align'] !== 'right') fail('align must be left, center or right.')
        out.align = o['align'] as ProposalAlign
      }
      if (o['rotation'] !== undefined) out.rotation = num(o['rotation'], 'rotation', -180, 180)
      if (o['symbol'] !== undefined) {
        if (typeof o['symbol'] !== 'string' || figureSymbolChar(o['symbol']) === null) fail(`symbol must be one of: ${FIGURE_SYMBOL_IDS.join(', ')}.`)
        out.symbol = o['symbol'] as string
      }
      if (cellText(out) === '') fail('the cell has no text (give text, runs or a symbol).')
      if (cellText(out).length > FIGURE_TEXT_MAX) fail(`the text is longer than ${FIGURE_TEXT_MAX} characters.`)
      textAt.add(key)
      cells.push(out)
    })
  })

  // borders
  const borders: ProposalBorder[] = []
  const borderAt = new Set<string>()
  ;(attempt('borders', () => list(args['borders'], 'borders', FIGURE_MAX_ROWS * FIGURE_MAX_COLS)) ?? []).forEach((b, i) => {
    attempt(`borders[${i}]`, () => {
      const o = obj(b, 'a border')
      onlyKeys(o, ['row', 'col', 'edges', 'bracket'], 'a border')
      const { row, col } = inGrid(o['row'], o['col'], 'the border')
      const key = at(row, col)
      if (borderAt.has(key)) fail(`two borders for ${key}; list all its edges in one.`)
      const hidden = hiddenBy(row, col)
      if (hidden) fail(`${key} is inside the merge ${rangeText(hidden)}; give the border to ${at(hidden.r0, hidden.c0)}.`)
      const edgesRaw = o['edges']
      const edges = edgesRaw === 'all' ? [...PROPOSAL_EDGES] : list(edgesRaw, 'edges', 4)
      if (edges.length === 0) fail('edges must name at least one of top, right, bottom, left (or "all").')
      const seen = new Set<ProposalEdge>()
      for (const e of edges) {
        if (!(PROPOSAL_EDGES as readonly unknown[]).includes(e)) fail(`edges: "${String(e).slice(0, 20)}" is not top, right, bottom or left.`)
        seen.add(e as ProposalEdge)
      }
      const out: ProposalBorder = { row, col, edges: PROPOSAL_EDGES.filter((e) => seen.has(e)) }
      if (o['bracket'] !== undefined) {
        const v = num(o['bracket'], 'bracket', -FIGURE_BRACKET_MAX, FIGURE_BRACKET_MAX)
        if (v === 0) fail('bracket must not be 0 (leave it out for a plain border).')
        out.bracket = v
      }
      borderAt.add(key)
      borders.push(out)
    })
  })

  let sampleKey: ProposalSampleKeyEntry[] | undefined
  if (args['sampleKey'] !== undefined) {
    sampleKey = attempt('sampleKey', () => {
      const a = list(args['sampleKey'], 'sampleKey', FIGURE_SAMPLE_KEY_MAX)
      if (cols < 2) fail('a sample key needs a figure of at least 2 columns.')
      return a.map((e, j) => {
        const o = obj(e, `sampleKey[${j}]`)
        onlyKeys(o, ['code', 'description'], `sampleKey[${j}]`)
        return { code: text(o['code'], `sampleKey[${j}].code`, true), description: text(o['description'], `sampleKey[${j}].description`, false) }
      })
    })
  }

  if (panels.length === 0 && cells.length === 0 && problems.length === 0) problems.push('the figure is empty: give its panels and its text cells.')
  const proposal: NewFigureProposal = {
    name,
    imageId,
    rows,
    cols,
    ...(colWidths ? { colWidths } : {}),
    ...(rowHeights ? { rowHeights } : {}),
    cells,
    merges,
    borders,
    panels,
    ...(sampleKey && sampleKey.length ? { sampleKey } : {})
  }
  return { proposal: problems.length === 0 ? proposal : null, reason, problems }
}

// the text a cell gets: its text (or its runs joined), with the symbol's character before it (DEFAULTED: `<symbol> <text>`)
export function cellText(cell: Pick<ProposalCell, 'text' | 'runs' | 'symbol'>): string {
  const body = cell.runs ? cell.runs.map((r) => r.text).join('') : (cell.text ?? '')
  const symbol = cell.symbol ? (figureSymbolChar(cell.symbol) ?? '') : ''
  return symbol && body ? `${symbol} ${body}` : symbol || body
}

// the merges the figure gets: the proposal's, plus one for every panel that spans cells without one (a panel over several cells is one merged cell)
export function effectiveMerges(p: NewFigureProposal): ProposalMerge[] {
  const out = [...p.merges]
  for (const panel of p.panels) {
    const rowSpan = panel.rowSpan ?? 1
    const colSpan = panel.colSpan ?? 1
    if (rowSpan * colSpan < 2) continue
    if (!out.some((m) => m.row === panel.row && m.col === panel.col)) out.push({ row: panel.row, col: panel.col, rowSpan, colSpan })
  }
  return out
}

export function isNewFigureProposal(v: unknown): v is NewFigureProposal {
  const o = v as Record<string, unknown> | null
  return !!o && typeof o === 'object' && typeof o['name'] === 'string' && typeof o['imageId'] === 'string' && typeof o['rows'] === 'number' && typeof o['cols'] === 'number' && Array.isArray(o['cells']) && Array.isArray(o['panels'])
}
