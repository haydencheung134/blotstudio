// Prompt 238 (spec Rev 310 IR-1, IR-3, IR-9, IR-13) - the honest wording, on fixtures and on the sources of the texts. Plain node:
//   - every source kind (instrument raw, 16-bit, float, 8-bit PNG / TIFF, JPEG, JPEG without a stored depth, GIF, SVG) gets the right saturation sentence and the right
//     lossy / palette / drawing line in passport.json's legend, in `Copy legend text` (legend.txt), in the report HTML (Saturation and Source note rows) and in the
//     read-only stored-facts path's inputs (the legend is ONE function of stored facts, shared by get_figure_text);
//   - the scope line in the report; the package README (journal identifier, the .sha256.txt only a convenience, the manifest a corruption check, the scope line);
//   - the bar texts (the compare line, the red bar) as written in ReviewPackageBar.tsx.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-passport-honest-text.js
import fs from 'node:fs'
import path from 'node:path'
import { buildPassport, legendFileText, orderPanels, type PassportCellFacts, type PassportImageFacts } from '../src/shared/passport/buildPassport'
import { buildPassportHtml, PASSPORT_SCOPE_TEXT } from '../src/shared/passport/reportHtml'
import { lossySourceText, saturationCannotText, sourceNoteText } from '../src/shared/sourceKind'
import type { PassportJson } from '../src/shared/passport/passportTypes'

