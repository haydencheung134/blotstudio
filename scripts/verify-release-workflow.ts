// Prompt 331 (spec Rev 348 RW-1..RW-8, RW-10) - the release build on GitHub, the SignPath configuration and the code signing policy. Plain Node, no network.
// The job conditions are run as a truth table (GitHub's expression syntax used here is also JavaScript); the two scripts of scripts/ci are run for real.
//   npm run verify -- --lane 331 --only release-workflow
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

// eslint-disable-next-line @typescript-eslint/no-require-imports
const yaml = require('js-yaml') as { load: (text: string) => unknown }
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DOMParser } = require('@xmldom/xmldom') as { DOMParser: new (o: object) => { parseFromString: (t: string, m: string) => XmlNode } }
interface XmlNode { documentElement: XmlNode; nodeType: number; localName: string; namespaceURI: string; childNodes: ArrayLike<XmlNode>; getAttribute: (n: string) => string }
type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

let failures = 0
const check = (ok: boolean, label: string, detail = ''): void => {
  if (!ok) failures++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${!ok && detail ? `: ${detail}` : ''}`)
}
const read = (rel: string): string => (fs.existsSync(rel) ? fs.readFileSync(rel, 'utf8').replace(/\r\n/g, '\n') : '')

function workflow(): void {
  const wf = yaml.load(read('.github/workflows/release.yml')) as J
  const jobs = wf.jobs as Record<string, J>
  const { build, sign, release } = jobs
  const steps = (j: J): J[] => j.steps as J[]
  const uses = (j: J, action: string): J | undefined => steps(j).find((s) => String(s.uses ?? '').toLowerCase().startsWith(`${action}@`))
  const runs = (j: J): string => steps(j).map((s) => String(s.run ?? '')).join('\n')

  // RW-1
  check(wf.name === 'Release', 'the workflow is named Release')
  check(Object.keys(wf.on).sort().join() === 'push,workflow_dispatch' && JSON.stringify(wf.on.push) === '{"tags":["v*"]}', 'triggers: a pushed tag v* and workflow_dispatch only', JSON.stringify(wf.on))
  const input = wf.on.workflow_dispatch.inputs.sign
  check(input.type === 'boolean' && input.default === false, 'input sign is a boolean, off by default')
  check(Object.keys(jobs).join() === 'build,sign,release', 'jobs: build, sign, release')
  check(Object.values(jobs).every((j) => j['runs-on'] === 'windows-latest'), 'every job runs on windows-latest (GitHub-hosted)')
  const allUses = Object.values(jobs).flatMap(steps).flatMap((s) => (s.uses ? [String(s.uses)] : []))
  check(allUses.every((u) => /^(actions\/[a-z-]+@v([4-9]|\d\d)|signpath\/github-action-submit-signing-request@v3)$/.test(u)), 'only GitHub actions of v4 or later and the SignPath action v3', allUses.join())
  check(JSON.stringify(wf.permissions) === '{"contents":"read"}' && JSON.stringify(build.permissions) === '{"contents":"read"}', 'the workflow and the build job only read')
  check(JSON.stringify(sign.permissions) === '{"actions":"read","contents":"read"}', 'the signing job reads contents and actions')
  check(JSON.stringify(release.permissions) === '{"contents":"write"}', 'only the release job writes')

  // RW-2, RW-3
  check(build['timeout-minutes'] === 45 && uses(build, 'actions/setup-node')?.with['node-version'] === 24, 'build: 45 minutes, Node 24')
  const order = ['scripts/ci/check-tag.mjs', 'npm ci', 'npm run dist:win -- --publish never', 'npm run verify -- --only mcp-packaged'].map((t) => runs(build).indexOf(t))
  check(order.every((n, i) => n >= 0 && (i === 0 || n > order[i - 1])), 'build: tag check, npm ci, installer (never published), check of the built app, in this order', order.join())
  check(steps(build).find((s) => String(s.run).includes('check-tag.mjs'))?.if === "github.event_name == 'push'", 'build: the tag is checked on tag builds')
  check(steps(build).filter((s) => String(s.run).includes(' -- --')).every((s) => s.shell === 'bash'), 'build: options for an npm script are passed from bash (PowerShell can drop the --)')
  check(runs(build).includes("'1 pass, 0 FAIL, 0 SKIP'"), 'build: a skipped check of the built app is an error')
  const up = uses(build, 'actions/upload-artifact')
  check(up?.with.name === 'installer-unsigned' && up.with['retention-days'] === 7 && up.with['if-no-files-found'] === 'error', 'build: artifact installer-unsigned, kept 7 days')
  check(build.outputs['artifact-id'] === `\${{ steps.${up?.id}.outputs.artifact-id }}`, 'build: the artifact id is an output')

  // RW-4
  const sp = uses(sign, 'signpath/github-action-submit-signing-request')?.with ?? {}
  const expected: Record<string, unknown> = {
    'api-token': '${{ secrets.SIGNPATH_API_TOKEN }}',
    'organization-id': '${{ vars.SIGNPATH_ORGANIZATION_ID }}',
    'project-slug': "${{ vars.SIGNPATH_PROJECT_SLUG || 'blotstudio' }}",
    'signing-policy-slug': "${{ vars.SIGNPATH_SIGNING_POLICY_SLUG || 'release-signing' }}",
    'artifact-configuration-slug': "${{ vars.SIGNPATH_ARTIFACT_CONFIGURATION_SLUG || 'installer' }}",
    'github-artifact-id': '${{ needs.build.outputs.artifact-id }}',
    'wait-for-completion': true,
    'wait-for-completion-timeout-in-seconds': 21000
  }
  for (const [k, v] of Object.entries(expected)) check(sp[k] === v, `sign: ${k}`, String(sp[k]))
  check(String(sp.parameters).trim() === 'version: "${{ needs.build.outputs.version }}"', 'sign: the version parameter')
  check(sign['timeout-minutes'] === 360 && sp['wait-for-completion-timeout-in-seconds'] < 360 * 60, 'sign: 6 hours, the wait ends just before')
  check(uses(sign, 'actions/upload-artifact')?.with.name === 'installer-signed' && runs(sign).includes('Get-AuthenticodeSignature'), 'sign: the signature is checked, artifact installer-signed')

  // RW-4, RW-5: when each job runs
  const when = (job: J, event: string, inputSign: boolean, org: string, buildResult: string, signResult: string): boolean =>
    Boolean(new Function('vars', 'github', 'inputs', 'needs', 'cancelled', `return ${String(job.if).replace(/^\$\{\{|\}\}$/g, '')}`)(
      { SIGNPATH_ORGANIZATION_ID: org }, { event_name: event }, { sign: inputSign }, { build: { result: buildResult }, sign: { result: signResult } }, () => false))
  const signs = (event: string, inputSign: boolean, org: string): boolean => when(sign, event, inputSign, org, 'success', '')
  check(signs('push', false, 'org') && signs('workflow_dispatch', true, 'org'), 'sign runs: a tag, or a test build with sign on')
  check(!signs('workflow_dispatch', false, 'org') && !signs('push', false, '') && !signs('workflow_dispatch', true, ''), 'sign is skipped: a plain test build, or no organization id')
  const releases = (event: string, b: string, s: string): boolean => when(release, event, false, 'org', b, s)
  check(sign.needs === 'build' && release.needs.join() === 'build,sign', 'the jobs wait for each other')
  check(releases('push', 'success', 'success') && releases('push', 'success', 'skipped'), 'release runs: a tag, signed or with signing not set up')
  check(!releases('workflow_dispatch', 'success', 'success') && !releases('push', 'failure', 'skipped') && !releases('push', 'success', 'failure') && !releases('push', 'success', 'cancelled'), 'no release: a test build, a failed build, a refused signing')

  // RW-5
  const r = runs(release)
  check(uses(release, 'actions/download-artifact')?.with.name === "${{ needs.sign.result == 'success' && 'installer-signed' || 'installer-unsigned' }}", 'release: the signed installer when there is one')
  check(/gh release create "\$TAG" --draft /.test(r) && r.includes('--title "BlotStudio ${TAG#v}"') && /"\$TAG" == \*-\* \]\]; then options\+=\(--prerelease\)/.test(r), 'release: a draft with its title; a tag with a dash is a prerelease')
  check(!/gh release edit|--draft=false|--latest/.test(r), 'release: never published, an existing text never changed')
  check(r.includes('gh release view "$TAG"') && r.trim().endsWith('gh release upload "$TAG" installer/*.exe --clobber'), 'release: the installer is attached, or replaced')
  check(Object.values(jobs).every((j) => !/\$\{\{/.test(runs(j))), 'no ${{ }} inside a script (a tag name cannot become a command)')
}

function scripts(): void {
  const node = (...args: string[]): { code: number | null; out: string; err: string } => {
    const p = spawnSync(process.execPath, args, { encoding: 'utf8' })
    return { code: p.status, out: p.stdout.replace(/\r\n/g, '\n'), err: p.stderr }
  }
  const { version } = JSON.parse(read('package.json')) as { version: string }
  const tag = (t: string): ReturnType<typeof node> => node('scripts/ci/check-tag.mjs', t)
  check(tag(`v${version}`).code === 0 && tag(`v${version}-rc.1`).code === 0, 'tag check: the version, and a test tag of it, pass')
  const bad = tag('v99.0.0')
  check(bad.code === 1 && bad.err.includes(`Tag v99.0.0 does not match package.json version ${version}`), 'tag check: another version fails with the sentence', bad.err)
  check(tag(`v${version}0`).code === 1 && tag('').code === 1, 'tag check: a longer number and an empty tag fail')

  const smart = 'If Windows shows "Windows protected your PC", click More info > Run anyway: this installer is not code-signed yet.'
  const policy = '[Code signing policy](https://github.com/haydencheung134/blotstudio/blob/main/docs/code-signing.md)'
  const unsigned = node('scripts/ci/release-notes.mjs', '0.3.11', '--unsigned')
  const signed = node('scripts/ci/release-notes.mjs', '0.3.11')
  check(unsigned.code === 0 && unsigned.out.startsWith('### Added') && unsigned.out.includes('- Licence: GPL-3.0.') && !unsigned.out.includes('## [') && !unsigned.out.includes('Welcome page inside Prepare'), 'notes: the section of that version only')
  check(unsigned.out.includes(smart) && unsigned.out.includes(policy), 'notes, unsigned: the SmartScreen line and the policy link')
  check(!signed.out.includes(smart) && signed.out.includes(policy), 'notes, signed: the policy link only')
  check(node('scripts/ci/release-notes.mjs', '0.3.1').out !== signed.out && node('scripts/ci/release-notes.mjs', '99.0.0').code === 1, 'notes: 0.3.1 is not 0.3.11; an unknown version fails')
}

function signpathXml(): void {
  const problems: string[] = []
  const doc = new DOMParser({ onError: (_level: string, msg: string) => problems.push(msg) }).parseFromString(read('.signpath/artifact-configuration.xml'), 'text/xml')
  const kids = (n: XmlNode): XmlNode[] => Array.from(n.childNodes).filter((c) => c.nodeType === 1)
  const names = (n: XmlNode): string => kids(n).map((k) => k.localName).join()
  const root = doc.documentElement
  check(problems.length === 0 && root.localName === 'artifact-configuration' && root.namespaceURI === 'http://signpath.io/artifact-configuration/v1' && names(root) === 'parameters,zip-file', 'SignPath XML: well formed, a zip file at the root', problems.join())
  const [parameters, zip] = kids(root)
  const parameter = kids(parameters)[0]
  check(parameter.getAttribute('name') === 'version' && parameter.getAttribute('required') === 'true', 'SignPath XML: the version parameter is required')
  const pe = kids(zip)[0]
  check(names(zip) === 'pe-file' && names(pe) === 'authenticode-sign' && pe.getAttribute('path') === 'BlotStudio Setup *.exe', 'SignPath XML: one file, the installer, is signed')
  check(pe.getAttribute('product-name') === 'BlotStudio' && pe.getAttribute('product-version') === '${version}', 'SignPath XML: product name and version enforced')
  check(/^productName: BlotStudio$/m.test(read('electron-builder.yml')), 'electron-builder writes the same product name')
}

function documents(): void {
  const page = read('docs/code-signing.md').split('\n')
  for (const line of [
    '# Code signing policy',
    'Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org)',
    '- Committers and reviewers: [haydencheung134](https://github.com/haydencheung134)',
    '- Approvers: [haydencheung134](https://github.com/haydencheung134)',
    'This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it.'
  ]) check(page.includes(line), `policy page: ${line.slice(0, 60)}`)
  // the third link of the contract, in the release notes, is checked with the notes above
  for (const [file, target] of [['README.md', 'docs/code-signing.md'], ['docs/install.md', 'code-signing.md']]) check(read(file).includes(`[Code signing policy](${target})`), `${file} links the policy`)
  const contributing = read('CONTRIBUTING.md')
  check(contributing.includes('licensed under GPL-3.0-only') && contributing.includes('Pull requests from people who are not committers are reviewed by a maintainer before they are merged.') && contributing.includes('\n## Releasing\n'), 'CONTRIBUTING: licence, review line, Releasing')
  const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]))
  const commercial = ['README.md', 'CONTRIBUTING.md', ...walk('docs').filter((f) => f.endsWith('.md'))].filter((f) => /commercial (edition|licen)|dual.licen|under other terms/i.test(read(f)))
  check(commercial.length === 0, 'no commercial edition or second licence in the documents', commercial.join())
}

for (const [name, part] of Object.entries({ workflow, scripts, signpathXml, documents })) {
  try {
    part()
  } catch (error) {
    check(false, name, String(error))
  }
}
console.log(failures === 0 ? 'verify-release-workflow: all checks passed' : `verify-release-workflow: ${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
