// Plain Node (run with --node). The runner is honest (TR-1..TR-3): exit 0 with no pass line is FAIL (no result), an internal SKIP is a SKIP, a pass line is a PASS,
// exit 1 is FAIL; and the cleanup removes only the lane's own compile folder. Fixture tests live in a temp project, never in scripts/.
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { spawnSync } from 'child_process'

let failures = 0
function check(ok: boolean, message: string): void {
  if (!ok) failures++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`)
}

const projectRoot = process.cwd()
const runner = path.join(projectRoot, 'scripts', 'run-verify.mjs')
const tsc = path.join(projectRoot, 'node_modules', 'typescript', 'bin', 'tsc')
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-honesty-'))
const scriptsDir = path.join(temp, 'scripts')
fs.mkdirSync(scriptsDir)

const D = 'declare const process: { exit(code: number): never }\ndeclare const console: { log(...a: unknown[]): void }\n'
const fixtures: Record<string, string> = {
  silent: 'process.exit(0)',
  passes: "console.log('verify-passes: all checks passed')",
  skips: "console.log('SKIP: the corpus is not on this machine')\nprocess.exit(0)",
  fails: "console.log('verify-fails: 1 check FAILED')\nprocess.exit(1)",
  quiet1: 'process.exit(1)',
  upper: "console.log('verify-upper: PASS')"
}
for (const [name, body] of Object.entries(fixtures)) fs.writeFileSync(path.join(scriptsDir, `verify-${name}.ts`), `${D}${body}\n`)
// FX-7 (Prompt 344): the screenshot script is no test, but the runner starts it when it is named
fs.writeFileSync(path.join(scriptsDir, 'capture-docs-screenshots.ts'), `${D}console.log('capture-docs-screenshots: all checks passed')\n`)
fs.writeFileSync(path.join(scriptsDir, 'verify-areas.json'), JSON.stringify({ areas: {}, alsoRun: {}, skipUnlessNamed: [] }))
fs.writeFileSync(
  path.join(temp, 'tsconfig.scripts.json'),
  JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'CommonJS', strict: true, skipLibCheck: true, types: [], rootDir: '.', outDir: 'out-scripts' }, include: ['scripts/**/*.ts'] })
)

function run(lane: string, only: string, extra: string[] = []): { out: string; code: number | null } {
  const r = spawnSync(process.execPath, [runner, '--lane', lane, '--only', only, '--timeout', '60', ...extra], {
    cwd: temp,
    encoding: 'utf8',
    env: { ...process.env, BS_VERIFY_ROOT: temp, BS_VERIFY_TSC: tsc }
  })
  return { out: `${r.stdout}${r.stderr}`, code: r.status }
}
const line = (out: string, name: string): string => out.split('\n').find((l) => l.startsWith(`${name} `)) ?? ''

try {
  // the other lane's folder must survive this lane's cleanup
  const other = path.join(temp, 'out-scripts-9247')
  fs.mkdirSync(other)
  fs.writeFileSync(path.join(other, 'keep.txt'), 'x')

  const a = run('9246', 'silent,passes,skips,upper')
  check(/^silent FAIL \(no result\)/.test(line(a.out, 'silent')), `exit 0 with no output reads FAIL (no result): "${line(a.out, 'silent')}"`)
  check(/^passes pass /.test(line(a.out, 'passes')), `a pass line reads PASS: "${line(a.out, 'passes')}"`)
  check(/^upper pass /.test(line(a.out, 'upper')), `a PASS line reads PASS: "${line(a.out, 'upper')}"`)
  check(/^skips SKIP /.test(line(a.out, 'skips')), `SKIP: <reason> reads SKIP: "${line(a.out, 'skips')}"`)
  check(a.out.includes('SKIP skips: the corpus is not on this machine'), 'the skip is listed with its reason')
  check(/verify: 4 tests, 2 pass, 1 FAIL, 1 SKIP/.test(a.out), 'the last line counts pass, FAIL and SKIP')
  check(a.code === 1, `a no-result test makes the run exit 1 (${a.code})`)
  check(!fs.existsSync(path.join(temp, 'out-scripts-9246')), 'the lane compile folder is deleted at the end')
  check(fs.existsSync(path.join(other, 'keep.txt')), "another lane's folder is untouched")

  const b = run('9246', 'fails,quiet1')
  check(/^fails FAIL /.test(line(b.out, 'fails')) && !/no result/.test(line(b.out, 'fails')), `exit 1 reads FAIL: "${line(b.out, 'fails')}"`)
  check(/^quiet1 FAIL /.test(line(b.out, 'quiet1')), `exit 1 with no output reads FAIL: "${line(b.out, 'quiet1')}"`)

  const s = run('9246', 'capture-docs-screenshots')
  check(/^capture-docs-screenshots pass /.test(line(s.out, 'capture-docs-screenshots')) && s.code === 0, `the screenshot script runs by name: "${line(s.out, 'capture-docs-screenshots')}"`)
  check(!spawnSync(process.execPath, [runner, '--list-areas'], { cwd: temp, encoding: 'utf8', env: { ...process.env, BS_VERIFY_ROOT: temp } }).stdout.includes('capture-docs'), 'and is in no list of tests, so nothing starts it by itself')

  const c = run('9246', 'skips,passes')
  check(c.code === 0 && /1 SKIP/.test(c.out), `a skip is not a failure of the run (exit ${c.code})`)

  const k = run('9246', 'passes', ['--keep'])
  check(fs.existsSync(path.join(temp, 'out-scripts-9246', 'scripts', 'verify-passes.js')), '--keep leaves the compile folder')
  const help = spawnSync(process.execPath, [runner, '--help'], { encoding: 'utf8' }).stdout
  check(/out-scripts-<lane>/.test(help) && /--keep/.test(help), 'the help text says the lane folder is deleted unless --keep')
  void k
} finally {
  fs.rmSync(temp, { recursive: true, force: true })
}

if (failures > 0) {
  console.log(`verify-runner-honesty: ${failures} check(s) FAILED`)
  process.exit(1)
}
console.log('verify-runner-honesty: all checks passed')
