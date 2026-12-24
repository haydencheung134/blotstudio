// Wave 296 OB-S1 / OB-S3 (Prompt 298) - Settings > Signing in the REAL built app, on a SYNTHETIC library and a temp userData folder (never a user's). The Save / Open
// dialogs are answered by the test:
//   - the page comes right after `Save`, heading `Signing`, OB-S3's intro word for word; no key: Name, ORCID iD, `Create signing key`, `Import key backup`;
//   - the ORCID iD is checked as it is typed (`Not a valid ORCID iD` under it, Create greyed); a key is made in `<userData>/signing/key.json` (the private key only
//     as safeStorage output), its fingerprint shown in a monospace line with `Copy`, the same fingerprint as the key file's public key; `Sign everything I export` on;
//   - `Export public key` writes `<name> - BlotStudio public key.txt`; `Export key backup` asks the password twice (at least 10 characters) and writes `<name>.blotkey`;
//   - the switch is saved as `signExports`; `Delete signing key` asks OB-S3's question and deletes; `Import key backup` refuses a wrong password with
//     `That password does not open this backup.` and brings the same key back with the right one;
//   - no safeStorage: `Signing is not available on this computer: Windows cannot protect the key.` and no button on the page;
//   - the page's text is 12 px or larger, 4.5:1, nothing cut off (light theme, 1280 x 800 and 1100 x 750).
// Needs `npm run build` first.   npm run verify -- --lane 298 --only signing-settings --timeout 300
import { app, dialog, safeStorage } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, drawnTextProblems, launchRealApp, prepareRealApp, type RealApp, showSettingsPage } from './helpers/realApp'
import { SETTINGS_PAGES } from '../src/shared/settingsPages'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-298-signing-'))
const userData = path.join(root, 'ud-normal') // the fixture seeds its settings
prepareRealApp(userData)

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string, detail = ''): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}

const asked: string[] = []
let saveAnswer = ''
let openAnswer = ''
const d = dialog as unknown as Record<string, unknown>
d.showSaveDialog = async () => {
  asked.push('save')
  return { canceled: false, filePath: saveAnswer }
}
d.showOpenDialog = async () => {
  asked.push('open')
  return { canceled: false, filePaths: [openAnswer] }
}

const INTRO =
  "Sign what you export so anyone can check it has not changed since. A signature proves the files are unchanged and were signed with this key. It does not prove who you are: put your key's fingerprint where people know it is yours, such as your lab page or ORCID profile."
const SECTION = '#bs-settings-signing'
const SHOTS = process.env['BS298_SHOTS'] ?? path.resolve('qa-shots/298')
const shot = async (a: RealApp, name: string): Promise<void> => {
  const r = await a.js<{ x: number; y: number; width: number; height: number }>(`(() => { const b = document.querySelector('.bs-settings-modal').getBoundingClientRect(); return { x: Math.floor(b.left), y: Math.floor(b.top), width: Math.ceil(b.width), height: Math.ceil(b.height) } })()`)
  await a.shot(path.join(SHOTS, name), r)
}

async function type(a: RealApp, selector: string, value: string): Promise<boolean> {
  const ok = await a.js<boolean>(
    `(() => { const i = document.querySelector(${JSON.stringify(selector)}); if (!i) return false; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, ${JSON.stringify(value)}); i.dispatchEvent(new Event('input', { bubbles: true })); return true })()`
  )
  await a.sleep(250)
  return ok
}
const field = (label: string): string => `${SECTION} input[data-x="${label}"]`
// the input of the field whose label reads `label`
async function typeInto(a: RealApp, label: string, value: string): Promise<boolean> {
  await a.js(`(() => { for (const l of document.querySelectorAll('${SECTION} .bs-signing-field')) { const s = l.querySelector('span'); const i = l.querySelector('input'); if (s && i) i.setAttribute('data-x', s.textContent.trim()) } })()`)
  return type(a, field(label), value)
}
const button = (a: RealApp, text: string): Promise<boolean> => a.clickEl(`(b) => (b.textContent || '').trim() === ${JSON.stringify(text)}`, `${SECTION} button`)
const buttonState = (a: RealApp, text: string): Promise<'missing' | 'enabled' | 'disabled'> =>
  a.js(`(() => { const b = [...document.querySelectorAll('${SECTION} button')].find((x) => (x.textContent || '').trim() === ${JSON.stringify(text)}); return !b ? 'missing' : b.disabled ? 'disabled' : 'enabled' })()`)
