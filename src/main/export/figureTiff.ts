// Prompt 175 (spec Rev 277 FA-1) - `Export figure ▾` > `as TIFF`: the SAME pixels as the PNG export (the renderer renders the figure PNG exactly as for
// `as PNG`; this only re-encodes it), written by sharp: LZW (lossless), RGB on white (no alpha; the figure PNG is already opaque on white, EX-2, so flattening
// changes no pixel), the resolution tags set to the export resolution. No CMYK. The passport's embedded copy is added afterwards (shared/passport/tiffPassport.ts).
import sharp from 'sharp'

// User decision (Prompt 175): 300 dpi - the usual journal number. The pixels are the PNG's; a reader at 300 dpi prints the figure about 4% smaller than the SVG
// (which is 96 figure units per inch with the PNG at 3x, i.e. 288 px per inch).
export const FIGURE_TIFF_DPI = 300

export async function figurePngToTiff(png: Uint8Array): Promise<Buffer> {
  const pxPerMm = FIGURE_TIFF_DPI / 25.4 // sharp takes pixels per mm and writes them in the unit asked for
  return sharp(Buffer.from(png.buffer, png.byteOffset, png.byteLength))
    .flatten({ background: '#ffffff' })
    .toColourspace('srgb')
    .tiff({ compression: 'lzw', xres: pxPerMm, yres: pxPerMm, resolutionUnit: 'inch' })
    .toBuffer()
}
