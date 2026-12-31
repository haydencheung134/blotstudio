// Prompt 339 (spec Rev 354 SF-1) - the app makes no network use nobody asked for. The BUILT app (out/main) starts on an empty temporary profile with Chromium's network log on,
// once normally and once with `--lang=vi` (a language Windows has no spelling dictionary for: that start used to download one). The log must hold no web address, no host
// lookup and no `wpad` (proxy auto-detection). Nothing else is read: the profile is new and empty. Needs `npm run build` first. BS339_NETLOG=<folder> keeps the two logs.
import { app } from 'electron'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildProblem } from './helpers/realApp'

let failures = 0
const check = (ok: boolean, label: string, detail = ''): void => {
  if (!ok) failures++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${!ok && detail ? `: ${detail}` : ''}`)
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

// every web address and every host name in the log's events (the constants before them only name event types)
function networkUses(log: string): string[] {
  const events = log.slice(Math.max(0, log.indexOf('"events"')))
  const found = new Set<string>()
  for (const m of events.matchAll(/"(?:url|original_url)":"((?:https?|wss?|ftp):[^"]*)"/g)) found.add(m[1])
  for (const m of events.matchAll(/"(?:host|hostname)":"([^"]+)"/g)) found.add(`host ${m[1]}`)
  if (/wpad/i.test(events)) found.add('wpad')
  return [...found]
}

async function start(dir: string, name: string, extra: string[]): Promise<{ log: string; started: boolean }> {
  const profile = path.join(dir, `profile-${name}`)
  const logFile = path.join(dir, `net-${name}.json`)
  fs.mkdirSync(path.join(profile, 'appdata'), { recursive: true })
  const env: NodeJS.ProcessEnv = { ...process.env, APPDATA: path.join(profile, 'appdata'), BS_AUTO_RELEASE: 'off' }
  delete env['ELECTRON_RUN_AS_NODE']
  delete env['ELECTRON_RENDERER_URL']
  const child = spawn(process.execPath, [`--user-data-dir=${profile}`, `--log-net-log=${logFile}`, ...extra, process.cwd()], { env, stdio: ['ignore', 'pipe', 'ignore'] })
  let out = ''
  child.stdout.on('data', (d) => (out += String(d)))
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
  await sleep(30000)
  // close the window as a user would, so the log is written out; only our own child is touched
  spawnSync('taskkill', ['/PID', String(child.pid)], { windowsHide: true })
  await Promise.race([exited, sleep(10000)])
  if (child.exitCode === null) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true })
  await Promise.race([exited, sleep(5000)])
  return { log: fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '', started: out.includes('better-sqlite3 OK') && fs.existsSync(path.join(profile, 'Local State')) } // written to the temporary profile, not the user's
}

app.on('window-all-closed', () => undefined)

async function main(): Promise<void> {
  const problem = buildProblem()
  if (problem) return check(false, problem)
  const keep = process.env['BS339_NETLOG'] ?? ''
  const dir = keep || fs.mkdtempSync(path.join(os.tmpdir(), 'bs339-net-'))
  fs.mkdirSync(dir, { recursive: true })
  for (const [name, extra] of [['normal', []], ['vi', ['--lang=vi']]] as const) {
    const { log, started } = await start(dir, name, [...extra])
    check(started && log.includes('"events"'), `${name}: the built app started on the temporary profile and wrote a network log (${log.length} bytes)`)
    const uses = networkUses(log)
    check(uses.length === 0, `${name}: no web address, host lookup or wpad in the network log`, uses.join(' | '))
  }
  if (!keep) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}

app
  .whenReady()
  .then(main)
  .catch((error) => check(false, `no-network: ${(error as Error).stack}`))
  .finally(() => {
    console.log(failures === 0 ? 'no-network passed' : `no-network: ${failures} failed`)
    app.exit(failures === 0 ? 0 : 1)
  })
