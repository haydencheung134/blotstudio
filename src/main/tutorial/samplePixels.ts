// Prompt 181 / 209 / 216 - the sample blots' PIXELS, with no database and no Electron (so a plain-Node test can read them). The band geometry itself is in
// shared/tutorialSample.ts (Prompt 216); this file draws it. sampleLibrary.ts writes the pictures into a library.
import { SAMPLE_CONTENT_SCALE, SAMPLE_FOLDER_IMAGE, SAMPLE_LADDER_BAND_FRACTIONS, SAMPLE_SET_CHANNELS, SAMPLE_SET_NAME,
  SAMPLE_BLOT_HEIGHT, SAMPLE_BLOT_WIDTH, SAMPLE_LANE_BAND_FROM, SAMPLE_LANE_BAND_TO, SAMPLE_LANE_COUNT, SAMPLE_ROW_A, SAMPLE_ROW_C, SAMPLE_ROW_E, SAMPLE_ROW_G, SAMPLE_ROWS_B, SAMPLE_ROWS_D, SAMPLE_ROWS_H, SAMPLE_SHAPES_FILE,
  sampleLaneCentre, sampleRowY, type SampleRow } from '../../shared/tutorialSample'

// Prompt 209 (SL-1): the blot keeps its old size in pixels (SAMPLE_CONTENT_*) and sits in the middle of a picture twice as wide and as high (25 % margin per side)
export const SAMPLE_CONTENT_WIDTH = SAMPLE_BLOT_WIDTH
export const SAMPLE_CONTENT_HEIGHT = SAMPLE_BLOT_HEIGHT
export const SAMPLE_WIDTH = Math.round(SAMPLE_CONTENT_WIDTH / SAMPLE_CONTENT_SCALE)
export const SAMPLE_HEIGHT = Math.round(SAMPLE_CONTENT_HEIGHT / SAMPLE_CONTENT_SCALE)
export const SAMPLE_MARGIN_X = (SAMPLE_WIDTH - SAMPLE_CONTENT_WIDTH) / 2
export const SAMPLE_MARGIN_Y = (SAMPLE_HEIGHT - SAMPLE_CONTENT_HEIGHT) / 2
export const SAMPLE_LANES = SAMPLE_LANE_COUNT

export interface SampleBlotSpec {
  fileName: string
  seed: number
  // Prompt 216 (SL-3): each entry is one band row (shared/tutorialSample.ts SampleRow): `at` / `width` as a fraction of the height; tilted 3 degrees and smiling by default
  bands: readonly SampleRow[]
  // Prompt 200 (TU-14): a ladder lane - sharp bands at these heights (fractions) in lane 1 only; `bands` then fill the other lanes. Absent = `bands` in every lane (as before).
  ladderAt?: readonly number[]
  // Prompt 209 (SL-2): a channel picture of a fluorescence scan - bright bands on a black background (the raw pixels; the set's red / green tint then draws coloured bands on black)
  lightOnDark?: boolean
}

