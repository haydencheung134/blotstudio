// Prompt 317 (spec Rev 341 WP-3): the welcome page's greeting line. The six groups and the four rotation rules are the user's `Rotation welcome texts.txt`, word for word:
//   - pick by moment first: a good moment since the last start, then first visit, then a mix of the other four groups;
//   - change once per launch (main picks one line per process and keeps it), so the line does not jump each time an image is closed;
//   - never repeat a line until the others in its group have been shown;
//   - keep it optional: `Playful greetings` Off = always `Welcome to BlotStudio.`, and no joke beside an error or a warning.
// Pure (no Electron / DOM): main (src/main/ipc/welcomeIpc.ts) runs it at the first ask of a launch; verify-welcome-greetings tests every rule.
// What is remembered lives in app settings (`welcomeGreetings`), never in a library: the lines shown per group, the next group of the mix, the counts seen at the last
// start per library, the packages / shares sent so far and the moments already celebrated.

export const PLAIN_GREETING = 'Welcome to BlotStudio.'

export type GreetingGroupId = 'firstVisit' | 'welcomeBack' | 'timeOfDay' | 'anyTime' | 'labHumour' | 'goodMoment'

export interface GreetingGroup {
  id: GreetingGroupId
  title: string // the heading in the user's text file
  lines: readonly string[]
}

// in the order of the user's file
export const GREETING_GROUPS: readonly GreetingGroup[] = [
  { id: 'firstVisit', title: 'FIRST VISIT', lines: ['Hello! Got a blot?', 'New here? Start with one scan.', 'Welcome! Your first figure awaits.', 'Lost already? Take a short tour.'] },
  { id: 'welcomeBack', title: 'WELCOME BACK', lines: ['Back for more bands?', 'Welcome back! What\u2019s on the gel?', 'Where were we? Ah yes, that blot.', 'Your last figure missed you.'] },
  { id: 'timeOfDay', title: 'TIME OF DAY', lines: ['Morning! Coffee first, then blots.', 'Afternoon! How was the transfer?', 'Evening! One figure, then home.', 'Still here? The blot can wait.'] },
  { id: 'anyTime', title: 'ANY TIME', lines: ['Fresh off the imager? Drop it in.', 'Good bands deserve good figures.', 'What did the membrane say today?', 'Every band has a story.'] },
  { id: 'labHumour', title: 'LAB HUMOUR', lines: ['Smiling bands? Only me today.', 'Keep calm and check the ladder.', 'Blocking buffer not included.', 'Reviewer 2 will love this one.'] },
  { id: 'goodMoment', title: 'AFTER A GOOD MOMENT', lines: ['First figure done. Nicely cropped!', 'Ten figures! Smells like a paper.', 'Package sent. Fingers crossed!', 'New ladder saved. Moving up!'] }
]

export const ROTATION_RULES: readonly string[] = [
  'Pick by moment first: good moment, first visit, then a mix of the other four groups.',
  'Change once per launch, so the line does not jump each time an image is closed.',
  'Never repeat a line until the others in its group have been shown.',
  'Keep it optional: a setting for one plain greeting, and no jokes beside an error or a warning.'
]

export function greetingGroup(id: GreetingGroupId): GreetingGroup {
  return GREETING_GROUPS.find((g) => g.id === id)!
}

// the mix of `the other four groups`, taken in turn (DEFAULTED: a fixed turn, so two launches in a row never give the same group)
export const MIX_GROUPS: readonly GreetingGroupId[] = ['welcomeBack', 'timeOfDay', 'anyTime', 'labHumour']
// the jokes: never beside an error or a warning
export const JOKE_GROUPS: readonly GreetingGroupId[] = ['labHumour']

export type GoodMoment = 'tenFigures' | 'firstFigure' | 'packageSent' | 'ladderSaved'
// strongest first: when two happened since the last start, the first of these is the one said
export const GOOD_MOMENTS: readonly GoodMoment[] = ['tenFigures', 'firstFigure', 'packageSent', 'ladderSaved']
export const MOMENT_LINES: Record<GoodMoment, string> = {
  firstFigure: 'First figure done. Nicely cropped!',
  tenFigures: 'Ten figures! Smells like a paper.',
  packageSent: 'Package sent. Fingers crossed!',
  ladderSaved: 'New ladder saved. Moving up!'
}

