// Prompt 317 (spec Rev 341 WP-3) - the welcome page's greeting rotation. Plain Node, no Electron:
//   1. every line and every rule of the user's `Rotation welcome texts.txt` is in shared/welcomeGreetings.ts word for word (six groups in the file's order; the text file is
//      read from the main folder when it is there, otherwise the copy of its lines written below is the reference);
//   2. moment first: a good moment since the last start (ten figures, first figure, a package sent, a new ladder) wins over everything; a first visit next; then the mix;
//   3. no repeat inside a group until the others were shown; the mix takes the four other groups in turn; TIME OF DAY follows the clock;
//   4. one line per launch: main picks once per process (welcomeIpc.ts caches the pick); the renderer asks once per page load;
//   5. `Playful greetings` Off = `Welcome to BlotStudio.`; a joke is never shown beside an error (displayedGreeting);
//   6. the memory lives in app settings (normalised by appSettings.ts), never in the library; `Playful greetings` defaults On.
//   Prompt 322 (spec Rev 343 WN-2): `Show the welcome page at start`, its stored value and the `welcome:start` channel are REMOVED (checked gone; a stored value is ignored).
//   npm run verify -- --lane 317 --only welcome-greetings
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import {
  EMPTY_GREETING_MEMORY,
  GREETING_GROUPS,
  MIX_GROUPS,
  MOMENT_LINES,
  PLAIN_GREETING,
  ROTATION_RULES,
  displayedGreeting,
  greetingGroup,
  normalizeGreetingMemory,
  pickGreeting,
  timeOfDayLine,
  withSent,
  type GreetingMemory,
  type LibraryCounts
} from '../src/shared/welcomeGreetings'
import { DEFAULT_SETTINGS } from '../src/shared/appSettingsTypes'

const failures: string[] = []
let passes = 0
function check(cond: unknown, label: string, detail = ''): void {
  if (cond) passes++
  else failures.push(detail ? `${label}: ${detail}` : label)
}

// ---- 1. word for word ------------------------------------------------------------------------------------------------------------------------------------------------------
// the user's file, as it was on 2026-12-25 (used when the mock-up folder is not beside this working copy, e.g. in a git worktree)
const REFERENCE = `FIRST VISIT
Hello! Got a blot?
New here? Start with one scan.
Welcome! Your first figure awaits.
Lost already? Take a short tour.

WELCOME BACK
Back for more bands?
Welcome back! What\u2019s on the gel?
Where were we? Ah yes, that blot.
Your last figure missed you.

TIME OF DAY
Morning! Coffee first, then blots.
Afternoon! How was the transfer?
Evening! One figure, then home.
Still here? The blot can wait.

ANY TIME
Fresh off the imager? Drop it in.
Good bands deserve good figures.
What did the membrane say today?
Every band has a story.

LAB HUMOUR
Smiling bands? Only me today.
Keep calm and check the ladder.
Blocking buffer not included.
Reviewer 2 will love this one.

AFTER A GOOD MOMENT
First figure done. Nicely cropped!
Ten figures! Smells like a paper.
Package sent. Fingers crossed!
New ladder saved. Moving up!

HOW TO ROTATE THEM
Pick by moment first: good moment, first visit, then a mix of the other four groups.
Change once per launch, so the line does not jump each time an image is closed.
Never repeat a line until the others in its group have been shown.
Keep it optional: a setting for one plain greeting, and no jokes beside an error or a warning.`

