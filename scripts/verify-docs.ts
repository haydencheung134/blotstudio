// Documentation check (spec Rev 316 DOC-8). Plain Node, in no area (it runs with --node). For README.md, CONTRIBUTING.md, CHANGELOG.md and every docs/**/*.md:
//   - every relative link points at a file that exists, and an anchor at a heading that exists; every picture referenced exists; every picture in docs/images is used;
//   - no prompt number, wave name or spec id in the text (public documents carry none of the planner's process);
//   - the GH-4 personal-data rules of verify-repo-hygiene (scripts/helpers/personalData.ts);
//   - every backticked UI label in docs/guide, docs/faq.md and docs/tutorial.md is a string in src/renderer or src/shared (LABEL_ALLOW lists the labels built at run time, with reasons).
// PLANNED lists the pages a later step writes: a link to one of them may be missing until it exists. Every page is written now, so the list is empty and the check fails on any planned page.
//   npm run verify -- --only verify-docs
import fs from 'node:fs'
import path from 'node:path'
import { realLibraryPattern, scanPersonalData } from './helpers/personalData'

const root = process.cwd()
let failures = 0
const check = (ok: boolean, label: string): void => {
  if (!ok) failures++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`)
}

// pages a later prompt writes (relative to the repository root); a link to one is allowed to be missing until the list is emptied
const PLANNED: string[] = []

// capital-letter-dash-number terms that are real words, not a planner's ids (each with its reason)
const SPEC_ID_ALLOW: Record<string, string> = {
  'UTF-8': 'a text encoding',
  'SHA-256': 'the hash named in the passport and the review package identifier',
  'SHA-1': 'a hash name',
  'GPL-3': 'the licence GPL-3.0'
}

const walk = (dir: string): string[] => {
  const out: string[] = []
  if (!fs.existsSync(dir)) return out
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...walk(p))
    else out.push(p)
  }
  return out
}
const rel = (p: string): string => path.relative(root, p).split(path.sep).join('/')

const docFiles = [...['README.md', 'CONTRIBUTING.md', 'CHANGELOG.md'].map((f) => path.join(root, f)), ...walk(path.join(root, 'docs')).filter((f) => f.endsWith('.md'))].filter((f) => fs.existsSync(f))
const imageFiles = walk(path.join(root, 'docs', 'images')).filter((f) => /\.(png|jpe?g|gif|svg)$/i.test(f))
check(docFiles.length > 0 && fs.existsSync(path.join(root, 'README.md')) && fs.existsSync(path.join(root, 'CHANGELOG.md')), `the front-door files exist (${docFiles.length} Markdown files checked)`)

// text without fenced code blocks (a link-like text in a code sample is not a link)
const withoutFences = (text: string): string => text.replace(/^(```|~~~)[\s\S]*?^\1[^\n]*$/gm, (m) => m.replace(/[^\n]/g, ' '))

