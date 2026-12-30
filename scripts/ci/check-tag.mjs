// node scripts/ci/check-tag.mjs <tag>
// Stops a release build whose tag does not name the version of package.json, or whose version has no CHANGELOG.md section (else the build would fail only after
// the signing request was approved). A test tag may add a suffix to the version: v1.2.3-rc.1 builds version 1.2.3.
import { readFileSync } from 'node:fs'
import { URL } from 'node:url'
import console from 'node:console'
import process from 'node:process'
import { changelogSection } from './release-notes.mjs'

const tag = process.argv[2] ?? ''
const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
const problems = []
if (tag !== `v${version}` && !tag.startsWith(`v${version}-`)) problems.push(`Tag ${tag} does not match package.json version ${version}`)
if (changelogSection(version) === null) problems.push(`CHANGELOG.md has no section for ${version}`)
for (const p of problems) console.error(p)
if (problems.length) process.exit(1)
console.log(`Tag ${tag}: version ${version}`)