const sectionText = (a: RealApp): Promise<string> => a.js<string>(`(document.querySelector('${SECTION}') || {}).textContent || ''`)
const keyFile = (): Record<string, unknown> | null => {
  try {
    return JSON.parse(fs.readFileSync(path.join(userData, 'signing', 'key.json'), 'utf8')) as Record<string, unknown>
  } catch {
    return null
  }
}
const fingerprintOfB64 = (b64: string): string => 'SHA256:' + (crypto.createHash('sha256').update(Buffer.from(b64, 'base64url')).digest('hex').slice(0, 32).match(/.{4}/g) ?? []).join(' ')

async function textRules(a: RealApp, label: string): Promise<void> {
  for (const [w, h] of [[1280, 800], [1100, 750]] as const) {
    if (a.win.isMaximized()) a.win.unmaximize()
    await a.size(w, h)
    const p = await drawnTextProblems(a, SECTION)
    check(p.length === 0, `${label} at ${w} x ${h}: text 12 px or larger, 4.5:1, nothing cut off`, p.join('; '))
  }
  await a.size(1280, 800)
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  await buildFixture(root)
  const a = await launchRealApp(root)
  const out = path.join(root, 'Documents')
  fs.mkdirSync(out)

  log.push('1. the page, no key yet')
  const ids = SETTINGS_PAGES.map((p) => p.id)
  check(ids.indexOf('signing') === ids.indexOf('save') + 1, `Signing comes right after Save (${SETTINGS_PAGES.map((p) => p.title).join(', ')})`)
  check(await showSettingsPage(a, 'Signing'), 'Settings opens at Signing')
  check((await a.js<string>(`(document.querySelector('${SECTION} .bs-settings-section-title') || {}).textContent || ''`)) === 'Signing', 'the heading is Signing')
  check((await sectionText(a)).includes(INTRO), 'the intro, word for word')
  check(safeStorage.isEncryptionAvailable(), 'safeStorage is available on this computer (the test needs it)')
  check((await buttonState(a, 'Create signing key')) === 'disabled' && (await buttonState(a, 'Import key backup')) === 'enabled', 'Create signing key (greyed until a name is typed) and Import key backup')
  check(await typeInto(a, 'Name', 'Ann Example'), 'a name is typed')
  check(await typeInto(a, 'ORCID iD (optional)', '0000-0002-1825-0098'), 'a wrong ORCID iD is typed')
  check((await sectionText(a)).includes('Not a valid ORCID iD') && (await buttonState(a, 'Create signing key')) === 'disabled', 'Not a valid ORCID iD under it; Create greyed')
  await textRules(a, 'the page with the ORCID message')
  await shot(a, 'signing-no-key-orcid.png')
  await typeInto(a, 'ORCID iD (optional)', '0000-0002-1825-0097')
  check(!(await sectionText(a)).includes('Not a valid ORCID iD') && (await buttonState(a, 'Create signing key')) === 'enabled', 'a right ORCID iD: the message goes, Create can be pressed')

  log.push('2. Create signing key')
  check(await button(a, 'Create signing key'), 'Create signing key pressed')
  check(await a.waitFor(`!!document.querySelector('${SECTION} [data-signing-fingerprint]')`, 15000), 'the key is shown')
  const kf = keyFile()
  check(!!kf && kf.version === 1 && kf.name === 'Ann Example' && kf.orcid === '0000-0002-1825-0097' && typeof kf.encryptedPrivateKey === 'string' && typeof kf.createdAt === 'string', 'key.json: version, name, orcid, encryptedPrivateKey, createdAt')
  const raw = fs.readFileSync(path.join(userData, 'signing', 'key.json'), 'utf8')
  check(!/PRIVATE KEY|MC4CAQAw/.test(raw), 'no plain private key in key.json')
  const fp = await a.js<string>(`document.querySelector('${SECTION} [data-signing-fingerprint]').textContent.trim()`)
  check(!!kf && fp === fingerprintOfB64(String(kf.publicKey)) && /^SHA256:([0-9a-f]{4} ){7}[0-9a-f]{4}$/.test(fp), `the fingerprint shown is the key's (${fp})`)
  const mono = await a.js<string>(`getComputedStyle(document.querySelector('${SECTION} [data-signing-fingerprint]')).fontFamily`)
  check(/mono|consolas/i.test(mono), `the fingerprint line is monospace (${mono})`)
  check((await buttonState(a, 'Copy')) === 'enabled', 'a Copy button beside it')
  check((await sectionText(a)).includes('0000-0002-1825-0097 (stated, not checked)'), 'the ORCID iD shown as stated, not checked')
  check(await a.js<boolean>(`[...document.querySelectorAll('${SECTION} label.bs-settings-check')].some((l) => l.textContent.trim() === 'Sign everything I export' && l.querySelector('input').checked)`), 'Sign everything I export is on')
  check((await a.js<boolean>(`window.api.fileNav.readSettings().then((s) => s.signExports === true)`)) === true, 'saved as signExports: true')
  for (const t of ['Export public key', 'Export key backup', 'Delete signing key']) check((await buttonState(a, t)) === 'enabled', `${t} is there`)
  check((await buttonState(a, 'Create signing key')) === 'missing', 'Create signing key is gone (one key at a time)')
  await textRules(a, 'the page with a key')
  await shot(a, 'signing-key.png')

  log.push('3. Export public key, Export key backup')
  saveAnswer = path.join(out, 'Ann Example - BlotStudio public key.txt')
  asked.length = 0
  check(await button(a, 'Export public key'), 'Export public key pressed')
  check(await a.waitFor(`!!document.querySelector('${SECTION} [data-signing-note]')`, 8000) && fs.existsSync(saveAnswer), 'the public key file is written')
  const pub = fs.existsSync(saveAnswer) ? fs.readFileSync(saveAnswer, 'utf8') : ''
  check(pub.includes('Ann Example') && pub.includes(fp) && !!kf && pub.includes(String(kf.publicKey)) && pub.includes('0000-0002-1825-0097'), 'it holds the name, ORCID iD, fingerprint and public key')
  check(await button(a, 'Export key backup'), 'Export key backup pressed')
  check(await a.waitFor(`!!document.querySelector('${SECTION} [data-signing-panel="backup"]')`, 4000), 'the password question opens')
  await typeInto(a, 'Password', 'short')
  await typeInto(a, 'Password again', 'short')
  check((await buttonState(a, 'Export')) === 'disabled' && (await sectionText(a)).includes('at least 10 characters'), 'under 10 characters: Export greyed, the rule shown')
  await typeInto(a, 'Password', 'correct horse battery')
  await typeInto(a, 'Password again', 'correct horse batterx')
  check((await buttonState(a, 'Export')) === 'disabled' && (await sectionText(a)).includes('not the same'), 'two different passwords: Export greyed')
  await typeInto(a, 'Password again', 'correct horse battery')
  await shot(a, 'signing-backup.png')
  const backupPath = path.join(out, 'Ann Example.blotkey')
  saveAnswer = backupPath
  check(await a.js<number>(`document.querySelectorAll('${SECTION} [data-signing-panel] .bs-btn--primary').length`) === 1, 'one primary button in the question')
  check(await button(a, 'Export'), 'Export pressed')
  check(await a.waitFor(`!document.querySelector('${SECTION} [data-signing-panel]')`, 15000) && fs.existsSync(backupPath), 'the backup is written and the question closes')
  const bj = fs.existsSync(backupPath) ? (JSON.parse(fs.readFileSync(backupPath, 'utf8')) as { kdf?: { N?: number }; cipher?: string; publicKey?: string }) : {}
  check(bj.kdf?.N === 32768 && bj.cipher === 'AES-256-GCM' && !!kf && bj.publicKey === kf.publicKey, 'the backup: scrypt N 2^15, AES-256-GCM, the public key in clear')
  check(asked.join() === 'save,save', `only the two save dialogs were asked (${asked.join(', ')})`)

  log.push('4. the switch')
  await a.clickEl(`(l) => (l.textContent || '').trim() === 'Sign everything I export'`, `${SECTION} label`)
  check(await a.waitFor(`window.api.fileNav.readSettings().then((s) => s.signExports === false)`, 5000), 'off: saved as signExports: false')
  await a.clickEl(`(l) => (l.textContent || '').trim() === 'Sign everything I export'`, `${SECTION} label`)
  check(await a.waitFor(`window.api.fileNav.readSettings().then((s) => s.signExports === true)`, 5000), 'on again')

  log.push('5. Delete signing key')
  check(await button(a, 'Delete signing key'), 'Delete signing key pressed')
  check(
    (await sectionText(a)).includes('Delete this signing key? Files you signed stay signed, but you can never sign with this key again unless you have a backup.') && (await buttonState(a, 'Delete')) === 'enabled' && (await buttonState(a, 'Cancel')) === 'enabled',
    'the confirm: OB-S3\'s question, Delete / Cancel'
  )
  await shot(a, 'signing-delete.png')
  check(await button(a, 'Cancel'), 'Cancel')
  check(keyFile() !== null && (await buttonState(a, 'Delete signing key')) === 'enabled', 'Cancel keeps the key')
  await button(a, 'Delete signing key')
  check(await button(a, 'Delete'), 'Delete pressed')
  check(await a.waitFor(`!!document.querySelector('${SECTION} [data-signing-create]')`, 5000) && keyFile() === null, 'the key is gone; the Create form is back')

  log.push('6. Import key backup')
  openAnswer = backupPath
  check(await button(a, 'Import key backup'), 'Import key backup pressed')
  check(await a.waitFor(`!!document.querySelector('${SECTION} [data-signing-panel="import"]')`, 5000), 'the password question opens')
  check((await sectionText(a)).includes(fp), 'it names the backup\'s key by its fingerprint')
  await typeInto(a, 'Password', 'not the password at all')
  check(await button(a, 'Import'), 'Import with a wrong password')
  check(await a.waitFor(`(document.querySelector('${SECTION}').textContent || '').includes('That password does not open this backup.')`, 15000) && keyFile() === null, 'refused: That password does not open this backup.')
  await typeInto(a, 'Password', 'correct horse battery')
  check(await button(a, 'Import'), 'Import with the right password')
  check(await a.waitFor(`!!document.querySelector('${SECTION} [data-signing-fingerprint]')`, 15000), 'the key is back')
  check((await a.js<string>(`document.querySelector('${SECTION} [data-signing-fingerprint]').textContent.trim()`)) === fp && keyFile()?.publicKey === kf?.publicKey, 'the same key and fingerprint')

  log.push('7. no safeStorage')
  const s = safeStorage as unknown as { isEncryptionAvailable: () => boolean }
  const real = s.isEncryptionAvailable
  s.isEncryptionAvailable = () => false
  await showSettingsPage(a, 'Save')
  await showSettingsPage(a, 'Signing')
  check(await a.waitFor(`!!document.querySelector('${SECTION} [data-signing-unavailable]')`, 5000), 'the page says so')
  check((await sectionText(a)).includes('Signing is not available on this computer: Windows cannot protect the key.'), 'with OB-S3\'s words')
  check((await a.js<number>(`document.querySelectorAll('${SECTION} button, ${SECTION} input').length`)) === 0, 'no button and no field on the page')
  await textRules(a, 'the unavailable page')
  await shot(a, 'signing-unavailable.png')
  s.isEncryptionAvailable = real
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-signing-settings: all checks passed' : `verify-signing-settings: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