// two blots imported up front (steps 2-6 can start alone), two left as files for the import step; Prompt 200: the ladder picture E is third (SAMPLE_LADDER_INDEX)
export const SAMPLE_IMPORTED: readonly SampleBlotSpec[] = [
  { fileName: 'Sample blot A (actin).png', seed: 11, bands: [SAMPLE_ROW_A] },
  { fileName: 'Sample blot B (target).png', seed: 23, bands: SAMPLE_ROWS_B },
  { fileName: 'Sample blot E (ladder).png', seed: 53, ladderAt: SAMPLE_LADDER_BAND_FRACTIONS, bands: [SAMPLE_ROW_E] },
  // Prompt 216 (SL-4): the Drawing tour's picture (three rows), fourth (SAMPLE_SHAPES_INDEX)
  { fileName: SAMPLE_SHAPES_FILE, seed: 79, bands: SAMPLE_ROWS_H }
]
export const SAMPLE_TO_IMPORT: readonly SampleBlotSpec[] = [
  { fileName: 'Sample blot C.png', seed: 37, bands: [SAMPLE_ROW_C] },
  { fileName: 'Sample blot D.png', seed: 41, bands: SAMPLE_ROWS_D }
]
// Prompt 206 (TU-22): the picture in the sample sub-folder (imported up front; not on disk in the sample files folder)
export const SAMPLE_FOLDER_SPEC: SampleBlotSpec = { fileName: SAMPLE_FOLDER_IMAGE, seed: 67, bands: [SAMPLE_ROW_G] }
// Prompt 206 (TU-22): the two channel pictures of `Sample set F` (TIFF, the same size, one per channel; the seeds are not used by any other picture)
export const SAMPLE_SET_SPECS: readonly SampleBlotSpec[] = [
  { fileName: `${SAMPLE_SET_NAME}_${SAMPLE_SET_CHANNELS[0]}.tif`, seed: 71, bands: [{ at: 0.4, width: 0.03, strength: 1.4 }], lightOnDark: true },
  { fileName: `${SAMPLE_SET_NAME}_${SAMPLE_SET_CHANNELS[1]}.tif`, seed: 73, bands: [{ at: 0.6, width: 0.03, strength: 1.4 }], lightOnDark: true }
]

// mulberry32: the same picture every time for a seed
function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// a blot-like 8-bit picture: dark bands on a light, slightly noisy background (a chemiluminescence film look), one band row per spec band, lanes varying. The blot
// (SAMPLE_CONTENT_* pixels) sits in the middle; the margin around it is the same background as between the lanes (Prompt 209). `lightOnDark` = the negative, black
// background and bright bands (a fluorescence channel), the background at 0..12.
export function sampleBlotPixels(spec: SampleBlotSpec): Uint8Array {
  const width = SAMPLE_WIDTH
  const height = SAMPLE_HEIGHT
  const r = rng(spec.seed)
  const laneStrength = Array.from({ length: SAMPLE_LANES }, () => 0.45 + 0.55 * r())
  // Prompt 216 (SL-3): the ladder lane's bands follow the same tilt and smile as the rows (anchored at lane 1's middle, where the marks go)
  const ladderBands: SampleRow[] = (spec.ladderAt ?? []).map((at) => ({ at, width: 0.012, strength: 1.6, anchorX: sampleLaneCentre(0) })) // sharp: about 4 px at the sample height
  const out = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const cx = x - SAMPLE_MARGIN_X
      const cy = y - SAMPLE_MARGIN_Y
      let ink = 0
      let lane = 0
      let inLane = 0
      if (cx >= 0 && cx < SAMPLE_CONTENT_WIDTH && cy >= 0 && cy < SAMPLE_CONTENT_HEIGHT) {
        const fx = cx / SAMPLE_CONTENT_WIDTH
        const laneF = fx * SAMPLE_LANES
        lane = Math.min(SAMPLE_LANES - 1, Math.floor(laneF))
        // Prompt 216: a band fills the middle of its lane (SAMPLE_LANE_BAND_FROM..TO), with a gap between neighbours; 0 in the gaps, 1 in the middle
        const u = laneF - lane
        inLane = u <= SAMPLE_LANE_BAND_FROM || u >= SAMPLE_LANE_BAND_TO ? 0 : Math.max(0, Math.sin(((u - SAMPLE_LANE_BAND_FROM) / (SAMPLE_LANE_BAND_TO - SAMPLE_LANE_BAND_FROM)) * Math.PI))
        const bands = spec.ladderAt && lane === 0 ? ladderBands : spec.bands
        const fy = cy / SAMPLE_CONTENT_HEIGHT
        for (const b of bands) ink += b.strength * Math.exp(-Math.pow((fy - sampleRowY(b, fx)) / b.width, 2))
      }
      const noise = ((x * 7 + y * 13) % 17) / 17
      const value = 235 - 12 * noise - 190 * Math.min(1, ink * laneStrength[lane] * Math.pow(inLane, 0.6))
      const dark = Math.max(0, Math.min(255, Math.round(value)))
      out[y * width + x] = spec.lightOnDark ? 235 - dark : dark
    }
  }
  return out
}

