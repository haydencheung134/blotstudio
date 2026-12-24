// Lists the files a `git add .` would take, by applying .gitignore to the folder tree (the folder is not a git repository, so `git status` cannot say).
// Plain Node. Understands the common pattern forms: comments, leading `/`, trailing `/`, `*`, `?`, `**`, `!`. A rule it does not understand
// (a `[...]` class or a backslash) counts as "include nothing, ignore nothing" and is returned in `unknownRules`, so nothing is hidden silently.
// Run by hand: node out-scripts-NNN/scripts/helpers/wouldBeCommitted.js
import fs from 'node:fs'
import path from 'node:path'

export interface CommitFile {
  rel: string
  size: number
}

interface Rule {
  source: string
  negate: boolean
  dirOnly: boolean
  re: RegExp
}

function globToRegex(glob: string): string {
  let out = ''
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i++
        if (glob[i + 1] === '/') {
          i++
          out += '(?:.*/)?'
        } else out += '.*'
      } else out += '[^/]*'
    } else if (c === '?') out += '[^/]'
    else out += c.replace(/[.+^${}()|\\]/g, '\\$&')
  }
  return out
}

export function parseIgnore(text: string): { rules: Rule[]; unknownRules: string[] } {
  const rules: Rule[] = []
  const unknownRules: string[] = []
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.replace(/\s+$/, '')
    if (!line || line.startsWith('#')) continue
    if (/[[\\]/.test(line)) {
      unknownRules.push(line)
      continue
    }
    const negate = line.startsWith('!')
    if (negate) line = line.slice(1)
    const dirOnly = line.endsWith('/')
    if (dirOnly) line = line.slice(0, -1)
    const anchored = line.startsWith('/') || line.includes('/')
    if (line.startsWith('/')) line = line.slice(1)
    const body = globToRegex(line)
    const re = new RegExp(anchored ? `^${body}$` : `^(?:.*/)?${body}$`)
    rules.push({ source: raw, negate, dirOnly, re })
  }
  return { rules, unknownRules }
}

function isIgnored(rel: string, isDir: boolean, rules: Rule[]): boolean {
  let ignored = false
  for (const r of rules) {
    if (r.dirOnly && !isDir) continue
    if (r.re.test(rel)) ignored = !r.negate
  }
  return ignored
}

export function listWouldBeCommitted(root: string): { files: CommitFile[]; unknownRules: string[] } {
  const gi = path.join(root, '.gitignore')
  const { rules, unknownRules } = parseIgnore(fs.existsSync(gi) ? fs.readFileSync(gi, 'utf8') : '')
  const files: CommitFile[] = []
  const walk = (dir: string, relDir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === '.git') continue
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        // an ignored folder is never entered: git cannot re-include a file below it
        if (!isIgnored(rel, true, rules)) walk(full, rel)
      } else if (entry.isFile() && !isIgnored(rel, false, rules)) files.push({ rel, size: fs.statSync(full).size })
    }
  }
  walk(root, '')
  files.sort((a, b) => (a.rel < b.rel ? -1 : 1))
  return { files, unknownRules }
}

if (require.main === module) {
  const root = path.resolve(process.argv[2] ?? process.cwd())
  const { files, unknownRules } = listWouldBeCommitted(root)
  const total = files.reduce((s, f) => s + f.size, 0)
  console.log(`${files.length} files, ${(total / 1048576).toFixed(1)} MB`)
  for (const f of [...files].sort((a, b) => b.size - a.size).slice(0, 10)) console.log(`${(f.size / 1048576).toFixed(2)} MB  ${f.rel}`)
  for (const r of unknownRules) console.log(`UNKNOWN RULE (not applied): ${r}`)
}