// counts the app already has, read from the open library at start (main): images, finished figures (passport folders in `passports/`, one per finished figure),
// images with a saved MW ladder (MW marks)
export interface LibraryCounts {
  images: number
  finishedFigures: number
  ladders: number
}

export interface GreetingMemory {
  launches: number // launches that asked for a greeting (0 = never: a first visit)
  shown: Partial<Record<GreetingGroupId, string[]>> // the lines of each group shown since that group last ran out
  mixNext: number // the next group of the mix (an index into MIX_GROUPS)
  counts: Record<string, LibraryCounts> // per library path: the counts seen at the last start
  sentTotal: number // packages and shares sent so far (main adds one per Share, review package and Open Blot package)
  sentSeen: number // sentTotal at the last start
  celebrated: GoodMoment[] // the once-only moments already said (first figure, ten figures)
}

export const EMPTY_GREETING_MEMORY: GreetingMemory = { launches: 0, shown: {}, mixNext: 0, counts: {}, sentTotal: 0, sentSeen: 0, celebrated: [] }

const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0)

export function normalizeGreetingMemory(value: unknown): GreetingMemory {
  const v = value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
  const shown: GreetingMemory['shown'] = {}
  const rawShown = v['shown'] !== null && typeof v['shown'] === 'object' ? (v['shown'] as Record<string, unknown>) : {}
  for (const g of GREETING_GROUPS) {
    const list = rawShown[g.id]
    if (Array.isArray(list)) shown[g.id] = list.filter((line): line is string => typeof line === 'string' && g.lines.includes(line))
  }
  const counts: Record<string, LibraryCounts> = {}
  const rawCounts = v['counts'] !== null && typeof v['counts'] === 'object' ? (v['counts'] as Record<string, unknown>) : {}
  for (const [key, c] of Object.entries(rawCounts).slice(0, 50)) {
    if (c === null || typeof c !== 'object') continue
    const r = c as Record<string, unknown>
    counts[key] = { images: count(r['images']), finishedFigures: count(r['finishedFigures']), ladders: count(r['ladders']) }
  }
  const celebrated = Array.isArray(v['celebrated']) ? v['celebrated'].filter((m): m is GoodMoment => GOOD_MOMENTS.includes(m as GoodMoment)) : []
  return { launches: count(v['launches']), shown, mixNext: count(v['mixNext']) % MIX_GROUPS.length, counts, sentTotal: count(v['sentTotal']), sentSeen: count(v['sentSeen']), celebrated: [...new Set(celebrated)] }
}

// the TIME OF DAY line for the hour (0-23, local): 5-11 morning, 12-16 afternoon, 17-21 evening, 22-4 late (DEFAULTED hours)
export function timeOfDayLine(hour: number): string {
  const lines = greetingGroup('timeOfDay').lines
  if (hour >= 5 && hour < 12) return lines[0]
  if (hour >= 12 && hour < 17) return lines[1]
  if (hour >= 17 && hour < 22) return lines[2]
  return lines[3]
}

// the good moment since the last start, or null. Needs counts from an earlier start of this library (a library seen for the first time has no `since`).
export function goodMomentSince(prev: LibraryCounts | undefined, now: LibraryCounts, memory: GreetingMemory): GoodMoment | null {
  const sent = memory.sentTotal > memory.sentSeen
  for (const m of GOOD_MOMENTS) {
    if (m === 'packageSent' && sent) return m
    if (!prev) continue
    if (m === 'tenFigures' && prev.finishedFigures < 10 && now.finishedFigures >= 10 && !memory.celebrated.includes(m)) return m
    if (m === 'firstFigure' && prev.finishedFigures === 0 && now.finishedFigures >= 1 && !memory.celebrated.includes(m)) return m
    if (m === 'ladderSaved' && now.ladders > prev.ladders) return m
  }
  return null
}

