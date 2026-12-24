// Plain Node. scripts/verify-areas.json is authoritative: every verify-*.ts is mapped, nothing stale, no test in two areas.
import * as fs from 'fs'
import * as path from 'path'

// compiled to <outDir>/scripts/verify-test-map.js; run from the project root
const scriptsDir = path.join(process.cwd(), 'scripts')
const problems: string[] = []
function check(ok: boolean, message: string): void {
  if (!ok) problems.push(message)
}

const onDisk = fs.readdirSync(scriptsDir).filter((f) => /^verify-.+\.ts$/.test(f)).map((f) => f.slice(7, -3))
const data = JSON.parse(fs.readFileSync(path.join(scriptsDir, 'verify-areas.json'), 'utf8')) as {
  areas: Record<string, string[]>
  alsoRun?: Record<string, string[]>
  skipUnlessNamed?: string[]
}
// built from pieces so that this file's own source does not match the pattern (it would be classed as an Electron test)
const MODULE = 'electron'
const ELECTRON_RE = new RegExp(`from '${MODULE}'|require\\(['"]${MODULE}['"]\\)`)
const isElectron = (name: string): boolean => ELECTRON_RE.test(fs.readFileSync(path.join(scriptsDir, `verify-${name}.ts`), 'utf8'))

const owner = new Map<string, string>()
for (const [area, names] of Object.entries(data.areas)) {
  check(names.length > 0, `area ${area} is empty`)
  for (const n of names) {
    check(onDisk.includes(n), `area ${area}: ${n} has no scripts/verify-${n}.ts`)
    check(!owner.has(n), `${n} is in two areas (${owner.get(n)}, ${area})`)
    owner.set(n, area)
  }
}
for (const [area, names] of Object.entries(data.alsoRun ?? {})) {
  check(area in data.areas, `alsoRun: unknown area ${area}`)
  for (const n of names) {
    check(onDisk.includes(n), `alsoRun ${area}: ${n} has no script`)
    check(owner.has(n) && owner.get(n) !== area, `alsoRun ${area}: ${n} must be owned by a different area`)
  }
}
for (const n of data.skipUnlessNamed ?? []) check(onDisk.includes(n), `skipUnlessNamed: ${n} has no script`)
const unmapped = onDisk.filter((n) => !owner.has(n) && isElectron(n))
check(unmapped.length === 0, `Electron tests in no area: ${unmapped.join(', ')}`)

if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}
const plain = onDisk.filter((n) => !isElectron(n)).length
console.log(`verify-test-map: ${onDisk.length} scripts (${onDisk.length - plain} Electron, ${plain} plain), ${owner.size} in areas, all mapped: checks passed`)
