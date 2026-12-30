// node scripts/ci/release-notes.mjs <version> [--unsigned]
// Prints the text of a GitHub release: that version's section of CHANGELOG.md, then the footer. Used by .github/workflows/release.yml.
import { readFileSync, realpathSync } from 'node:fs'
import { fileURLToPath, URL } from 'node:url'
import console from 'node:console'
import process from 'node:process'

const POLICY_URL = 'https://github.com/haydencheung134/blotstudio/blob/main/docs/code-signing.md'
const UNSIGNED_LINE = 'If Windows shows "Windows protected your PC", click More info > Run anyway: this installer is not code-signed yet.'

// the lines between `## [<version>]` and the next `## `; null when the version has no section or an empty one
export function changelogSection(version) {
  const lines = readFileSync(new URL('../../CHANGELOG.md', import.meta.url), 'utf8').split(/\r?\n/)
  const start = lines.findIndex((l) => l.startsWith(`## [${version}]`))
  if (start < 0) return null
  const length = lines.slice(start + 1).findIndex((l) => l.startsWith('## '))
  return lines.slice(start + 1, length < 0 ? undefined : start + 1 + length).join('\n').trim() || null
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [version, flag] = process.argv.slice(2)
  const section = changelogSection(version)
  if (section === null) {
    console.error(`CHANGELOG.md has no section for ${version}`)
    process.exit(1)
  }
  console.log([section, '---', ...(flag === '--unsigned' ? [UNSIGNED_LINE] : []), `[Code signing policy](${POLICY_URL})`].join('\n\n'))
}
