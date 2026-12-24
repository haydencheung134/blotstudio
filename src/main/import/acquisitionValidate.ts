// Prompt 118 - `acquisition:commit` crosses the IPC boundary, so its arguments are re-built field by field here (never passed through as received):
// every string is length-capped, numbers are checked finite, colours must be #rrggbb, counts are capped, and `memberPath` must be an absolute path of an
// existing regular file (commitAcquisition then checks the magic bytes, exactly as importFiles does for a dropped file). The renderer is trusted for
// WHICH files to import (as it already is for `import:analyze` / `import:commit`), not for anything else.
import fs from 'node:fs'
import path from 'node:path'
import type {
  AcquisitionChannelChoice,
  AcquisitionChannelDescriptor,
  AcquisitionChoices,
  AcquisitionDescriptor,
  AcquisitionScanArea
} from '../../shared/acquisitionTypes'
import { MAX_CHANNELS } from '../../shared/channelColors'
import { isValidWindow } from '../../shared/floatWindow'

export class AcquisitionRequestError extends Error {}

const MAX_AREAS = 64
const MAX_TEXT = 1_000_000 // the verbatim _acq.txt can be long; everything else is capped far lower
const KINDS = ['fluorescence', 'chemi', 'epi', 'rgb', 'unknown'] as const

function fail(message: string): never {
  throw new AcquisitionRequestError(`Invalid acquisition request: ${message}`)
}
function obj(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail(`${what} must be an object`)
  return value as Record<string, unknown>
}
function str(value: unknown, what: string, max = 500): string {
  if (typeof value !== 'string' || value.length > max) fail(`${what} must be text of at most ${max} characters`)
  return value
}
function strOrNull(value: unknown, what: string, max = 500): string | null {
  return value === null || value === undefined ? null : str(value, what, max)
}
function numOrNull(value: unknown, what: string): number | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${what} must be a finite number`)
  return value
}

function channel(raw: unknown, where: string): AcquisitionChannelDescriptor {
  const c = obj(raw, where)
  const memberPath = str(c.memberPath, `${where}.memberPath`, 4096)
  if (!path.isAbsolute(memberPath)) fail(`${where}.memberPath must be an absolute path`)
  let stat: fs.Stats
  try {
    stat = fs.statSync(memberPath)
  } catch {
    fail(`${where}.memberPath does not exist`)
  }
  if (!stat.isFile()) fail(`${where}.memberPath is not a file`)
  const kind = (KINDS as readonly string[]).includes(c.kind as string) ? (c.kind as AcquisitionChannelDescriptor['kind']) : 'unknown'
  const colorHint = strOrNull(c.colorHint, `${where}.colorHint`, 7)
  if (colorHint !== null && !/^#[0-9a-fA-F]{6}$/.test(colorHint)) fail(`${where}.colorHint must be #rrggbb`)
  let displayWindow: AcquisitionChannelDescriptor['displayWindow'] = null
  if (c.displayWindow !== null && c.displayWindow !== undefined) {
    const w = obj(c.displayWindow, `${where}.displayWindow`)
    const min = numOrNull(w.min, `${where}.displayWindow.min`)
    const max = numOrNull(w.max, `${where}.displayWindow.max`)
    if (min === null || max === null || !isValidWindow(min, max)) fail(`${where}.displayWindow needs min < max`)
    displayWindow = { min, max }
  }
  let settingsRgb: AcquisitionChannelDescriptor['settingsRgb'] = null
  if (Array.isArray(c.settingsRgb)) {
    if (c.settingsRgb.length !== 3 || !c.settingsRgb.every((v) => typeof v === 'number' && Number.isFinite(v))) fail(`${where}.settingsRgb must be three numbers`)
    settingsRgb = [c.settingsRgb[0], c.settingsRgb[1], c.settingsRgb[2]] as const
  }
  const ex = numOrNull(c.wavelengthEx, `${where}.wavelengthEx`)
  const em = numOrNull(c.wavelengthEm, `${where}.wavelengthEm`)
  return {
    memberPath,
    label: str(c.label, `${where}.label`, 100),
    rawLabel: str(c.rawLabel, `${where}.rawLabel`, 200),
    kind,
    ...(ex !== null ? { wavelengthEx: ex } : {}),
    ...(em !== null ? { wavelengthEm: em } : {}),
    imageDisplayMode: strOrNull(c.imageDisplayMode, `${where}.imageDisplayMode`, 100),
    settingsRgb,
    colorHint,
    displayWindow,
    ...(c.acqSettingsText !== undefined && c.acqSettingsText !== null ? { acqSettingsText: str(c.acqSettingsText, `${where}.acqSettingsText`, 5000) } : {})
  }
}