let failures = 0
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok   ${label}`)
  else {
    failures++
    console.log(`  FAIL ${label}`)
  }
}

const NA_8BIT = 'Saturation cannot be assessed: the source is an 8-bit export.'
const NA_LOSSY = 'Saturation cannot be assessed: the source uses lossy compression.'

function image(id: string, over: Partial<PassportImageFacts> = {}): PassportImageFacts {
  return {
    id,
    originalFileName: `${id}.tif`,
    fileSizeBytes: 1000,
    contentHash: 'a'.repeat(64),
    mimeType: 'image/tiff',
    pixelFormat: 'ushort',
    format: 'ushort',
    greyscale: true,
    orientedWidth: 200,
    orientedHeight: 100,
    resolution: { x: null, y: null, units: null, unitName: null },
    nominalMax: 65535,
    saturationValue: 65535,
    channel: { title: null, rawLabel: null, excitationNm: null, emissionNm: null, color: null, tintOff: true },
    imageSet: null,
    acquisition: null,
    quantificationRegions: 0,
    stats: { dataMin: 100, dataMax: 40000, histLo: 100, histHi: 40000, histBins: new Uint32Array(1024), nPixels: 10000, nAtSaturation: 0 },
    ...over
  }
}
const ACQ = { sourceKind: 'licor-zip', sourceFileName: 'scan.zip', sourceSha256: 'b'.repeat(64), vendor: 'LI-COR', model: 'Odyssey CLx', instrumentName: null, softwareVersion: null, firmwareVersion: null, acquiredAt: '2026-11-03T10:00:00-08:00', scanAreaName: null, scanUser: null, scanComment: null, rawMetadataText: null } as unknown as PassportImageFacts['acquisition']

function cell(id: string, imageId: string, col: number): PassportCellFacts {
  return {
    cellId: id,
    rowIndex: 0,
    columnStart: col,
    annotation: { id: `a-${id}`, name: id, entryName: id, proteinName: id },
    imageId,
    frame: { leftEdgeCenter: { x: 10, y: 50 }, rightEdgeCenter: { x: 110, y: 50 } },
    frameHeightPx: 20,
    orientation: 0,
    display: { min: 0, max: 255, gamma: 1, inverted: false },
    fromLockSnapshot: false
  }
}

function passportOf(images: PassportImageFacts[]): PassportJson {
  const cells = images.map((im, i) => cell(`c${i + 1}`, im.id, i))
  const imap = new Map(images.map((i) => [i.id, i]))
  const order = orderPanels(cells, null)
  return buildPassport({
    passportId: '11111111-2222-3333-4444-555555555555',
    appVersion: '0.3.0',
    exportedAt: '2026-12-14T00:00:00.000+00:00',
    figure: { id: 'f', name: 'Fig', lockedAt: null, sourceChangedSinceLock: false },
    format: 'png',
    background: 'transparent',
    failedCropCells: 0,
    exportedFileName: 'Fig.png',
    layout: null,
    cells,
    images: imap,
    cropFacts: new Map(),
    sources: [...new Set(order.map((c) => c.imageId))].map((id, i) => ({ index: i + 1, imageId: id, originalFileName: imap.get(id)!.originalFileName, status: 'matches' as const, statusNote: null, contentHash: imap.get(id)!.contentHash, contentHashKind: 'file' as const, channelIndex: null, file: null, cropsPicture: null, companions: [] }))
  })
}

const KINDS: Array<{ name: string; over: Partial<PassportImageFacts>; sat: string | null; lossy: string | null }> = [
  { name: 'raw', over: { mimeType: 'application/x-typhoon-img', acquisition: ACQ, pixelFormat: 'ushort' }, sat: null, lossy: null },
  { name: '16-bit', over: { pixelFormat: 'ushort' }, sat: null, lossy: null },
  { name: 'float', over: { mimeType: 'image/tiff', pixelFormat: 'float', format: 'float', nominalMax: null, saturationValue: null }, sat: null, lossy: null },
  { name: '8-bit PNG', over: { mimeType: 'image/png', originalFileName: 'blot.png', pixelFormat: 'uchar', format: 'uchar', nominalMax: 255, saturationValue: 255 }, sat: NA_8BIT, lossy: null },
  { name: '8-bit TIFF', over: { mimeType: 'image/tiff', pixelFormat: 'uchar', format: 'uchar', nominalMax: 255, saturationValue: null }, sat: NA_8BIT, lossy: null },
  { name: 'JPEG', over: { mimeType: 'image/jpeg', originalFileName: 'blot.jpg', pixelFormat: 'uchar', format: 'uchar', nominalMax: 255, saturationValue: null }, sat: NA_8BIT, lossy: 'the source is a JPEG (lossy compression); use caution when quantifying.' },
  { name: 'JPEG, depth not stored', over: { mimeType: 'image/jpeg', originalFileName: 'blot2.jpeg', pixelFormat: null, nominalMax: null, saturationValue: null }, sat: NA_LOSSY, lossy: 'the source is a JPEG (lossy compression); use caution when quantifying.' },
  { name: 'GIF', over: { mimeType: 'image/gif', originalFileName: 'blot.gif', pixelFormat: 'uchar', format: 'uchar', nominalMax: 255, saturationValue: null }, sat: NA_8BIT, lossy: null }, // Q-4 (Prompt 242): only the 8-bit sentence; the `256 colours` note stays at import
  { name: 'SVG (stored as a PNG)', over: { mimeType: 'image/png', originalFileName: 'drawing.svg', pixelFormat: 'uchar', format: 'uchar', nominalMax: 255, saturationValue: null }, sat: NA_8BIT, lossy: 'the source is a drawing (SVG), not a scan.' }
]

function main(): void {
  console.log('1. each source kind: saturation sentence and lossy line, in the legend, legend.txt and the report')
  for (const k of KINDS) {
    const json = passportOf([image('src', { ...k.over })])
    const legend = json.legend.legendText
    const html = buildPassportHtml(json)
    const fn = `src.${k.name}`
    void fn
    const input = { mimeType: json.panels[0].image.mimeType, originalFileName: json.panels[0].image.originalFileName, pixelFormat: json.panels[0].image.pixelFormat as 'uchar' | 'ushort' | 'float' | null, hasAcquisition: json.panels[0].acquisition !== null }
    check(saturationCannotText(input) === k.sat, `${k.name}: saturationCannotText = ${k.sat ?? 'none'}`)
    check(lossySourceText(input) === k.lossy, `${k.name}: lossySourceText = ${k.lossy ?? 'none'}`)
    if (k.sat) {
      const lower = k.sat.charAt(0).toLowerCase() + k.sat.slice(1, -1)
      check(legend.includes(`; ${lower}`) || legend.includes(`: ${lower}`), `${k.name}: the legend says "${lower}"`)
      check(!/no saturated pixels|at the detector maximum/.test(legend), `${k.name}: the legend makes no saturation count / "no saturated pixels" claim`)
      check(html.includes(`<td>${k.sat}</td>`), `${k.name}: the report's Saturation row is the exact sentence`)
      check(!html.includes('detector maximum not stated'), `${k.name}: the report does not say "detector maximum not stated"`)
    } else {
      check(!/cannot be assessed/i.test(legend) && !/cannot be assessed/i.test(html), `${k.name}: no "cannot be assessed" sentence (today's sentences stay)`)
    }
    if (k.lossy) {
      check(legend.includes(k.lossy.slice(0, -1)) && /^P1: /m.test(legend), `${k.name}: the legend line names the panel and says "${k.lossy.slice(0, -1)}"`)
      check(html.includes(`P1: ${k.lossy}`.replace(/&/g, '&amp;')), `${k.name}: the report's Source note row says P1: ${k.lossy}`)
    } else {
      check(!html.includes('Source note'), `${k.name}: no Source note row`)
    }
    check(legendFileText(json).includes(legend) && JSON.stringify(json).includes(legend.split('\n')[0].replace(/"/g, '\\"')), `${k.name}: Copy legend text (legend.txt) and passport.json carry the same legend`)
  }
  // raw / 16-bit / float keep today's sentences exactly
  const raw = passportOf([image('src', { mimeType: 'application/x-typhoon-img', acquisition: ACQ })])
  check(/no saturated pixels\.$/m.test(raw.legend.legendText.split('\n')[0]), `raw keeps "no saturated pixels" (${raw.legend.legendText.split('\n')[0]})`)
  const sixteen = passportOf([image('src', { stats: { dataMin: 1, dataMax: 65535, histLo: 1, histHi: 65535, histBins: new Uint32Array(1024), nPixels: 10000, nAtSaturation: 5 } })])
  check(/5 pixels \(0\.05%\) at the detector maximum/.test(sixteen.legend.legendText), `16-bit keeps its saturated-pixel count sentence (${sixteen.legend.legendText.split('\n')[0]})`)

  console.log('2. mixed figure: panels of one kind share a line')
  const mixed = passportOf([image('a', { mimeType: 'image/jpeg', originalFileName: 'a.jpg', pixelFormat: 'uchar', format: 'uchar', saturationValue: null }), image('b', { mimeType: 'image/jpeg', originalFileName: 'b.jpg', pixelFormat: 'uchar', format: 'uchar', saturationValue: null }), image('c', { mimeType: 'application/x-typhoon-img', acquisition: ACQ })])
  const lines = mixed.legend.legendText.split('\n')
  check(lines.some((l) => l.startsWith('P1, P2: ') && l.includes('the source is a JPEG (lossy compression); use caution when quantifying')), `P1 and P2 share the JPEG line (${lines.join(' / ')})`)
  check(!lines.some((l) => l.startsWith('P3: ') && /cannot be assessed|JPEG/.test(l)), 'the raw panel P3 gets neither sentence')

  console.log('3. the notes by file type (import, Quantify)')
  check(sourceNoteText({ mimeType: 'image/jpeg', originalFileName: 'x.jpg' }) === 'JPEG uses lossy compression: fine for figures, use caution for quantification.', 'JPEG note')
  check(sourceNoteText({ mimeType: 'image/gif', originalFileName: 'x.gif' }) === 'GIF has only 256 colours: fine for figures, use caution for quantification.', 'GIF note')
  check(sourceNoteText({ mimeType: 'image/png', originalFileName: 'x.svg' }) === 'SVG is a drawing, not a scan: fine for figures, not for quantification.', 'SVG note (stored as a PNG, found by its file name)')
  check(sourceNoteText({ mimeType: 'image/tiff', originalFileName: 'x.tif' }) === null && sourceNoteText({ mimeType: 'application/x-typhoon-img', originalFileName: 'x.img' }) === null && sourceNoteText({ mimeType: 'image/png', originalFileName: 'x.png' }) === null, 'no note for TIFF, instrument raw or PNG')

  console.log('4. scope line, README, bar texts')
  check(PASSPORT_SCOPE_TEXT === 'Scope: this passport supports submission and peer review. Journals re-encode figures, so after publication the deposited source data is the record.', 'the scope text')
  check(buildPassportHtml(raw).includes(PASSPORT_SCOPE_TEXT), 'the report (html, and so the pdf) carries the scope line')
  const pkg = fs.readFileSync(path.resolve('src/main/reviewPackage/createPackage.ts'), 'utf8')
  check(/identifier the journal's submission system shows for your upload/.test(pkg) && /only a\s+convenience/.test(pkg), "README: compare with the journal's identifier; the .sha256.txt is only a convenience")
  check(/corruption check: it detects damage and simple changes/.test(pkg) && /PASSPORT_SCOPE_TEXT\}/.test(pkg), 'README: the manifest is a corruption check (damage and simple changes); the scope line')
  const bar = fs.readFileSync(path.resolve('src/renderer/src/components/reviewPackage/ReviewPackageBar.tsx'), 'utf8')
  check(bar.includes("Compare this with the identifier the journal's submission system shows for your upload."), 'the compare line names the journal identifier')
  check(bar.includes("This package's files do not match its manifest: it was damaged or changed after it was made.") && !/altered since it was created/.test(bar), 'the red bar says damaged or changed, not proof of tampering')
  const all = [pkg, bar, fs.readFileSync(path.resolve('src/shared/passport/reportHtml.ts'), 'utf8'), fs.readFileSync(path.resolve('src/shared/passport/legendText.ts'), 'utf8')].join('\n')
  check(!/proves? (no|that no) tamper|tamper-proof|cannot be tampered/i.test(all), 'no text claims the manifest proves no tampering')

  if (failures > 0) {
    console.log(`verify-passport-honest-text: ${failures} check(s) FAILED`)
    process.exit(1)
  }
  console.log('verify-passport-honest-text: all checks passed')
}

main()
