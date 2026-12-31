// npm run verify -- <options>   (plain Node, no compile step for this file; see --help)
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import process from 'node:process'
import { Buffer } from 'node:buffer'
import console from 'node:console'
import { setTimeout, clearTimeout } from 'node:timers'

// BS_VERIFY_ROOT / BS_VERIFY_TSC: only scripts/verify-runner-honesty.ts sets them (a temp project of fixture tests)
const root = process.env.BS_VERIFY_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
const ELECTRON_RE = /from 'electron'|require\(['"]electron['"]\)/

const HELP = `npm run verify -- <options>
  --node                level 1: every plain-Node test
  --area a[,b]          level 2: the tests of those areas (see --list-areas)
  --only t[,u]          named tests (names with or without the verify- prefix); a skip-unless-named test runs only here
  --all                 level 3: every test (not the skip-unless-named ones)
  --list-areas          print the areas and the plain-Node count, then exit
  --lane NNN            compile folder out-scripts-NNN, temp prefix bs-NNN (env BS_LANE, BS_TEMP_PREFIX); default 000
  --timeout <s>         per test, default 240 (a timeout is a FAIL)
  --no-compile          reuse the compiled folder of this lane (and keep it: no cleanup)
  --keep                keep the compile folder out-scripts-<lane> at the end of the run
At the end of a run the runner deletes its own out-scripts-<lane> folder (never another lane's) unless --keep or --no-compile is given.
A test is PASS only when it exits 0 AND printed a pass line (a line with "passed" or "PASS"); exit 0 without one is "FAIL (no result)".
A test that prints a line starting "SKIP: <reason>" and exits 0 is SKIP (counted and listed with its reason, never PASS).
Options combine (--node --area locks runs both). Tests run one after another, always from the project root.`

function fail(message, code = 2) {
  console.error(message)
  process.exit(code)
}

// ---- arguments ----
const args = process.argv.slice(2)
const opt = { node: false, all: false, listAreas: false, noCompile: false, keep: false, areas: [], only: [], lane: '000', timeout: 240 }
for (let i = 0; i < args.length; i++) {
  const a = args[i]
  const value = () => (i + 1 < args.length ? args[++i] : fail(`${a} needs a value`))
  if (a === '--node') opt.node = true
  else if (a === '--all') opt.all = true
  else if (a === '--list-areas') opt.listAreas = true
  else if (a === '--no-compile') opt.noCompile = true
  else if (a === '--keep') opt.keep = true
  else if (a === '--area') opt.areas.push(...value().split(',').filter(Boolean))
  else if (a === '--only') opt.only.push(...value().split(',').filter(Boolean))
  else if (a === '--lane') opt.lane = value()
  else if (a === '--timeout') opt.timeout = Number(value())
  else if (a === '--help' || a === '-h') { console.log(HELP); process.exit(0) }
  else fail(`unknown option ${a}\n${HELP}`)
}
if (!/^\d{1,6}$/.test(opt.lane)) fail('--lane must be a number such as 182')
if (!(opt.timeout > 0)) fail('--timeout must be a positive number of seconds')
const outDir = `out-scripts-${opt.lane}`

// ---- the test list and the map ----
const strip = (n) => n.replace(/^verify-/, '').replace(/\.(ts|js)$/, '')
// FX-7 (Prompt 344): scripts that are not tests and run only when named. Started here they always exist: the run compiles them first. (Started by hand after a run had deleted the
// compile folder, Electron waits behind an error window for a file that is not there and prints nothing.)
const CAPTURES = ['capture-docs-screenshots'].filter((n) => existsSync(join(root, 'scripts', `${n}.ts`)))
const scriptOf = (name) => (CAPTURES.includes(name) ? name : `verify-${name}`)
const onDisk = readdirSync(join(root, 'scripts')).filter((f) => /^verify-.+\.ts$/.test(f)).map(strip).sort()
const data = JSON.parse(readFileSync(join(root, 'scripts', 'verify-areas.json'), 'utf8'))
const areas = data.areas
const alsoRun = data.alsoRun ?? {}
const skipUnlessNamed = new Set(data.skipUnlessNamed ?? [])

function isElectron(name) {
  const compiled = join(root, outDir, 'scripts', `${scriptOf(name)}.js`)
  const file = existsSync(compiled) ? compiled : join(root, 'scripts', `${scriptOf(name)}.ts`)
  return ELECTRON_RE.test(readFileSync(file, 'utf8'))
}

// every verify script is in exactly one area (plain tests: at most one); no stale or duplicate names
function mapProblems() {
  const problems = []
  const owner = new Map()
  for (const [area, names] of Object.entries(areas)) {
    for (const n of names) {
      if (!onDisk.includes(n)) problems.push(`area ${area}: ${n} has no scripts/verify-${n}.ts`)
      if (owner.has(n)) problems.push(`${n} is in two areas (${owner.get(n)}, ${area}); list it once and use alsoRun for the second area`)
      owner.set(n, area)
    }
  }
  for (const [area, names] of Object.entries(alsoRun)) {
    if (!areas[area]) problems.push(`alsoRun: unknown area ${area}`)
    for (const n of names) if (!onDisk.includes(n)) problems.push(`alsoRun ${area}: ${n} has no script`)
  }
  for (const n of skipUnlessNamed) if (!onDisk.includes(n)) problems.push(`skipUnlessNamed: ${n} has no script`)
  const unmapped = onDisk.filter((n) => !owner.has(n) && isElectron(n))
  if (unmapped.length) problems.push(`Electron tests in no area (add them to scripts/verify-areas.json): ${unmapped.join(', ')}`)
  return problems
}

const problems = mapProblems()
if (problems.length) fail(`verify-areas.json is not authoritative:\n  ${problems.join('\n  ')}`)

const plainNames = () => onDisk.filter((n) => !isElectron(n))

if (opt.listAreas) {
  const width = Math.max(...Object.keys(areas).map((a) => a.length))
  for (const [area, names] of Object.entries(areas)) {
    const extra = alsoRun[area] ?? []
    console.log(`${area.padEnd(width)}  ${names.length + extra.length} tests: ${[...names, ...extra].join(' ')}`)
  }
  const plain = plainNames()
  console.log(`\nplain-Node (derived, --node): ${plain.length} tests`)
  console.log(`total scripts: ${onDisk.length}; skip unless named: ${[...skipUnlessNamed].join(', ') || 'none'}`)
  process.exit(0)
}

// ---- selection ----
if (!opt.node && !opt.all && !opt.areas.length && !opt.only.length) fail(`nothing selected\n${HELP}`)
const picked = new Set()
if (opt.all) onDisk.forEach((n) => picked.add(n))
if (opt.node) plainNames().forEach((n) => picked.add(n))
for (const area of opt.areas) {
  if (!areas[area]) fail(`unknown area ${area}; areas: ${Object.keys(areas).join(', ')}`)
  ;[...areas[area], ...(alsoRun[area] ?? [])].forEach((n) => picked.add(n))
}
const named = new Set()
for (const raw of opt.only) {
  const n = strip(raw)
  if (!onDisk.includes(n) && !CAPTURES.includes(n)) fail(`unknown test ${raw}`)
  picked.add(n)
  named.add(n)
}
const selected = [...onDisk, ...CAPTURES].filter((n) => picked.has(n))

// ---- compile ----
const t0 = Date.now()
let compileWarning = ''
if (!opt.noCompile) {
  const tsc = process.env.BS_VERIFY_TSC || join(root, 'node_modules', 'typescript', 'bin', 'tsc')
  const r = spawnSync(process.execPath, [tsc, '-p', 'tsconfig.scripts.json', '--outDir', outDir], { cwd: root, encoding: 'utf8' })
  if (r.status !== 0) {
    // tsc still emits JS for files with type errors; another lane's work in progress must not block this lane, so warn and go on
    const lines = `${r.stdout ?? ''}${r.stderr ?? ''}`.split(String.fromCharCode(10)).filter(Boolean)
    compileWarning = `COMPILE ERRORS (${lines.length} lines, tests ran from the emitted JS; run npm run typecheck)`
    console.log(lines.slice(0, 20).join(String.fromCharCode(10)))
    console.log(compileWarning)
  }
} else if (!existsSync(join(root, outDir, 'scripts'))) fail(`--no-compile but ${outDir} does not exist`)

// ---- run ----
// A test proves something only when it says so: exit 0 AND a pass line. Exit 0 with no pass line (an app that relaunched and ended, a crash that swallowed the
// result) is FAIL (no result). A line starting "SKIP: <reason>" makes an exit-0 test a SKIP. Exported for scripts/verify-runner-honesty.ts.
const PASS_LINE = /(^|[^A-Za-z])(PASS|passed)\b/m
const SKIP_LINE = /^[ \t]*SKIP: *(.+)$/m
function judge(out, code, timedOut) {
  if (timedOut || code !== 0) return { status: 'FAIL' }
  const skip = SKIP_LINE.exec(out)
  if (skip) return { status: 'SKIP', reason: skip[1].trim() }
  if (!PASS_LINE.test(out)) return { status: 'FAIL', noResult: true }
  return { status: 'pass' }
}
const electronExe = require('electron')
function runOne(name) {
  return new Promise((resolve) => {
    const file = join(root, outDir, 'scripts', `${scriptOf(name)}.js`)
    if (!existsSync(file)) return resolve({ status: 'FAIL', secs: 0, out: `compiled file missing: ${file}` })
    const electron = isElectron(name)
    const env = { ...process.env, BS_LANE: opt.lane, BS_TEMP_PREFIX: `bs-${opt.lane}` }
    delete env.ELECTRON_RUN_AS_NODE
    if (!named.has(name)) delete env.BS_REAL_LIBS
    const start = Date.now()
    const child = spawn(electron ? electronExe : process.execPath, [file], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    const chunks = []
    let timedOut = false
    let done = false
    child.stdout.on('data', (d) => chunks.push(d))
    child.stderr.on('data', (d) => chunks.push(d))
    const timer = setTimeout(() => {
      timedOut = true
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'])
      else child.kill('SIGKILL')
    }, opt.timeout * 1000)
    const finish = (code, signal) => {
      if (done) return
      done = true
      clearTimeout(timer)
      const secs = (Date.now() - start) / 1000
      let out = Buffer.concat(chunks).toString('utf8')
      if (timedOut) out += `\n[verify] TIMEOUT after ${opt.timeout}s (killed)`
      const verdict = judge(out, code, timedOut)
      resolve({ ...verdict, secs, out, code: timedOut ? 'timeout' : (code ?? signal) })
    }
    child.on('error', (e) => { chunks.push(Buffer.from(String(e))); finish(1, null) })
    child.on('close', finish)
  })
}

const counts = { pass: 0, FAIL: 0, SKIP: 0 }
const failures = []
const skips = []
for (const name of selected) {
  if (skipUnlessNamed.has(name) && !named.has(name)) {
    counts.SKIP++
    console.log(`${name} SKIP 0.0`)
    continue
  }
  const r = await runOne(name)
  counts[r.status]++
  console.log(`${name} ${r.status}${r.status === 'FAIL' && r.code === 'timeout' ? ' (timeout)' : ''}${r.noResult ? ' (no result)' : ''} ${r.secs.toFixed(1)}`)
  if (r.status === 'FAIL') failures.push({ name, out: r.noResult ? `${r.out}\n[verify] exit 0 but no pass line ("passed" or "PASS"): FAIL (no result)` : r.out })
  if (r.status === 'SKIP') skips.push({ name, reason: r.reason })
}
for (const k of skips) console.log(`SKIP ${k.name}: ${k.reason}`)
for (const f of failures) console.log(`\n===== ${f.name} (full output) =====\n${f.out.trimEnd()}\n===== end ${f.name} =====`)
const total = ((Date.now() - t0) / 1000).toFixed(0)
console.log(`\nverify: ${selected.length} tests, ${counts.pass} pass, ${counts.FAIL} FAIL, ${counts.SKIP} SKIP, ${total}s total (lane ${opt.lane})${compileWarning ? '; WITH COMPILE ERRORS' : ''}${failures.length ? `; failed: ${failures.map((f) => f.name).join(', ')}` : ''}`)
// the compile folder of THIS lane only (R-7); --keep and --no-compile (which reuses it) leave it
if (!opt.keep && !opt.noCompile) rmSync(join(root, outDir), { recursive: true, force: true })
process.exit(counts.FAIL ? 1 : 0)
