// The GH-4 personal-data scan (spec Rev 316), shared by verify-repo-hygiene and verify-docs: a text file must not hold this computer's user name, a user-folder path,
// an email address (other than example.org / noreply) or the real library's name (read from .claude/hooks/guard.js when that file exists). The text itself is never returned.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const TEXT = /\.(ts|tsx|js|mjs|cjs|json|md|yml|yaml|html|css|txt|nsh|py|svg|gitignore)$/i
const standIns = new Set(['me', 'you', 'user', 'username', 'name', 'someone', 'public', 'default', 'example', 'yourname', '<name>', '<you>', '<user>', 'x', 'u', 'lab', 'o'])
const pathRe = /(?:[A-Za-z]:[\\/]+|(?<![\w.~-])\/)Users[\\/]+([^\\/\s'"`)\]}>,;:*|]+)/g
const emailRe = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/g

// null = the real library's name could not be read (guard.js is not in the repository): the caller prints SKIP
export function realLibraryPattern(root: string): RegExp | null {
  const guardPath = path.join(root, '.claude', 'hooks', 'guard.js')
  if (!fs.existsSync(guardPath)) return null
  const m = /const REAL_LIBRARY = \/([^/]+)\//.exec(fs.readFileSync(guardPath, 'utf8'))
  return m ? new RegExp(m[1], 'i') : null
}

export function readTextFile(root: string, rel: string): string | null {
  if (!TEXT.test(rel) && rel !== '.gitignore') return null
  const buf = fs.readFileSync(path.join(root, rel))
  return buf.includes(0) ? null : buf.toString('utf8')
}

// returns `<file>:<line> <what>` for every hit
// Wave 326 end check: the one public name the contract wants shown (P329 FR-9 `Created by <login>`, the GitHub repository's owner) is declared once, as
// CITE_AUTHOR_LOGIN in src/shared/citeStatement.ts. Only that exact login is let through the user-name check (it can contain this computer's user name);
// the user name on its own, anywhere else, is still a hit. null when the line is missing.
export function publicLogin(root: string): string | null {
  const file = path.join(root, 'src', 'shared', 'citeStatement.ts')
  if (!fs.existsSync(file)) return null
  const m = /export const CITE_AUTHOR_LOGIN = '([A-Za-z0-9-]+)'/.exec(fs.readFileSync(file, 'utf8'))
  return m ? m[1].toLowerCase() : null
}

// Prompt 331: the licence's copyright line names its holder in public on purpose (spec Rev 347), in electron-builder.yml and README.md. Only a line that is exactly
// that text is let through the user-name check. null when electron-builder.yml has none.
function copyrightLine(root: string): string | null {
  const file = path.join(root, 'electron-builder.yml')
  return fs.existsSync(file) ? (/^copyright: (Copyright \(C\) .+?)\r?$/m.exec(fs.readFileSync(file, 'utf8'))?.[1] ?? null) : null
}

export function scanPersonalData(root: string, rels: string[], libraryRe: RegExp | null): string[] {
  const user = os.userInfo().username
  const login = publicLogin(root)
  const copyright = copyrightLine(root)
  const hits: string[] = []
  for (const rel of rels) {
    const text = readTextFile(root, rel)
    if (text === null) continue
    text.split(/\r?\n/).forEach((line, i) => {
      const where = `${rel}:${i + 1}`
      const lower = copyright && (line === copyright || line === `copyright: ${copyright}`) ? '' : line.toLowerCase()
      const forUser = login ? lower.split(login).join(' ') : lower
      if (user && forUser.includes(user.toLowerCase())) hits.push(`${where} user name`)
      if (libraryRe && libraryRe.test(line)) hits.push(`${where} real library name`)
      for (const m of line.matchAll(pathRe)) if (!standIns.has(m[1].toLowerCase()) && !/^[%$<{]/.test(m[1])) hits.push(`${where} user-folder path`)
      // package-lock.json is machine-written text from the public registry (its deprecation notes look like addresses): not scanned for email
      for (const m of rel === 'package-lock.json' ? [] : line.matchAll(emailRe)) {
        const full = m[0].toLowerCase()
        if (!/(^|\.)example\.(org|com|net)$/.test(m[1].toLowerCase()) && !/noreply/.test(full)) hits.push(`${where} email address`)
      }
    })
  }
  return hits
}