export function validateFolderRequest(rawFolderPath: unknown, rawChoices: unknown, rawParentId: unknown): { folderPath: string; choices: AcquisitionChoices; parentId: string | null } {
  const folderPath = str(rawFolderPath, 'folderPath', 4096)
  if (!path.isAbsolute(folderPath)) fail('folderPath must be an absolute path')
  let stat: fs.Stats
  try {
    stat = fs.statSync(folderPath)
  } catch {
    fail('the folder does not exist')
  }
  if (!stat.isDirectory()) fail('folderPath is not a folder')
  // the choices have the same shape as a zip's; reuse its validation with a placeholder zip name
  const shape = validateChoicesShape(rawChoices)
  if (rawParentId !== null && rawParentId !== undefined && typeof rawParentId !== 'string') fail('parentId must be text or null')
  return { folderPath, choices: shape, parentId: (rawParentId as string | null | undefined) ?? null }
}

function validateChoicesShape(rawChoices: unknown): AcquisitionChoices {
  const c = obj(rawChoices, 'choices')
  if (!Array.isArray(c.scanAreas) || c.scanAreas.length > MAX_AREAS) fail('choices.scanAreas is too long')
  return {
    scanAreas: c.scanAreas.map((rawArea: unknown, a: number) => {
      const area = obj(rawArea, `choices.scanAreas[${a}]`)
      if (!Array.isArray(area.channels) || area.channels.length > MAX_CHANNELS) fail(`choices.scanAreas[${a}].channels is too long`)
      return {
        channels: area.channels.map((rawChoice: unknown, k: number): AcquisitionChannelChoice => {
          const choice = obj(rawChoice, `choices.scanAreas[${a}].channels[${k}]`)
          if (typeof choice.include !== 'boolean') fail('include must be true or false')
          if (choice.duplicate !== 'skip' && choice.duplicate !== 'use-existing' && choice.duplicate !== 'copy') fail('duplicate must be skip, use-existing or copy')
          return { include: choice.include, duplicate: choice.duplicate }
        })
      }
    })
  }
}

// `acquisition:commitZip` knows the scan areas only after it has read the zip, so its choices are validated for SHAPE and size here (the commit ignores a
// choice with no matching channel and defaults a missing one).
export function validateZipRequest(rawZipPath: unknown, rawChoices: unknown, rawParentId: unknown): { zipPath: string; choices: AcquisitionChoices; parentId: string | null } {
  const zipPath = str(rawZipPath, 'zipPath', 4096)
  if (!path.isAbsolute(zipPath) || !/\.zip$/i.test(zipPath)) fail('zipPath must be an absolute path of a .zip file')
  let stat: fs.Stats
  try {
    stat = fs.statSync(zipPath)
  } catch {
    fail('the zip does not exist')
  }
  if (!stat.isFile()) fail('zipPath is not a file')
  const c = obj(rawChoices, 'choices')
  if (!Array.isArray(c.scanAreas) || c.scanAreas.length > MAX_AREAS) fail('choices.scanAreas is too long')
  const choices: AcquisitionChoices = {
    scanAreas: c.scanAreas.map((rawArea: unknown, a: number) => {
      const area = obj(rawArea, `choices.scanAreas[${a}]`)
      if (!Array.isArray(area.channels) || area.channels.length > MAX_CHANNELS) fail(`choices.scanAreas[${a}].channels is too long`)
      return {
        channels: area.channels.map((rawChoice: unknown, k: number): AcquisitionChannelChoice => {
          const choice = obj(rawChoice, `choices.scanAreas[${a}].channels[${k}]`)
          if (typeof choice.include !== 'boolean') fail('include must be true or false')
          if (choice.duplicate !== 'skip' && choice.duplicate !== 'use-existing' && choice.duplicate !== 'copy') fail('duplicate must be skip, use-existing or copy')
          return { include: choice.include, duplicate: choice.duplicate }
        })
      }
    })
  }
  if (rawParentId !== null && rawParentId !== undefined && typeof rawParentId !== 'string') fail('parentId must be text or null')
  return { zipPath, choices, parentId: (rawParentId as string | null | undefined) ?? null }
}

