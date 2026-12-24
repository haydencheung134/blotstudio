// §6.7: the "Set Image Resolution" modal's units dropdown is a fixed bidirectional list, not
// free text — generated as both directions for each of a small set of common unit names.

export interface ResolutionUnitOption {
  value: string // stable key for the <select>, e.g. 'px_per_unit:µm'
  label: string // e.g. 'px/µm'
  units: 'px_per_unit' | 'unit_per_px'
  unitName: string
}

const UNIT_NAMES = ['µm', 'mm', 'nm'] as const

export const RESOLUTION_UNIT_OPTIONS: ResolutionUnitOption[] = UNIT_NAMES.flatMap((unitName) => [
  { value: `px_per_unit:${unitName}`, label: `px/${unitName}`, units: 'px_per_unit' as const, unitName },
  { value: `unit_per_px:${unitName}`, label: `${unitName}/px`, units: 'unit_per_px' as const, unitName }
])

export function resolutionUnitOptionValue(units: 'px_per_unit' | 'unit_per_px', unitName: string): string {
  return `${units}:${unitName}`
}

export function findResolutionUnitOption(
  units: string | null,
  unitName: string | null
): ResolutionUnitOption | undefined {
  if (!units || !unitName) return undefined
  return RESOLUTION_UNIT_OPTIONS.find((o) => o.value === resolutionUnitOptionValue(units as 'px_per_unit' | 'unit_per_px', unitName))
}
