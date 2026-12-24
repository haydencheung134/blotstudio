import { ipcMain } from 'electron'
import { getProjectDb, getProjectRoot } from '../project/currentProject'
import {
  countQuantRegions,
  createQuantRegion,
  createQuantRegions,
  deleteQuantRegion,
  deleteQuantRegions,
  getQuantProfiles,
  getQuantProfilesExplored,
  getQuantProfilesForGeometry,
  getQuantResults,
  getQuantResultsExplored,
  getQuantStatistics,
  listQuantifiedImages,
  listQuantRegions,
  quantGroupSuggestions,
  setQuantGroups,
  moveQuantRegions,
  reorderQuantRegions,
  setQuantRegionRole,
  updateQuantRegionGeometry
} from '../db/quantificationRepository'
import type { AnnotationGeometry, AnnotationTool } from '../../shared/annotationTypes'
import type { CreateQuantRegionInput, QuantExploreState, QuantRegionDraft, QuantRole } from '../../shared/quantificationTypes'

// §8.9 — exposes quantificationRepository.ts to the renderer per the primer's pinned contract
// (3). AMENDED 2026-09-22 (plan doc `## Amendments`, A3): create/setRole now pass the repository's
// full `{ region, replacedBackgroundRegion }` through unnarrowed, so Q-CANVAS's "Replaced
// background for C2" confirmation (§8.9.4) comes from the call's own return value — do NOT derive
// it by diffing list().
export function registerQuantificationIpc(): void {
  ipcMain.handle('quantification:list', (_event, imageId: string) => listQuantRegions(getProjectDb(), imageId))

  ipcMain.handle('quantification:count', (_event, imageId: string) => countQuantRegions(getProjectDb(), imageId))

  ipcMain.handle('quantification:create', (_event, input: CreateQuantRegionInput) => createQuantRegion(getProjectDb(), input))

  ipcMain.handle('quantification:createMany', (_event, imageId: string, regions: QuantRegionDraft[]) => createQuantRegions(getProjectDb(), imageId, regions))

  ipcMain.handle('quantification:updateGeometry', (_event, id: string, geometryJson: string) => {
    updateQuantRegionGeometry(getProjectDb(), id, geometryJson)
  })

  // §8.9.15 - group drag / nudge: several regions, ONE undo step (a nudge run merges into the previous step via `mergeKey`).
  ipcMain.handle('quantification:moveMany', (_event, moves: Array<{ id: string; geometryJson: string }>, mergeKey?: string) => {
    moveQuantRegions(getProjectDb(), moves, typeof mergeKey === 'string' ? mergeKey : undefined)
  })

  ipcMain.handle('quantification:setRole', (_event, id: string, role: QuantRole) => setQuantRegionRole(getProjectDb(), id, role))

  ipcMain.handle('quantification:delete', (_event, id: string) => deleteQuantRegion(getProjectDb(), id))

  // rev 170 — bulk delete for a multi-row selection, one mutateMany/one undo (spec §8.9.7).
  ipcMain.handle('quantification:deleteMany', (_event, ids: string[]) => deleteQuantRegions(getProjectDb(), ids))

  ipcMain.handle('quantification:results', (_event, imageId: string) => getQuantResults(getProjectDb(), getProjectRoot(), imageId))

  ipcMain.handle('quantification:profiles', (_event, regionId: string) => getQuantProfiles(getProjectDb(), getProjectRoot(), regionId))

  // Prompt 168 (spec 10C RP-13) - Explore measurement: read-only results / plots over an in-memory region set (nothing is written)
  ipcMain.handle('quantification:resultsExplored', (_event, imageId: string, state: QuantExploreState) => getQuantResultsExplored(getProjectDb(), getProjectRoot(), imageId, state))
  ipcMain.handle('quantification:profilesExplored', (_event, imageId: string, tool: AnnotationTool, geometry: AnnotationGeometry, quantInverted: boolean) =>
    getQuantProfilesExplored(getProjectDb(), getProjectRoot(), imageId, tool, geometry, quantInverted)
  )

  // rev 168, contract (3+) — live-drag plots against uncommitted geometry; no DB read/write.
  ipcMain.handle('quantification:profilesForGeometry', (_event, imageId: string, tool: AnnotationTool, geometry: AnnotationGeometry) =>
    getQuantProfilesForGeometry(getProjectDb(), getProjectRoot(), imageId, tool, geometry)
  )

  // rev 168, contract (3++) — drag-to-reorder rewrites entry_number, one mutateMany/one undo.
  ipcMain.handle('quantification:reorder', (_event, imageId: string, orderedSignalRegionIds: string[]) => {
    reorderQuantRegions(getProjectDb(), imageId, orderedSignalRegionIds)
  })

  // Prompt 305 (spec Rev 338 RS-1 / RS-2): replicate groups (one undo step) and the statistics (read-only)
  ipcMain.handle('quantification:setGroup', (_event, regionIds: string[], groupName: string | null) => {
    setQuantGroups(getProjectDb(), Array.isArray(regionIds) ? regionIds : [], typeof groupName === 'string' ? groupName : null)
  })
  ipcMain.handle('quantification:groupSuggestions', (_event, imageId: string) => quantGroupSuggestions(getProjectDb(), imageId))
  ipcMain.handle('quantification:quantifiedImages', () => listQuantifiedImages(getProjectDb()))
  ipcMain.handle('quantification:statistics', (_event, imageIds: string[], controlGroup: string | null) =>
    getQuantStatistics(getProjectDb(), getProjectRoot(), Array.isArray(imageIds) ? imageIds : [], typeof controlGroup === 'string' ? controlGroup : null)
  )
}
