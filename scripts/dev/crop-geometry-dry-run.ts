// Prompt 176 (CG-6) - prints the crop = figure geometry upgrade PLAN for real libraries, without changing anything. Run it on COPIES only.
//   npx tsc -p tsconfig.scripts.json --outDir out-scripts-176
//   BS_REAL_LIBS="C:\copy1;C:\copy2" env -u ELECTRON_RUN_AS_NODE npx electron out-scripts-176/scripts/dev/crop-geometry-dry-run.js
// Each entry is a library FOLDER (holding project.sqlite). The database is opened READ-ONLY and never migrated; the plan's file part reads assets/originals and
// assets/renditions, so copy the whole library folder to see the legacy-rename counts (a copy of project.sqlite alone shows them as 0).
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { describeCropGeometryUpgradePlan, planCropGeometryUpgrade } from '../../src/main/db/cropGeometryUpgrade'

const EXPECTED_VERSION = 30 // the upgrade runs on a v30 library (Prompt 177 makes it the v31 step)

function dryRun(folder: string): void {
  const file = path.join(folder, 'project.sqlite')
  console.log(`\n=== ${folder}`)
  if (!fs.existsSync(file)) {
    console.log('no project.sqlite here; skipped')
    return
  }
  const db = new Database(file, { readonly: true, fileMustExist: true })
  try {
    const version = db.pragma('user_version', { simple: true }) as number
    if (version !== EXPECTED_VERSION) {
      console.log(`schema version ${version}, not ${EXPECTED_VERSION}: open it once in the current app first (on the copy); skipped`)
      return
    }
    const hasAssets = fs.existsSync(path.join(folder, 'assets', 'originals'))
    const plan = planCropGeometryUpgrade(db, hasAssets ? folder : null)
    console.log(describeCropGeometryUpgradePlan(plan))
    if (!hasAssets) console.log('(no assets/originals beside it: legacy-rename counts not planned)')
    const names = new Map((db.prepare('SELECT fi.id, fi.name FROM filesystem_items fi').all() as Array<{ id: string; name: string }>).map((r) => [r.id, r.name]))
    for (const f of plan.forks.slice(0, 30)) console.log(`  fork  ${f.name}  (cells ${f.cellIds.length})`)
    if (plan.forks.length > 30) console.log(`  ... ${plan.forks.length - 30} more forks`)
    for (const r of plan.redraws.slice(0, 30)) console.log(`  redraw  ${r.name}${r.followsRegion ? '  (sibling following its region)' : ''}`)
    if (plan.redraws.length > 30) console.log(`  ... ${plan.redraws.length - 30} more redraws`)
    for (const b of plan.blockers.slice(0, 40)) console.log(`  BLOCKER ${b.kind}: ${b.detail}${b.panelId ? ` - figure "${names.get(b.panelId) ?? b.panelId}"` : ''}`)
    if (plan.blockers.length > 40) console.log(`  ... ${plan.blockers.length - 40} more blockers`)
  } finally {
    db.close()
  }
}

app.whenReady().then(() => {
  const libs = (process.env.BS_REAL_LIBS ?? '').split(';').filter(Boolean)
  if (libs.length === 0) {
    console.log('Set BS_REAL_LIBS to ;-separated COPIES of library folders.')
    app.exit(0)
    return
  }
  try {
    for (const lib of libs) dryRun(lib)
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})