// one line of a group that was not shown since the group last ran out; when all were shown the group starts again (never with the line shown last)
function rotate(memory: GreetingMemory, group: GreetingGroupId, random: () => number): { line: string; shown: string[] } {
  const lines = greetingGroup(group).lines
  let shown = memory.shown[group] ?? []
  let fresh = lines.filter((l) => !shown.includes(l))
  if (fresh.length === 0) {
    const last = shown[shown.length - 1]
    shown = []
    fresh = lines.filter((l) => l !== last)
  }
  const line = fresh[Math.min(fresh.length - 1, Math.floor(random() * fresh.length))]
  return { line, shown: [...shown, line] }
}

export interface GreetingInput {
  playful: boolean // Settings > General `Playful greetings`
  libraryKey: string // the open library's path
  counts: LibraryCounts
  hour: number // local hour 0-23
  random?: () => number // tests pass a fixed one
}

export interface GreetingPick {
  line: string
  group: GreetingGroupId | 'plain'
  moment: GoodMoment | null
  memory: GreetingMemory // what to store for the next launch
}

// THE rule: one call per launch
export function pickGreeting(memoryIn: GreetingMemory, input: GreetingInput): GreetingPick {
  const random = input.random ?? Math.random
  const memory = normalizeGreetingMemory(memoryIn)
  const prev = memory.counts[input.libraryKey]
  const base: GreetingMemory = { ...memory, launches: memory.launches + 1, counts: { ...memory.counts, [input.libraryKey]: { ...input.counts } }, sentSeen: memory.sentTotal }
  if (!input.playful) return { line: PLAIN_GREETING, group: 'plain', moment: null, memory: base }
  const moment = goodMomentSince(prev, input.counts, memory)
  if (moment) {
    const shown = [...(memory.shown.goodMoment ?? []).filter((l) => l !== MOMENT_LINES[moment]), MOMENT_LINES[moment]]
    const celebrated = moment === 'firstFigure' || moment === 'tenFigures' ? [...memory.celebrated, moment] : memory.celebrated
    return { line: MOMENT_LINES[moment], group: 'goodMoment', moment, memory: { ...base, shown: { ...memory.shown, goodMoment: shown }, celebrated } }
  }
  // DEFAULTED: a first visit = the first launch ever, or a library with no image yet (the FIRST VISIT lines all point at a first scan or the tour)
  if (memory.launches === 0 || input.counts.images === 0) {
    const r = rotate(memory, 'firstVisit', random)
    return { line: r.line, group: 'firstVisit', moment: null, memory: { ...base, shown: { ...memory.shown, firstVisit: r.shown } } }
  }
  const group = MIX_GROUPS[memory.mixNext % MIX_GROUPS.length]
  const next = { ...base, mixNext: (memory.mixNext + 1) % MIX_GROUPS.length }
  if (group === 'timeOfDay') {
    // the clock decides the line (a morning line in the evening would be wrong); it still counts as shown for the group
    const line = timeOfDayLine(input.hour)
    const shown = [...(memory.shown.timeOfDay ?? []).filter((l) => l !== line), line]
    return { line, group, moment: null, memory: { ...next, shown: { ...memory.shown, timeOfDay: shown.length >= 4 ? [line] : shown } } }
  }
  const r = rotate(memory, group, random)
  return { line: r.line, group, moment: null, memory: { ...next, shown: { ...memory.shown, [group]: r.shown } } }
}

// the line the title shows: a joke never sits beside an error or a warning (then the plain greeting; the stored pick does not change)
export function displayedGreeting(pick: { line: string; group: GreetingGroupId | 'plain' }, warningShown: boolean): string {
  return warningShown && pick.group !== 'plain' && JOKE_GROUPS.includes(pick.group) ? PLAIN_GREETING : pick.line
}

// the preload API (`window.api.welcome`): main answers both (src/main/ipc/welcomeIpc.ts)
export interface WelcomeApi {
  start: () => Promise<{ showAtStart: boolean }>
  greeting: () => Promise<{ line: string; group: GreetingGroupId | 'plain' }>
}

// main adds one per package or share sent (the `Package sent` moment at the next start)
export function withSent(memory: GreetingMemory): GreetingMemory {
  const m = normalizeGreetingMemory(memory)
  return { ...m, sentTotal: m.sentTotal + 1 }
}