const slug = (heading: string): string =>
  heading
    .replace(/`/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s/g, '-')
const anchorsOf = (text: string): Set<string> => {
  const seen = new Map<string, number>()
  const out = new Set<string>()
  for (const m of withoutFences(text).matchAll(/^#{1,6}\s+(.+?)\s*#*\s*$/gm)) {
    const base = slug(m[1])
    const n = seen.get(base) ?? 0
    seen.set(base, n + 1)
    out.add(n === 0 ? base : `${base}-${n}`)
  }
  return out
}

const referencedImages = new Set<string>()
const linkProblems: string[] = []
let linkCount = 0
let plannedSeen = 0
for (const file of docFiles) {
  const text = fs.readFileSync(file, 'utf8')
  const clean = withoutFences(text)
  // inline links and pictures: [text](target) and ![alt](target); a target may have a "title" after a space
  for (const m of clean.matchAll(/(!?)\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
    const isImage = m[1] === '!'
    const target = m[2]
    if (/^(https?:|mailto:)/i.test(target)) continue
    linkCount++
    const [pathPart, anchor] = target.split('#')
    const where = `${rel(file)}: ${target}`
    const targetFile = pathPart === '' ? file : path.resolve(path.dirname(file), decodeURIComponent(pathPart))
    const targetRel = rel(targetFile)
    if (isImage) referencedImages.add(targetRel)
    if (!fs.existsSync(targetFile)) {
      if (PLANNED.includes(targetRel)) {
        plannedSeen++
        continue
      }
      linkProblems.push(`${where} (no such ${isImage ? 'picture' : 'file'})`)
      continue
    }
    if (anchor !== undefined && anchor !== '' && targetFile.endsWith('.md')) {
      if (!anchorsOf(fs.readFileSync(targetFile, 'utf8')).has(anchor.toLowerCase())) linkProblems.push(`${where} (no heading for the anchor)`)
    }
  }
  // HTML pictures: <img src="target"> (the logo in the README headings, Prompt 304)
  for (const m of clean.matchAll(/<(?:img|source)\b[^>]*\b(?:src|srcset)="([^"]+)"/gi)) {
    if (/^(https?:|data:)/i.test(m[1])) continue
    linkCount++
    const targetFile = path.resolve(path.dirname(file), decodeURIComponent(m[1]))
    referencedImages.add(rel(targetFile))
    if (!fs.existsSync(targetFile)) linkProblems.push(`${rel(file)}: ${m[1]} (no such picture)`)
  }
  // reference-style definitions: [label]: target
  for (const m of clean.matchAll(/^\[[^\]]+\]:\s*(\S+)/gm)) {
    if (/^(https?:|mailto:)/i.test(m[1])) continue
    linkCount++
    const targetFile = path.resolve(path.dirname(file), m[1].split('#')[0])
    if (!fs.existsSync(targetFile) && !PLANNED.includes(rel(targetFile))) linkProblems.push(`${rel(file)}: ${m[1]} (no such file)`)
  }
}
check(linkProblems.length === 0, `every relative link, anchor and picture resolves (${linkCount} checked${linkProblems.length ? `; problems: ${linkProblems.join('; ')}` : ''})`)

const unused = imageFiles.map(rel).filter((r) => !referencedImages.has(r))
check(unused.length === 0, `every picture in docs/images is used (${imageFiles.length} pictures${unused.length ? `; unused: ${unused.join(', ')}` : ''})`)

const plannedMissing = PLANNED.filter((p) => !fs.existsSync(path.join(root, p)))
console.log(`planned: ${plannedMissing.length} of ${PLANNED.length} pages are still to be written (${plannedSeen} links to them allowed)${plannedMissing.length ? `: ${plannedMissing.join(', ')}` : ''}`)
check(PLANNED.length === 0, `no page is still planned (${PLANNED.length} listed${PLANNED.length ? `: ${PLANNED.join(', ')}` : ''})`)

// no planner process in public text
const processHits: string[] = []
const specId = /\b[A-Z]{2,3}-\d+\b/g
for (const file of docFiles) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/)
  lines.forEach((line, i) => {
    const where = `${rel(file)}:${i + 1}`
    if (/\bPrompt\s+\d+/i.test(line)) processHits.push(`${where} prompt number`)
    if (/\bwave\s+\d+/i.test(line)) processHits.push(`${where} wave name`)
    if (/\bP\d{3}\b/.test(line)) processHits.push(`${where} P-number`)
    for (const m of line.matchAll(specId)) if (!(m[0] in SPEC_ID_ALLOW)) processHits.push(`${where} spec id ${m[0]}`)
  })
}
for (const h of processHits.slice(0, 30)) console.log(`  hit: ${h}`)
check(processHits.length === 0, `no prompt number, wave name or spec id in the documents (${processHits.length} hits; allowed terms: ${Object.keys(SPEC_ID_ALLOW).join(', ')})`)

// GH-4 personal data in the documents
const libraryRe = realLibraryPattern(root)
if (!libraryRe) console.log('SKIP: .claude/hooks/guard.js is not in the repository, so the real library name check did not run')
const personal = scanPersonalData(root, docFiles.map(rel), libraryRe)
for (const h of personal.slice(0, 30)) console.log(`  hit: ${h}`)
check(personal.length === 0, `no personal data in the documents (${personal.length} hits; the text itself is never printed)`)

// the pictures themselves: small enough for a repository page
const big = imageFiles.filter((f) => fs.statSync(f).size > 400 * 1024)
check(big.length === 0, `every picture is at most 400 KB (${big.map(rel).join(', ') || 'none over'})`)

// DOC-2 / DOC-8: every backticked UI label in docs/guide and docs/faq.md is a string the app has (src/renderer or src/shared, comments left out).
// A label (DEFAULT rule): starts with a capital letter, at most 6 words, not a file name, not a key name. A menu path `A > B` is checked part by part.
// A label the app builds from parts at run time cannot be found whole: it goes on LABEL_ALLOW with the reason.
const LABEL_ALLOW: Record<string, string> = {
  'No RNA ladders chosen': 'built as `No ${type} ladders chosen` (MwLadderPanel.tsx)',
  'Use the default 10': 'the button is `Use the default ` + the number of default ladders (LadderSettings.tsx)',
  'Import.': 'the tail of shareExperimentalText (`... turn it on in Settings > ` + the page title + `.`), split at ` > `',
  // the Finish entries no longer name a format since the format row moved above them (`Save to library · PNG` is gone), so those four entries left the list
  'Save to library': 'built as SAVE_WORD + ` to library` in finishMenu.ts (also named whole in the tutorial)',
  'Use … instead': 'the split dialog button is `Use <file name> instead`; the docs stand the name in with …',
  'Finish ▾': 'the button is FINISH_LABEL and FINISH_ARROW side by side (finishMenu.ts)',
  // the FAQ and the tutorial of the docs commit before wave 296 (FAQ to 51 questions, full written tutorial)
  'Apps': "Windows Settings' own page, not the app's",
  'Add or remove programs': "Windows' own control panel name, not the app's",
  'Also open on <COMPUTER>': 'the banner is `Also open on ${computer}` (libraryOpenNote.ts); the docs stand the name in with <COMPUTER>',
  'Imported <n> new files': 'the watch-folder card is `Imported ${n new files} from ${folder}` (watchFolder.ts); the docs stand the count in with <n>',
  'Step x of y': 'the card kicker is `Step ${index + 1} of ${steps.length}` (TutorialOverlay.tsx)',
  'Tutorial · step x of y': 'the card header is `Tutorial · step {index + 1} of {steps.length}` in JSX (TutorialOverlay.tsx)',
  'Select <name>': 'the hint is TUTORIAL_HINT_SELECT(name) (TutorialOverlay.tsx); the docs stand the name in with <name>',
  'You finished <tour>': 'the finished card title is `You finished ${flow.title}` (TutorialOverlay.tsx)',
  'Next tour: <tour>': 'the finished card button label is `Next tour: ${nextFlow.title}` (TutorialOverlay.tsx)',
  'Windows protected your PC': "Windows SmartScreen's own window, not the app's",
  'More info': "Windows SmartScreen's own button, not the app's",
  'Run anyway': "Windows SmartScreen's own button, not the app's",
  'Suggestions (<n>)': 'the title bar button is `Suggestions (` + the waiting count + `)` (AiSuggestions.tsx); the docs stand the count in with <n>',
  'Blot: <name>': 'the chip is `Blot: ` + the image name (QuantStatistics.tsx); the docs stand the name in with <name>',
  'Not checkable here':'a row status of the passport check, written by the main process (src/main/passport/verifyPassport.ts)',
  // Prompt 275 (docs/guide/sharing.md): the share dialogs' titles and lines are built from the share's name, library and dates at run time
  'Share <name>': 'the share dialog title is `Share ` + the name (ShareDialog.tsx JSX); the docs stand the name in with <name>',
  'Add <name> to this library?': 'built by shareAddTitle(name) in src/shared/shareTypes.ts; the docs stand the name in with <name>',
  'From <library>, shared <date>: ...': "the add dialog's line, built in the main process (src/main/share/addShare.ts fromLine); the docs stand the parts in",
  'Shared from <library> on <date>': 'built by sharedFromLine(library, date) in src/shared/shareTypes.ts',
  'You added this on <date>.': 'built by shareAddedBeforeText(date) in src/shared/shareTypes.ts'
}
const KEY_NAME = /^(Ctrl|Alt|Shift|Cmd|Enter|Esc|Escape|Tab|Delete|Home|End|F\d+|Up|Down|Left|Right)\b/
const isLabel = (s: string): boolean =>
  /^[A-Z]/.test(s) && s.split(/\s+/).length <= 6 && !/\.[a-z0-9]{2,5}$/i.test(s) && !/^\./.test(s) && !/[\\/]/.test(s) && !KEY_NAME.test(s) && !/^[A-Z0-9_]+\.(json|txt|html|pdf)$/.test(s)
const sourceText = ((): string => {
  const files = [...walk(path.join(root, 'src', 'renderer')), ...walk(path.join(root, 'src', 'shared'))].filter((f) => /\.(ts|tsx)$/.test(f))
  return files
    .map((f) =>
      fs
        .readFileSync(f, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/(^|\s)\/\/.*$/gm, '$1')
        .replace(/\{\/\*[\s\S]*?\*\/\}/g, ' ')
        .replace(/\\'/g, "'")
        .replace(/&apos;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/&gt;/g, '>')
        .replace(/&lt;/g, '<')
        .replace(/&amp;/g, '&')
    )
    .join('\n')
})()
const labelDocs = docFiles.filter((f) => rel(f).startsWith('docs/guide/') || rel(f) === 'docs/faq.md' || rel(f) === 'docs/tutorial.md' || rel(f).startsWith('docs/tutorial/'))
const missingLabels: string[] = []
let labelCount = 0
const usedAllow = new Set<string>()
for (const file of labelDocs) {
  const clean = withoutFences(fs.readFileSync(file, 'utf8'))
  for (const m of clean.matchAll(/`([^`\n]+)`/g)) {
    const whole = m[1].trim()
    const parts = whole.includes(' > ') ? whole.split(' > ').map((p) => p.trim()) : [whole]
    for (const part of parts) {
      if (!isLabel(part)) continue
      labelCount++
      if (part in LABEL_ALLOW) {
        usedAllow.add(part)
        continue
      }
      if (!sourceText.includes(part)) missingLabels.push(`${rel(file)}: \`${part}\``)
    }
  }
}
for (const h of [...new Set(missingLabels)].slice(0, 40)) console.log(`  label not in the app: ${h}`)
check(labelDocs.length > 0, `the guide pages and the FAQ exist (${labelDocs.length} files)`)
check(missingLabels.length === 0, `every backticked label in the guide and the FAQ is a string in src/renderer or src/shared (${labelCount} checked, ${usedAllow.size} on the allow-list, ${missingLabels.length} not found)`)
const staleAllow = Object.keys(LABEL_ALLOW).filter((k) => sourceText.includes(k) && !['Save to library', 'Finish ▾'].includes(k))
check(staleAllow.length === 0, `no allow-listed label is now a whole string in the app (${staleAllow.join(', ') || 'none'})`)

