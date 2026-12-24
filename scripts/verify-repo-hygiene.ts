// Repository hygiene (GH-3, GH-4, GH-7). Plain Node. The folder is not a git repository, so the files a `git add .` would take come from scripts/helpers/wouldBeCommitted.ts
// (it applies .gitignore). Checks: the list holds the app and its public files and no planner file, picture folder, library or oversize file; no file in it holds
// this computer's user name, a user-folder path, an email address (other than example.org / noreply) or the real library's name (read from .claude/hooks/guard.js).
//   npm run verify -- --node   or   npm run verify -- --only verify-repo-hygiene
import fs from 'node:fs'
import path from 'node:path'
import { realLibraryPattern, scanPersonalData } from './helpers/personalData'
import { listWouldBeCommitted } from './helpers/wouldBeCommitted'

const root = process.cwd()
let failures = 0
const check = (ok: boolean, label: string): void => {
  if (!ok) failures++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`)
}

const { files, unknownRules } = listWouldBeCommitted(root)
const rels = files.map((f) => f.rel)
const has = (prefix: string): boolean => rels.some((r) => r === prefix || r.startsWith(prefix))
const total = files.reduce((s, f) => s + f.size, 0)
console.log(`would be committed: ${files.length} files, ${(total / 1048576).toFixed(1)} MB`)
for (const f of [...files].sort((a, b) => b.size - a.size).slice(0, 10)) console.log(`  ${(f.size / 1048576).toFixed(2)} MB  ${f.rel}`)
for (const r of unknownRules) console.log(`  rule not understood (the helper ignores it, so it hides nothing): ${r}`)

// ---- 1. what is in, what is out
check(unknownRules.length === 0, 'every .gitignore rule is understood by the helper')
for (const need of ['src/', 'scripts/', 'schemas/', 'build/', 'package.json', 'THIRD_PARTY_NOTICES.md', 'CONTRIBUTING.md', '.gitignore']) check(has(need), `would be committed: ${need}`)
if (fs.existsSync(path.join(root, 'README.md'))) check(has('README.md'), 'would be committed: README.md')
else console.log('note: README.md does not exist yet (written by a later step)')
const publicRoot = new Set(['README.md', 'CHANGELOG.md', 'CONTRIBUTING.md', 'THIRD_PARTY_NOTICES.md'])
const rootMd = rels.filter((r) => !r.includes('/') && /\.(md|png)$/i.test(r) && !publicRoot.has(r))
check(rootMd.length === 0, `no planner Markdown or picture at the root (${rootMd.join(', ') || 'none'})`)
const leftOut = ['wave-', 'qa-shots/', 'release/', '.claude/', 'test-corpus/', 'Raw file examples/', 'G2I project/', 'floorplan/', 'Screenshot of errors/', 'Article claude draft', 'out/', 'out-scripts', 'node_modules/']
for (const p of leftOut) check(!rels.some((r) => r.startsWith(p) || r.includes(`/${p}`)), `left out: ${p}`)
check(!rels.some((r) => /\.sqlite/i.test(r) || /\.bak$/i.test(r) || /(^|\/)\.env/.test(r)), 'no library, backup or .env file')
const big = files.filter((f) => f.size > 50 * 1048576)
check(big.length === 0, `no file over 50 MB (${big.map((f) => f.rel).join(', ') || 'none'})`)

// ---- 2. personal data (the scan is shared with verify-docs: scripts/helpers/personalData.ts)
const libraryRe = realLibraryPattern(root)
if (!libraryRe) console.log('SKIP: .claude/hooks/guard.js is not in the repository, so the real library name check did not run')
const hits = scanPersonalData(root, rels, libraryRe)
for (const h of hits.slice(0, 40)) console.log(`  hit: ${h}`)
check(hits.length === 0, `no personal data in the files that would be committed (${hits.length} hits; the text itself is never printed)`)

console.log(failures === 0 ? 'verify-repo-hygiene: all checks passed' : `verify-repo-hygiene: ${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
