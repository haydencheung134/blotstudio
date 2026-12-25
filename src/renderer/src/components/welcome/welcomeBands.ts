// Prompt 322 (spec Rev 343 WN-6): the welcome illustrations' magenta demonstration bands have DIFFERENT THICKNESSES, in the proportions of the user's `Welcome page.svg`
// (measured from the mock's #C71585 paths: the same band length across a row, thin - thick - medium - thickest). Plain data, so a test can read it without React.
//   the Assemble HRAS row 21 / 37 / 26 / 47 of 78; the Prepare quantify regions 16.7 / 29 / 23 / 36 of 52; the Finish figure 18 / 32 / 22 / 42 of 60
export const MOCK_BAND_RATIOS = {
  assemble: [21 / 78, 37 / 78, 26 / 78, 47 / 78],
  prepare: [16.7 / 52, 29 / 52, 23 / 52, 36 / 52],
  finish: [18 / 60, 32 / 60, 22 / 60, 42 / 60]
} as const

// each band's thickness for a band `w` long, to 0.1 of a viewBox unit
export function bandThicknesses(ratios: readonly number[], w: number): number[] {
  return ratios.map((r) => Math.round(r * w * 10) / 10)
}