// GH-S1 / GH-S3: the tutorial website. docs/_config.yml is a GitHub Pages one (minima, only Pages plugins); every page linked from docs/tutorial/index.md exists, every tutorial page is in
// that list and has a previous / next line; every picture of every page exists and has alt text.
{
  const config = fs.existsSync(path.join(root, 'docs', '_config.yml')) ? fs.readFileSync(path.join(root, 'docs', '_config.yml'), 'utf8') : ''
  check(/^theme:\s*minima\s*$/m.test(config) && /^title:\s*BlotStudio\s*$/m.test(config), 'docs/_config.yml has the theme minima and the title BlotStudio')
  const pagesPlugins = new Set(['jekyll-relative-links', 'jekyll-optional-front-matter', 'jekyll-titles-from-headings', 'jekyll-default-layout', 'jekyll-seo-tag', 'jekyll-feed', 'jekyll-sitemap'])
  const plugins = [...config.matchAll(/^\s+-\s+(jekyll-[a-z-]+)\s*$/gm)].map((m) => m[1])
  check(plugins.every((p) => pagesPlugins.has(p)), `only GitHub Pages plugins (${plugins.join(', ') || 'none'})`)
  check(fs.existsSync(path.join(root, 'docs', 'index.md')), 'docs/index.md exists')
  const tutorialDir = path.join(root, 'docs', 'tutorial')
  const indexFile = path.join(tutorialDir, 'index.md')
  check(fs.existsSync(indexFile), 'docs/tutorial/index.md exists')
  if (fs.existsSync(indexFile)) {
    const listed = [...fs.readFileSync(indexFile, 'utf8').matchAll(/^- \[[^\]]+\]\(([a-z0-9-]+\.md)\)/gm)].map((m) => m[1])
    const missing = listed.filter((f) => !fs.existsSync(path.join(tutorialDir, f)))
    check(listed.length >= 20 && missing.length === 0, `every page linked from the tutorial contents exists (${listed.length} pages${missing.length ? `; missing: ${missing.join(', ')}` : ''})`)
    const onDisk = fs.readdirSync(tutorialDir).filter((f) => f.endsWith('.md') && f !== 'index.md')
    const unlisted = onDisk.filter((f) => !listed.includes(f))
    check(unlisted.length === 0, `every tutorial page is in the contents (${unlisted.join(', ') || 'none left out'})`)
    const read = (f: string): string => fs.readFileSync(path.join(tutorialDir, f), 'utf8')
    const noNav = onDisk.filter((f) => !/Previous:|‹ Tutorial contents/.test(read(f)) || !/Next:|Questions and answers ›/.test(read(f)))
    check(noNav.length === 0, `every tutorial page has previous and next links (${noNav.join(', ') || 'all have'})`)
  }
  const noAlt: string[] = []
  const noFile: string[] = []
  for (const file of docFiles.filter((f) => rel(f).startsWith('docs/'))) {
    const clean = withoutFences(fs.readFileSync(file, 'utf8'))
    for (const m of clean.matchAll(/!\[([^\]]*)\]\(\s*<?([^)\s>]+)/g)) {
      if (m[1].trim().length < 5) noAlt.push(`${rel(file)}: ${m[2]}`)
      if (!/^https?:/i.test(m[2]) && !fs.existsSync(path.resolve(path.dirname(file), decodeURIComponent(m[2].split('#')[0])))) noFile.push(`${rel(file)}: ${m[2]}`)
    }
  }
  check(noAlt.length === 0, `every picture in the documents has alt text (${noAlt.slice(0, 5).join('; ') || 'all have'})`)
  check(noFile.length === 0, `every picture the documents name exists (${noFile.slice(0, 5).join('; ') || 'all exist'})`)
}

console.log(failures === 0 ? 'verify-docs: all checks passed' : `verify-docs: ${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