const candidates = [path.resolve('graphics and welcome rework', 'Rotation welcome texts.txt'), path.resolve('..', '..', 'Scilezgo', 'graphics and welcome rework', 'Rotation welcome texts.txt')]
const userFile = candidates.find((p) => existsSync(p))
const text = (userFile ? readFileSync(userFile, 'utf8') : REFERENCE).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
const blocks = text.trim().split(/\n\s*\n/).map((b) => b.split('\n').map((l) => l.trim()).filter(Boolean))
const fileGroups = blocks.filter((b) => b[0] !== 'HOW TO ROTATE THEM')
const rules = blocks.find((b) => b[0] === 'HOW TO ROTATE THEM')?.slice(1) ?? []
check(fileGroups.length === 6 && GREETING_GROUPS.length === 6, 'six groups in the text file and in the code', `${fileGroups.length} / ${GREETING_GROUPS.length}`)
fileGroups.forEach((b, i) => {
  const g = GREETING_GROUPS[i]
  check(g && g.title === b[0], `group ${i + 1} is ${b[0]}`, g?.title)
  check(g && JSON.stringify([...g.lines]) === JSON.stringify(b.slice(1)), `${b[0]}: every line word for word, in order`, g ? g.lines.join(' | ') : '')
})
check(JSON.stringify([...ROTATION_RULES]) === JSON.stringify(rules), 'the four rotation rules word for word')
check(!userFile || readFileSync(userFile, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim() === REFERENCE, 'the reference copy in this test is the user\'s file unchanged', userFile ?? '')
check(MOMENT_LINES.firstFigure === greetingGroup('goodMoment').lines[0] && MOMENT_LINES.tenFigures === greetingGroup('goodMoment').lines[1] && MOMENT_LINES.packageSent === greetingGroup('goodMoment').lines[2] && MOMENT_LINES.ladderSaved === greetingGroup('goodMoment').lines[3], 'each good moment has its own line of AFTER A GOOD MOMENT')
check(PLAIN_GREETING === 'Welcome to BlotStudio.', 'the plain greeting is `Welcome to BlotStudio.`')

// ---- helpers ------------------------------------------------------------------------------------------------------------------------------------------------------------
const LIB = 'C:/Labs/Test library'
const counts = (images: number, finishedFigures: number, ladders: number): LibraryCounts => ({ images, finishedFigures, ladders })
let seed = 1
const rnd = (): number => {
  seed = (seed * 16807) % 2147483647
  return (seed - 1) / 2147483646
}
const pick = (m: GreetingMemory, c: LibraryCounts, opts: { playful?: boolean; hour?: number } = {}): ReturnType<typeof pickGreeting> => pickGreeting(m, { playful: opts.playful ?? true, libraryKey: LIB, counts: c, hour: opts.hour ?? 10, random: rnd })

// ---- 2. moment first, then first visit, then the mix ---------------------------------------------------------------------------------------------------------------------
const first = pick(EMPTY_GREETING_MEMORY, counts(3, 0, 0))
check(first.group === 'firstVisit' && greetingGroup('firstVisit').lines.includes(first.line), 'the first launch ever: a FIRST VISIT line', `${first.group}: ${first.line}`)
check(first.memory.launches === 1 && JSON.stringify(first.memory.counts[LIB]) === JSON.stringify(counts(3, 0, 0)), 'the counts of this start are remembered for the next')
const emptyLib = pick(first.memory, counts(0, 0, 0))
check(emptyLib.group === 'firstVisit', 'a library with no image yet is still a first visit (DEFAULTED)', emptyLib.group)
let m = pick(first.memory, counts(3, 0, 0)).memory
const fig1 = pick(m, counts(3, 1, 0))
check(fig1.group === 'goodMoment' && fig1.line === MOMENT_LINES.firstFigure && fig1.moment === 'firstFigure', 'first finished figure since the last start: `First figure done. Nicely cropped!` first', fig1.line)
const again = pick(fig1.memory, counts(3, 1, 0))
check(again.group !== 'goodMoment', 'the same moment is not said twice (counts unchanged)', again.line)
const fig0again = pick({ ...fig1.memory, counts: { [LIB]: counts(3, 0, 0) } }, counts(3, 1, 0))
check(fig0again.line !== MOMENT_LINES.firstFigure, 'the first figure is celebrated once ever', fig0again.line)
const ten = pick(fig1.memory, counts(3, 10, 0))
check(ten.line === MOMENT_LINES.tenFigures, 'ten finished figures: `Ten figures! Smells like a paper.`', ten.line)
const both = pick(m, counts(3, 12, 2))
check(both.line === MOMENT_LINES.tenFigures, 'two moments at once: the strongest (ten figures) is said', both.line)
const ladder = pick(fig1.memory, counts(3, 1, 1))
check(ladder.line === MOMENT_LINES.ladderSaved, 'a new ladder since the last start: `New ladder saved. Moving up!`', ladder.line)
const sentMem = withSent(withSent(fig1.memory))
check(sentMem.sentTotal === fig1.memory.sentTotal + 2, 'main counts every package / share sent')
const sent = pick(sentMem, counts(3, 1, 0))
check(sent.line === MOMENT_LINES.packageSent && sent.memory.sentSeen === sentMem.sentTotal, 'a package sent since the last start: `Package sent. Fingers crossed!`, once', sent.line)
check(pick(sent.memory, counts(3, 1, 0)).line !== MOMENT_LINES.packageSent, 'the package moment is not said again at the start after')
const sentFirst = pick(withSent(EMPTY_GREETING_MEMORY), counts(0, 0, 0))
check(sentFirst.group === 'goodMoment', 'moment first: a good moment wins even over a first visit', sentFirst.group)

// ---- 3. the mix and no repeats -------------------------------------------------------------------------------------------------------------------------------------------
m = pick(EMPTY_GREETING_MEMORY, counts(5, 0, 0)).memory
const groupsSeen: string[] = []
const linesByGroup = new Map<string, string[]>()
for (let i = 0; i < 16; i++) {
  const p = pick(m, counts(5, 0, 0), { hour: 9 })
  groupsSeen.push(p.group)
  linesByGroup.set(p.group, [...(linesByGroup.get(p.group) ?? []), p.line])
  m = p.memory
}
check(groupsSeen.slice(0, 4).join(',') === MIX_GROUPS.join(','), 'after the first visit: a mix of the other four groups, in turn', groupsSeen.slice(0, 4).join(','))
check(MIX_GROUPS.every((g) => (linesByGroup.get(g) ?? []).length === 4), 'over 16 launches each of the four groups came four times')
for (const g of ['welcomeBack', 'anyTime', 'labHumour'] as const) {
  const lines = linesByGroup.get(g) ?? []
  check(new Set(lines).size === 4 && lines.every((l) => greetingGroup(g).lines.includes(l)), `${g}: no line repeats until all four were shown`, lines.join(' | '))
}
// a fifth round of a group starts again but never with the line shown last
const lastAny = (linesByGroup.get('anyTime') ?? [])[3]
let afterRound = m
let nextAny = ''
for (let i = 0; i < 4; i++) {
  const p = pick(afterRound, counts(5, 0, 0))
  if (p.group === 'anyTime') nextAny = p.line
  afterRound = p.memory
}
check(nextAny !== '' && nextAny !== lastAny, 'a group that ran out starts again, never with the line it showed last', `${lastAny} -> ${nextAny}`)
check((linesByGroup.get('timeOfDay') ?? []).every((l) => l === timeOfDayLine(9)), 'TIME OF DAY follows the clock (9 h: the morning line)')
check(timeOfDayLine(7) === 'Morning! Coffee first, then blots.' && timeOfDayLine(14) === 'Afternoon! How was the transfer?' && timeOfDayLine(19) === 'Evening! One figure, then home.' && timeOfDayLine(23) === 'Still here? The blot can wait.' && timeOfDayLine(3) === 'Still here? The blot can wait.', 'TIME OF DAY: morning 5-11, afternoon 12-16, evening 17-21, late 22-4')
// first visits rotate too
let fv = EMPTY_GREETING_MEMORY
const fvLines: string[] = []
for (let i = 0; i < 4; i++) {
  const p = pick(fv, counts(0, 0, 0))
  fvLines.push(p.line)
  fv = p.memory
}
check(new Set(fvLines).size === 4, 'FIRST VISIT: four launches, four different lines', fvLines.join(' | '))

// ---- 4. one line per launch ------------------------------------------------------------------------------------------------------------------------------------------------
const ipc = readFileSync('src/main/ipc/welcomeIpc.ts', 'utf8')
check(/let picked: WelcomeGreeting \| null = null/.test(ipc) && /if \(picked\) return picked/.test(ipc) && /picked = \{ line: pick\.line, group: pick\.group \}/.test(ipc), 'main picks once per launch and gives the same line to every later ask')
check(/ipcMain\.handle\('welcome:greeting'/.test(ipc) && !/welcome:start'/.test(ipc), 'WN-2: one IPC channel, welcome:greeting (welcome:start is gone)')
check(!/welcome:start/.test(readFileSync('src/preload/index.ts', 'utf8')) && !/welcome\.start\(/.test(readFileSync('src/renderer/src/App.tsx', 'utf8')), 'WN-2: neither the preload nor App asks welcome:start')
const page = readFileSync('src/renderer/src/components/welcome/WelcomePage.tsx', 'utf8')
check(/greetingAsked \?\?= window\.api\.welcome\.greeting\(\)/.test(page), 'the page asks once per page load (closing an image or reopening Home never changes the line)')

// ---- 5. Off and no jokes beside an error -------------------------------------------------------------------------------------------------------------------------------
const off = pick(m, counts(5, 3, 1), { playful: false })
check(off.line === PLAIN_GREETING && off.group === 'plain', 'Playful greetings Off: always `Welcome to BlotStudio.`', off.line)
check(off.memory.launches === m.launches + 1 && off.memory.counts[LIB].finishedFigures === 3, 'Off still remembers the counts, so turning it on later says no stale moment')
check(displayedGreeting({ line: 'Blocking buffer not included.', group: 'labHumour' }, true) === PLAIN_GREETING, 'a LAB HUMOUR line beside an error: the plain greeting instead')
check(displayedGreeting({ line: 'Blocking buffer not included.', group: 'labHumour' }, false) === 'Blocking buffer not included.', 'without an error the joke shows')
check(displayedGreeting({ line: 'Every band has a story.', group: 'anyTime' }, true) === 'Every band has a story.', 'a line that is not a joke stays beside an error')
check(/if \(!playful \|\| !pick\) return PLAIN_GREETING/.test(page) && /displayedGreeting\(pick, warningShown\)/.test(page) && /t\.variant === 'error'/.test(page), 'the page shows the plain line when Off, and no joke while an error toast shows')

// ---- 6. stored in app settings, defaults On ---------------------------------------------------------------------------------------------------------------------------
check(DEFAULT_SETTINGS.playfulGreetings === true && !('showWelcomeAtStart' in DEFAULT_SETTINGS), 'Settings > General: Playful greetings defaults On; WN-2: no Show the welcome page at start setting')
const settingsSrc = readFileSync('src/main/settings/appSettings.ts', 'utf8')
check(!/showWelcomeAtStart/.test(settingsSrc) && /playfulGreetings: value\.playfulGreetings !== false/.test(settingsSrc) && /welcomeGreetings: normalizeGreetingMemory\(value\.welcomeGreetings\)/.test(settingsSrc), 'app settings read Playful greetings (only false is off), ignore a stored showWelcomeAtStart and normalise the memory')
const junk = normalizeGreetingMemory({ launches: -3, shown: { anyTime: ['Every band has a story.', 'not a line', 4] }, mixNext: 9, counts: { a: { images: 'x', finishedFigures: 2 } }, celebrated: ['firstFigure', 'bogus'] })
check(junk.launches === 0 && JSON.stringify(junk.shown.anyTime) === JSON.stringify(['Every band has a story.']) && junk.mixNext === 1 && junk.counts.a.images === 0 && junk.counts.a.finishedFigures === 2 && JSON.stringify(junk.celebrated) === JSON.stringify(['firstFigure']), 'a hand-edited memory is cleaned field by field')
check(!/getProjectDb\(\)\.prepare\([^)]*(INSERT|UPDATE)/i.test(ipc) && !/mutate\(/.test(ipc), 'the greeting never writes to the library')
check(/noteSentForWelcome\(\)/.test(readFileSync('src/main/ipc/shareIpc.ts', 'utf8')) && /noteSentForWelcome\(\)/.test(readFileSync('src/main/ipc/openBlotIpc.ts', 'utf8')) && /noteSentForWelcome\(\)/.test(readFileSync('src/main/ipc/reviewPackageIpc.ts', 'utf8')), 'Share, Open Blot package and review package count as sent')

if (failures.length > 0) {
  for (const f of failures) console.log(`FAIL ${f}`)
  console.log(`verify-welcome-greetings: ${failures.length} FAILED (${passes} passed)`)
  process.exit(1)
}
console.log(`verify-welcome-greetings: all ${passes} checks passed (text file: ${userFile ? 'the user\'s' : 'reference copy'})`)
