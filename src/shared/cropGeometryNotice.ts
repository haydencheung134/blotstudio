// Prompt 177 (CG-6): the ONE toast after the crop = figure upgrade (counts + the backup), and the one when it could not run (the library stays on v30).
import type { CropGeometryUpgradeCounts, UpgradeNotice } from './libraryTypes'

function plural(n: number, one: string, many: string): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`
}

export function cropGeometryToastText(c: CropGeometryUpgradeCounts): string {
  const parts: string[] = []
  if (c.cropsRedrawn > 0) parts.push(`${plural(c.cropsRedrawn, 'crop', 'crops')} redrawn to match ${c.cropsRedrawn === 1 ? 'its figure' : 'their figures'}`)
  if (c.siblingsFollowing > 0) parts.push(`${plural(c.siblingsFollowing, 'linked channel crop', 'linked channel crops')} followed`)
  if (c.forksMade > 0) parts.push(`${plural(c.forksMade, 'new crop', 'new crops')} for figures that showed a different area`)
  if (c.cellsRepointed > 0) parts.push(`${plural(c.cellsRepointed, 'figure cell', 'figure cells')} moved to ${c.forksMade === 1 ? 'it' : 'them'}`)
  if (c.legacyRenames > 0) parts.push(`${plural(c.legacyRenames, 'original file', 'original files')} renamed`)
  if (c.historyCleared > 0) parts.push(`undo history cleared (${plural(c.historyCleared, 'step', 'steps')})`)
  const done = parts.length > 0 ? `: ${parts.join(', ')}` : ''
  const backup = c.backupFile ? ` A backup was kept as ${c.backupFile}.` : ''
  return `Library upgraded - figure crops are now the crops on the images${done}. Figures look as before.${backup}`
}

const BLOCKER_WORDS: Record<string, string> = {
  mirroredSinceLock: 'locked figure flipped since its lock',
  replacedSinceLock: 'locked figure whose image was replaced',
  lockedLiveDiffers: 'locked figure that differs from its lock',
  mixedSizeRegion: 'linked crops on channels of different sizes',
  pastImageEdge: 'crop past the image edge',
  unanchoredLabel: 'MW label with no crop beside it',
  inexact: 'crop that cannot be matched exactly'
}

export function cropGeometryBlockedText(b: NonNullable<UpgradeNotice['cropGeometryBlocked']>): string {
  const kinds = Object.entries(b.byKind).map(([kind, n]) => `${BLOCKER_WORDS[kind] ?? kind} ${n}`)
  const why = kinds.length > 0 ? ` (${kinds.join(', ')})` : ` (${b.reason})`
  return `This library was not upgraded${why}. It opens as before and nothing was changed; the upgrade is tried again next time.`
}
