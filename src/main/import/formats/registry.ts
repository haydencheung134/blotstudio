// §8.2.6 (rev 240, Prompt 130) - the ONE list of registered instrument formats. The existing TIFF / LI-COR paths are not in it and are untouched: they are
// consulted whenever no registered format claims the file. No format is stored in the database: it is re-identified from the file when needed.
import fs from 'node:fs'
import type { InstrumentFormat } from './types'
import { BIORAD_1SC } from './bioRad1sc'
import { BIORAD_SCN } from './bioRadScn'
import { TYPHOON_GEL } from './typhoonGel'
import { TYPHOON_IMG } from './typhoonImg'

export const INSTRUMENT_FORMATS: readonly InstrumentFormat[] = [TYPHOON_GEL, TYPHOON_IMG, BIORAD_1SC, BIORAD_SCN]

export const FORMAT_SNIFF_BYTES = 4096

// IR-4 (Prompt 239) - every decoder that can make a library image's pixels has an id and an integer version, recorded per panel in passport.json (`decoder`).
// BUMP THE VERSION whenever a change to a decoder can alter the decoded pixels (a fixed byte order, scaling, a new header field honoured...): Verify then says
// `Decoder updated since export (...)` for an older passport instead of `Changed since export`. Ids: each registered format's own id, `tiff-float` for the
// app's own float TIFF reader. Every other file (PNG, JPEG, integer TIFF...) is read by the image library: its id is `sharp` and its version sharp's own
// (main-side, src/main/passport/decoderInfo.ts), because no code of this app decodes those pixels.
export const FLOAT_TIFF_DECODER_ID = 'tiff-float'
export const DECODER_VERSIONS: Readonly<Record<string, number>> = {
  [TYPHOON_GEL.id]: 1,
  [TYPHOON_IMG.id]: 1,
  [BIORAD_1SC.id]: 1,
  [BIORAD_SCN.id]: 1,
  [FLOAT_TIFF_DECODER_ID]: 1
}

export function formatById(id: string): InstrumentFormat | null {
  return INSTRUMENT_FORMATS.find((format) => format.id === id) ?? null
}

// The first registered format that claims the file, or null. Reads only the first bytes (plus the few tags a format asks for); never throws.
export function identifyInstrumentFormat(filePath: string): InstrumentFormat | null {
  let head: Buffer
  try {
    const fd = fs.openSync(filePath, 'r')
    try {
      head = Buffer.alloc(FORMAT_SNIFF_BYTES)
      head = head.subarray(0, fs.readSync(fd, head, 0, FORMAT_SNIFF_BYTES, 0))
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    return null
  }
  for (const format of INSTRUMENT_FORMATS) {
    try {
      if (format.identify(filePath, head)) return format
    } catch {
      // a format that throws while identifying simply does not claim the file
    }
  }
  return null
}
