// IR-4 (Prompt 239, spec Rev 310) - which decoder made an image's pixels, and its version today. The registered instrument formats and the app's own float TIFF
// reader have an integer version in the registry (formats/registry.ts DECODER_VERSIONS: bump it whenever a decoder change can alter decoded pixels); every
// other file is read by the image library (`sharp`, with sharp's own version). Recorded per panel in passport.json; Verify compares it with today's.
import sharp from 'sharp'
import { DECODER_VERSIONS, FLOAT_TIFF_DECODER_ID, identifyInstrumentFormat } from '../import/formats/registry'
import type { PassportDecoder } from '../../shared/passport/passportTypes'

export const IMAGE_LIBRARY_DECODER_ID = 'sharp'

// verify scripts only: pretend a decoder has another version today (the `decoder updated` path of Verify); null removes the override
const testOverrides = new Map<string, number | string>()
export function overrideDecoderVersionForTest(id: string, version: number | string | null): void {
  if (version === null) testOverrides.delete(id)
  else testOverrides.set(id, version)
}

export function currentDecoderVersion(id: string): number | string {
  const override = testOverrides.get(id)
  if (override !== undefined) return override
  if (id === IMAGE_LIBRARY_DECODER_ID) return String((sharp as unknown as { versions?: { sharp?: string } }).versions?.sharp ?? 'unknown')
  return DECODER_VERSIONS[id] ?? 1
}

// The decoder of a stored original (the path the library resolved) with the row's stored pixel format. Mirrors decodedCache.ensureDecoded: a registered format
// first, then a float TIFF through the app's own reader, else the image library.
export function decoderOf(storedPath: string, pixelFormat: string | null): PassportDecoder {
  const format = identifyInstrumentFormat(storedPath)
  const id = format ? format.id : pixelFormat === 'float' ? FLOAT_TIFF_DECODER_ID : IMAGE_LIBRARY_DECODER_ID
  return { id, version: currentDecoderVersion(id) }
}

// What an older passport recorded: a passport without the field (before Prompt 239) counts as version 1 of today's decoder; for a file the image library reads
// (no version of its own was ever written) an absent field counts as today's version, so it can never read as `decoder updated`.
export function recordedDecoder(recorded: PassportDecoder | undefined, today: PassportDecoder): PassportDecoder {
  if (recorded && typeof recorded.id === 'string' && (typeof recorded.version === 'number' || typeof recorded.version === 'string')) return recorded
  return today.id === IMAGE_LIBRARY_DECODER_ID ? { ...today } : { id: today.id, version: 1 }
}

export const decoderChanged = (was: PassportDecoder, now: PassportDecoder): boolean => was.id !== now.id || String(was.version) !== String(now.version)

// `Decoder updated since export (<format> decoder <old> -> <new>); the stored settings match.` (IR-4 DEFAULT wording)
export function decoderUpdatedText(was: PassportDecoder, now: PassportDecoder): string {
  const what = was.id === now.id ? `${now.id} decoder ${was.version} -> ${now.version}` : `${was.id} decoder ${was.version} -> ${now.id} decoder ${now.version}`
  return `Decoder updated since export (${what}); the stored settings match.`
}
