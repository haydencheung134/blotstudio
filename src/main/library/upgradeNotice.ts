// Prompt 133 (R7) - the one-time "the update reset your undo history" notice. The v27 migration clears the persisted undo history (its entries restore the old gamma /
// contrast / brightness columns) and, because it runs inside the synchronous database open, leaves a small marker file beside project.sqlite; the renderer asks for it once
// (library:takeUpgradeNotice) and the file is deleted as it is read, so the notice is shown exactly once per upgrade.
import fs from 'node:fs'
import path from 'node:path'
import type { UpgradeNotice } from '../../shared/libraryTypes'

export const UPGRADE_NOTICE_FILENAME = 'project.upgrade-notice.json'

export function writeUpgradeNotice(projectRoot: string, notice: UpgradeNotice): void {
  try {
    fs.writeFileSync(path.join(projectRoot, UPGRADE_NOTICE_FILENAME), JSON.stringify(notice))
  } catch {
    // a missing notice must never block opening a library
  }
}

// Prompt 141: the quantification correction is added to a notice that is already waiting (a library several versions behind gets both in one open) or makes its own.
export function addQuantCorrectionNotice(projectRoot: string, staleRegions: number): void {
  const file = path.join(projectRoot, UPGRADE_NOTICE_FILENAME)
  let existing: UpgradeNotice | null
  try {
    existing = JSON.parse(fs.readFileSync(file, 'utf8')) as UpgradeNotice
  } catch {
    existing = null
  }
  writeUpgradeNotice(projectRoot, existing ? { ...existing, quantCorrected: { staleRegions } } : { kind: 'quant-corrected', clearedRows: 0, backupFile: null, quantCorrected: { staleRegions } })
}

// Prompt 177 (CG-6): the crop = figure upgrade's counts (or why it could not run) join a notice that is already waiting, or make their own.
export function addCropGeometryNotice(projectRoot: string, part: Pick<UpgradeNotice, 'cropGeometry' | 'cropGeometryBlocked'>): void {
  const file = path.join(projectRoot, UPGRADE_NOTICE_FILENAME)
  let existing: UpgradeNotice | null
  try {
    existing = JSON.parse(fs.readFileSync(file, 'utf8')) as UpgradeNotice
  } catch {
    existing = null
  }
  writeUpgradeNotice(projectRoot, existing ? { ...existing, ...part } : { kind: 'crop-geometry', clearedRows: 0, backupFile: null, ...part })
}

export function takeUpgradeNotice(projectRoot: string): UpgradeNotice | null {
  const file = path.join(projectRoot, UPGRADE_NOTICE_FILENAME)
  try {
    const notice = JSON.parse(fs.readFileSync(file, 'utf8')) as UpgradeNotice
    fs.rmSync(file, { force: true })
    return notice
  } catch {
    return null
  }
}
