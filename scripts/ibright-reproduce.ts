// Prompt 158 step 1 - REPRODUCE: what the import routes do with the iBright sample (on a COPY, in a temporary library). Run BEFORE the change it printed the old behaviour
// (recorded in REPORT_142_ONWARDS.md, Prompt 158 Audit); run now it prints the new one. Not a verify script; prints only.
//   npx tsc -p tsconfig.scripts.json && npx electron out-scripts/scripts/ibright-reproduce.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { analyseChannelFolder } from '../src/main/import/folderAcquisition'
import { importFiles } from '../src/main/import/importPipeline'

const SAMPLE = path.resolve('Raw file examples/From iBright 1500')
async function run(): Promise<void> {
  if (!fs.existsSync(SAMPLE)) return void console.log('sample folder absent - nothing to reproduce')
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-ibright-repro-'))
  const copy = path.join(work, 'From iBright 1500')
  fs.cpSync(SAMPLE, copy, { recursive: true })
  const db = openOrCreateProjectDatabase(fs.mkdtempSync(path.join(os.tmpdir(), 'bs-ibright-lib-')))
  const files = fs.readdirSync(copy).map((f) => path.join(copy, f))
  const raws = files.filter((f) => /_raw\.tif$/i.test(f))
  const g2i = files.filter((f) => /\.g2i$/i.test(f))
  const folder = await analyseChannelFolder(db, copy)
  console.log(`(1) whole folder -> analyseFolder: ${folder.kind}${folder.kind !== 'none' ? `; reason: ${folder.preview.separateReason ?? '-'}; channels listed: ${folder.preview.areas.flatMap((a) => a.channels).length}` : ''}`)
  const show = (label: string, results: Awaited<ReturnType<typeof importFiles>>): void => console.log(`${label}: ${results.map((r) => `${path.basename(r.path)} -> ${r.status}${r.status === 'rejected' ? ` (${r.reason})` : ''}`).join('; ')}`)
  show('(2) three _raw.tif as files', await importFiles(db, raws))
  show('(3) one _raw.tif', await importFiles(db, raws.slice(0, 1)))
  show('(4) the .g2i', await importFiles(db, g2i))
  show('(5) all nine as files', await importFiles(db, files))
  db.close()
}
void app.whenReady().then(async () => {
  try {
    await run()
  } catch (e) {
    console.error(e)
  }
  app.exit(0)
})