export function validateAcquisitionRequest(
  rawDescriptor: unknown,
  rawChoices: unknown,
  rawParentId: unknown
): { descriptor: AcquisitionDescriptor; choices: AcquisitionChoices; parentId: string | null } {
  const d = obj(rawDescriptor, 'descriptor')
  if (d.sourceKind !== 'licor-zip' && d.sourceKind !== 'channel-folder') fail('sourceKind must be licor-zip or channel-folder')
  const source = obj(d.source, 'source')
  let instrument: AcquisitionDescriptor['instrument'] = null
  if (d.instrument !== null && d.instrument !== undefined) {
    const i = obj(d.instrument, 'instrument')
    instrument = {
      vendor: strOrNull(i.vendor, 'instrument.vendor', 200),
      model: strOrNull(i.model, 'instrument.model', 200),
      name: strOrNull(i.name, 'instrument.name', 200),
      softwareVersion: strOrNull(i.softwareVersion, 'instrument.softwareVersion', 200),
      firmwareVersion: strOrNull(i.firmwareVersion, 'instrument.firmwareVersion', 200)
    }
  }
  if (!Array.isArray(d.scanAreas) || d.scanAreas.length === 0 || d.scanAreas.length > MAX_AREAS) fail(`scanAreas must hold 1-${MAX_AREAS} scan areas`)
  const scanAreas: AcquisitionScanArea[] = d.scanAreas.map((rawArea: unknown, a: number) => {
    const area = obj(rawArea, `scanAreas[${a}]`)
    if (!Array.isArray(area.channels) || area.channels.length === 0 || area.channels.length > MAX_CHANNELS) fail(`scanAreas[${a}].channels must hold 1-${MAX_CHANNELS} channels`)
    let areaMm: AcquisitionScanArea['areaMm'] = null
    if (area.areaMm !== null && area.areaMm !== undefined) {
      const m = obj(area.areaMm, `scanAreas[${a}].areaMm`)
      const x = numOrNull(m.x, 'areaMm.x')
      const y = numOrNull(m.y, 'areaMm.y')
      const w = numOrNull(m.w, 'areaMm.w')
      const h = numOrNull(m.h, 'areaMm.h')
      if (x === null || y === null || w === null || h === null) fail(`scanAreas[${a}].areaMm needs x, y, w, h`)
      areaMm = { x, y, w, h }
    }
    return {
      name: str(area.name, `scanAreas[${a}].name`, 200),
      comment: strOrNull(area.comment, `scanAreas[${a}].comment`, 2000),
      areaMm,
      channels: area.channels.map((rawChannel: unknown, c: number) => channel(rawChannel, `scanAreas[${a}].channels[${c}]`)),
      rawMetadataText: strOrNull(area.rawMetadataText, `scanAreas[${a}].rawMetadataText`, MAX_TEXT)
    }
  })
  const descriptor: AcquisitionDescriptor = {
    sourceKind: d.sourceKind,
    source: {
      path: str(source.path, 'source.path', 4096),
      name: str(source.name, 'source.name', 500),
      sha256: strOrNull(source.sha256, 'source.sha256', 64),
      sizeBytes: numOrNull(source.sizeBytes, 'source.sizeBytes')
    },
    instrument,
    acquiredAt: strOrNull(d.acquiredAt, 'acquiredAt', 100),
    user: strOrNull(d.user, 'user', 500),
    comment: strOrNull(d.comment, 'comment', 2000),
    warnings: Array.isArray(d.warnings) ? d.warnings.filter((w): w is string => typeof w === 'string').slice(0, 50).map((w) => w.slice(0, 500)) : [],
    scanAreas
  }

  const c = obj(rawChoices, 'choices')
  if (!Array.isArray(c.scanAreas) || c.scanAreas.length > scanAreas.length) fail('choices.scanAreas does not match the descriptor')
  const choices: AcquisitionChoices = {
    scanAreas: c.scanAreas.map((rawArea: unknown, a: number) => {
      const area = obj(rawArea, `choices.scanAreas[${a}]`)
      if (!Array.isArray(area.channels) || area.channels.length > scanAreas[a].channels.length) fail(`choices.scanAreas[${a}].channels does not match the descriptor`)
      return {
        channels: area.channels.map((rawChoice: unknown, k: number): AcquisitionChannelChoice => {
          const choice = obj(rawChoice, `choices.scanAreas[${a}].channels[${k}]`)
          if (typeof choice.include !== 'boolean') fail('include must be true or false')
          if (choice.duplicate !== 'skip' && choice.duplicate !== 'use-existing' && choice.duplicate !== 'copy') fail('duplicate must be skip, use-existing or copy')
          return { include: choice.include, duplicate: choice.duplicate }
        })
      }
    })
  }
  if (rawParentId !== null && rawParentId !== undefined && typeof rawParentId !== 'string') fail('parentId must be text or null')
  return { descriptor, choices, parentId: (rawParentId as string | null | undefined) ?? null }
}

// Prompt 130: ONE file read by a registered instrument format (a Typhoon .gel): an absolute path to a regular file, plus the same choices as a zip.
export function validateFileRequest(rawFilePath: unknown, rawChoices: unknown, rawParentId: unknown): { filePath: string; choices: AcquisitionChoices; parentId: string | null } {
  const filePath = str(rawFilePath, 'filePath', 4096)
  if (!path.isAbsolute(filePath)) fail('filePath must be an absolute path')
  let stat: fs.Stats
  try {
    stat = fs.statSync(filePath)
  } catch {
    fail('the file does not exist')
  }
  if (!stat.isFile()) fail('filePath is not a file')
  const shape = validateChoicesShape(rawChoices)
  if (rawParentId !== null && rawParentId !== undefined && typeof rawParentId !== 'string') fail('parentId must be text or null')
  return { filePath, choices: shape, parentId: (rawParentId as string | null | undefined) ?? null }
}
