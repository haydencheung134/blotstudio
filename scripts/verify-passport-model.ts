// Prompt 161 (spec 10B) - the pure Figure Passport pieces on fixtures: the builder (field set, P1..Pn order, privacy, version / id), the legend + methods text
// (linear full range, gamma with its formula, inverted, saturation, rotated / mirrored, grouping of mixed panels, clauses omitted unless true for all), the PNG
// iTXt round trip (pixels byte-identical, chunk readable, every CRC valid) and the SVG <metadata> round trip. Plain node:
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-passport-model.js
import sharp from 'sharp'
import { buildPassport, embeddedCopy, legendFileText, orderPanels, orientationWords, pixelSizeUm, type PassportCellFacts, type PassportImageFacts } from '../src/shared/passport/buildPassport'
import { buildLegend, panelListText, storedDateText } from '../src/shared/passport/legendText'
import { embedPassportInPng, embedPassportInSvg, listPngChunks, readPassportFromPng, readPassportFromSvg, stripPassportFromSvg } from '../src/shared/passport/embedCodecs'
import { PASSPORT_PNG_KEYWORD, type ExportLayoutRecord, type PassportJson, type PassportReplacement } from '../src/shared/passport/passportTypes'
import { replacementDateText } from '../src/shared/replaceRecord'
import { buildPassportHtml, escapeHtml, relativeUrl } from '../src/shared/passport/reportHtml'

let failures = 0
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok   ${label}`)
  else {
    failures++
    console.log(`  FAIL ${label}`)
  }
}

function stats(min: number, max: number, nAtSat: number | null, n = 10000): PassportImageFacts['stats'] {
  const bins = new Uint32Array(1024)
  bins[0] = n / 2
  bins[1023] = n / 2
  return { dataMin: min, dataMax: max, histLo: min, histHi: max, histBins: bins, nPixels: n, nAtSaturation: nAtSat }
}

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
    resolution: { x: 11.811, y: 11.811, units: 'px_per_unit', unitName: 'mm' },
    nominalMax: 65535,
    saturationValue: 65535,
    channel: { title: 'IRDye 800', rawLabel: '785Ex-820Em', excitationNm: 785, emissionNm: 820, color: '#00ff00', tintOff: false },
    imageSet: { name: 'Blot A', channelSlot: 'C2' },
    acquisition: { sourceKind: 'licor-zip', sourceFileName: 'scan.zip', sourceSha256: 'b'.repeat(64), vendor: 'LI-COR', model: 'Odyssey CLx', instrumentName: null, softwareVersion: '1.0', firmwareVersion: null, acquiredAt: '2026-11-03T10:00:00+01:00', scanAreaName: 'Area 1' },
    quantificationRegions: 2,
    stats: stats(100, 40000, 0),
    ...over
  }
}

function cell(id: string, imageId: string, row: number, col: number, over: Partial<PassportCellFacts> = {}): PassportCellFacts {
  return {
    cellId: id,
    rowIndex: row,
    columnStart: col,
    annotation: { id: `ann-${id}`, name: `crop ${id}`, entryName: `E${id}`, proteinName: `Prot${id}` },
    imageId,
    frame: { leftEdgeCenter: { x: 10, y: 50 }, rightEdgeCenter: { x: 110, y: 50 } },
    frameHeightPx: 20,
    orientation: 0,
    display: { min: 100, max: 40000, gamma: 1, inverted: false },
    fromLockSnapshot: false,
    ...over
  }
}

function layoutFor(cells: PassportCellFacts[], scale = 3): ExportLayoutRecord {
  return {
    scale,
    bleedLeft: 2,
    bleedTop: 1,
    widthPx: 600,
    heightPx: 300,
    crops: cells.map((c) => ({ cellId: c.cellId, rowIndex: c.rowIndex, columnStart: c.columnStart, rect: { x: 10 + c.columnStart * 50, y: 5 + c.rowIndex * 30, width: 50, height: 20 }, cellWidth: 50, rendered: true })),
    mwLabels: [{ annotationId: 'ann-c1', valuesKda: [250, 130] }]
  }
}

function passport(cells: PassportCellFacts[], images: PassportImageFacts[], layout: ExportLayoutRecord | null = layoutFor(cells)): PassportJson {
  const imap = new Map(images.map((i) => [i.id, i]))
  const order = orderPanels(cells, layout)
  const ids: string[] = []
  for (const c of order) if (!ids.includes(c.imageId)) ids.push(c.imageId)
  return buildPassport({
    passportId: '11111111-2222-3333-4444-555555555555',
    appVersion: '0.2.2',
    exportedAt: '2026-12-06T00:00:00.000+00:00',
    figure: { id: 'fig-1', name: 'Fig 1', lockedAt: null, sourceChangedSinceLock: false },
    format: 'png',
    background: 'transparent',
    failedCropCells: 0,
    exportedFileName: 'Fig 1.png',
    layout,
    cells,
    images: imap,
    cropFacts: new Map(),
    sources: ids.map((id, i) => ({ index: i + 1, imageId: id, originalFileName: imap.get(id)!.originalFileName, status: 'matches', statusNote: null, contentHash: imap.get(id)!.contentHash, contentHashKind: 'file', channelIndex: null, file: null, companions: [], cropsPicture: null }))
  })
}

async function main(): Promise<void> {
  console.log('1. builder: field set, order, version / id, privacy')
  {
    const cells = [cell('c3', 'img2', 1, 0), cell('c2', 'img1', 0, 2), cell('c1', 'img1', 0, 0)]
    const json = passport(cells, [image('img1'), image('img2')])
    check(json.passportVersion === 1 && json.passportId === '11111111-2222-3333-4444-555555555555', 'passportVersion 1 and the given passportId')
    check(json.panels.map((p) => `${p.panel}=${p.cellId}`).join(',') === 'P1=c1,P2=c2,P3=c3', 'P1..Pn in reading order (row, then column)')
    check(json.sources.map((s) => `${s.index}:${s.imageId}:${s.panels.join('+')}`).join(',') === '1:img1:P1+P2,2:img2:P3', 'sources in first-use order with their panels')
    const p1 = json.panels[0]
    const keys = Object.keys(p1).sort().join(',')
    check(keys === 'acquisition,cellId,channel,crop,cropPixels,display,grid,image,imageSet,label,mwValuesShownKda,orientation,panel,quantificationRegions,rectInExport,rendered,renderedAs,saturation,sourceIndex,tintOnCanvasOnly', `panel field set (${keys})`)
    check(Object.keys(json).sort().join(',') === 'app,copy,export,exportedAt,exportedFile,figure,legend,panels,passportId,passportVersion,sources', 'figure-level field set')
    check(JSON.stringify(p1.rectInExport) === JSON.stringify({ x: 36, y: 18, width: 150, height: 60 }), `rect in the exported file = (figure units + bleed) x scale (${JSON.stringify(p1.rectInExport)})`)
    check(p1.crop.nativePxPerFigureUnit === 2 && p1.crop.derived?.thickness === 40 && p1.crop.derived?.angleDeg === 0, 'scale native px / figure unit = length / cell width; thickness = frame height x scale')
    check(p1.image.pixelSizeUm !== null && Math.abs(p1.image.pixelSizeUm.x - 84.667) < 0.01, `pixel size in um (${p1.image.pixelSizeUm?.x})`)
    check(p1.mwValuesShownKda.join() === '250,130' && json.panels[1].mwValuesShownKda.length === 0, 'MW values shown next to a crop')
    check(p1.tintOnCanvasOnly === '#00ff00' && p1.renderedAs === 'greyscale', 'canvas tint recorded, rendered greyscale')
    check(p1.saturation.wholeImage?.count === 0 && p1.display.disclosureLines.length >= 1, 'saturation + disclosure lines present')
    const text = JSON.stringify(json)
    check(!/scan_?user|scan_?comment|raw_?metadata/i.test(text), 'no scan_user / scan_comment / raw_metadata_text field')
    check(!/[A-Za-z]:\\\\|\/Users\/|\/home\//.test(text), 'no absolute path')
    const emb = embeddedCopy({ ...json, exportedFile: { name: 'Fig 1.png', sizeBytes: 5, sha256: 'c'.repeat(64) } })
    check(emb.copy === 'embedded' && emb.exportedFile?.sha256 === null && emb.exportedFile?.sizeBytes === null && emb.exportedFile?.name === 'Fig 1.png', 'embedded copy drops the exported file hash / size only')
    const unlaid = passport(cells, [image('img1'), image('img2')], null)
    check(unlaid.panels.length === 3 && unlaid.panels[0].rectInExport === null && unlaid.panels[0].crop.nativePxPerFigureUnit === null, 'without a layout: every visible crop cell is a panel, no rect / scale')
    const partial = passport(cells, [image('img1'), image('img2')], { ...layoutFor(cells), crops: layoutFor(cells).crops.filter((c) => c.cellId !== 'c2') })
    check(partial.panels.map((p) => p.cellId).join() === 'c1,c3', 'with a layout: only the crop cells actually laid out are panels')
  }

  console.log('2. legend + methods text')
  {
    const full = passport([cell('c1', 'img1', 0, 0)], [image('img1')])
    check(full.legend.legendText.split('\n')[0] === 'P1: cropped from a 16-bit scan (LI-COR Odyssey CLx, 3 Nov 2026); displayed linearly over the full data range; no saturated pixels.', `linear full range (${full.legend.legendText.split('\n')[0]})`)
    check(/Uncropped source images are provided\.$/.test(full.legend.legendText), 'the uncropped-sources line')
    check(full.legend.methodsText === 'Figures were assembled in BlotStudio 0.2.2. Display settings (black / white points, gamma, inversion) were applied to whole images. Crops were scaled to fit the figure with smooth (bilinear) interpolation; the scale of each panel is listed in the Figure Passport. Source files are identified by SHA-256 in the Figure Passport.', 'methods: no rotation clause when nothing is rotated')
    const gam = passport([cell('c1', 'img1', 0, 0, { display: { min: 100, max: 40000, gamma: 1.4, inverted: true } })], [image('img1')])
    check(gam.legend.legendText.includes('display gamma 1.40 (output = input^(1/1.40)), applied to the whole image') && gam.legend.legendText.includes('displayed inverted'), 'gamma with its formula; inverted')
    const sat = passport([cell('c1', 'img1', 0, 0)], [image('img1', { stats: stats(100, 65535, 214, 5_000_000) })])
    check(sat.legend.legendText.includes('214 pixels (0.004%) at the detector maximum (65,535)'), `saturated count (${sat.legend.legendText.split('\n')[0]})`)
    const noSat = passport([cell('c1', 'img1', 0, 0)], [image('img1', { saturationValue: null, stats: stats(100, 40000, null) })])
    check(!/saturat/.test(noSat.legend.legendText), 'saturation clause omitted when the detector maximum is unknown')
    const rot = passport(
      [cell('c1', 'img1', 0, 0, { orientation: 5, frame: { leftEdgeCenter: { x: 10, y: 50 }, rightEdgeCenter: { x: 110, y: 60 } } })],
      [image('img1')]
    )
    check(rot.legend.legendText.includes('image mirrored left-right, then rotated 90° clockwise') && /crop rotated 5\.7° clockwise/.test(rot.legend.legendText), `rotated / mirrored (${rot.legend.legendText.split('\n')[0]})`)
    check(rot.legend.methodsText.includes('and rotated where shown'), 'methods: rotation clause only when something is rotated')
    // mixed panels: P1-P3 share the source; P2 alone has gamma; P4 is an 8-bit colour image without an acquisition
    const mixed = passport(
      [
        cell('c1', 'img1', 0, 0),
        cell('c2', 'img1', 0, 1, { display: { min: 100, max: 40000, gamma: 1.4, inverted: false } }),
        cell('c3', 'img1', 0, 2),
        cell('c4', 'img2', 1, 0, { display: { min: 0, max: 255, gamma: 1, inverted: false } })
      ],
      [image('img1'), image('img2', { pixelFormat: 'uchar', format: 'uchar', greyscale: false, acquisition: null, nominalMax: 255, saturationValue: null, stats: stats(0, 255, null) })]
    )
    const lines = mixed.legend.legendText.split('\n')
    check(lines[0] === 'P1-P3: cropped from 16-bit scans (LI-COR Odyssey CLx, 3 Nov 2026); no saturated pixels.', `grouped shared statements (${lines[0]})`)
    check(lines[1] === 'P1, P3, P4: displayed linearly over the full data range.', `a statement shared across images groups P1, P3 and P4 (${lines[1]})`)
    check(lines[2] === 'P2: display gamma 1.40 (output = input^(1/1.40)), applied to the whole image.', `the gamma panel alone (${lines[2]})`)
    // Prompt 238 (IR-3): an 8-bit source that is not an instrument raw format cannot show saturation, so the panel says so (the old line had no saturation clause)
    check(lines[3] === 'P4: cropped from an 8-bit image; saturation cannot be assessed: the source is an 8-bit export; shown in colour (RGB source).', `the colour panel (${lines[3]})`)
    const none = passport([], [])
    check(none.legend.legendText === 'This figure contains no image crops.' && none.legend.methodsText === 'Figures were assembled in BlotStudio 0.2.2.', 'no panels: no claims about images')
    check(panelListText([1, 2, 3, 5, 7, 8]) === 'P1-P3, P5, P7, P8' && storedDateText('2026-11-03T23:59:00-08:00') === '3 Nov 2026' && storedDateText(null) === null, 'panel lists; the stored date is used as written (no zone shift)')
    check(orientationWords(0) === 'as stored (not rotated or mirrored)' && orientationWords(2) === 'rotated 180°' && orientationWords(4) === 'mirrored left-right', 'orientation words')
    check(pixelSizeUm({ x: 2, y: 2, units: 'unit_per_px', unitName: 'µm' })?.x === 2 && pixelSizeUm({ x: 1, y: 1, units: 'px_per_unit', unitName: 'furlong' }) === null, 'pixel size units (unknown unit = not stated)')
    check(legendFileText(full).startsWith('Figure legend\n\nP1: ') && legendFileText(full).includes('\n\nMethods\n\nFigures were assembled'), 'legend.txt layout')
    check(JSON.stringify(buildLegend(full, new Map([['img1', image('img1')]]))) === JSON.stringify(full.legend), 'the legend is a pure function of the JSON + facts')
  }

  console.log('2b. RI-1 replacement records (Prompt 162)')
  {
    const rec = (at: string, positions: 'kept' | 'scaled', oldName: string, newName: string): PassportReplacement => ({
      replacedAt: at, oldFileName: oldName, oldSha256: 'a'.repeat(64), oldSizeBytes: 100, oldWidth: 400, oldHeight: 300,
      newFileName: newName, newSha256: 'b'.repeat(64), newSizeBytes: 90, newWidth: 400, newHeight: 300, positions, clampedCount: 0
    })
    const one = [rec('2026-12-05T12:00:00.000Z', 'kept', 'blot_07.tif', 'blot_07_rescan.tif')]
    const json = passport([cell('c1', 'img1', 0, 0), cell('c2', 'img2', 0, 1), cell('c3', 'img1', 0, 2)], [image('img1', { replacements: one }), image('img2')])
    const d1 = replacementDateText('2026-12-05T12:00:00.000Z')
    check(JSON.stringify(json.panels[0].replacements) === JSON.stringify(one) && JSON.stringify(json.panels[2].replacements) === JSON.stringify(one), 'replacements = the image records, on every panel of the image (full hashes)')
    check(!('replacements' in json.panels[1]), 'a panel whose image was never replaced has NO replacements field')
    check(json.passportVersion === 1, 'passportVersion stays 1')
    check(json.legend.legendText.includes(`P1, P3: source file replaced on ${d1}; crop positions kept.`), `legend clause, grouped (${json.legend.legendText.split('\n').find((l) => l.includes('replaced'))})`)
    const two = [...one, rec('2026-12-06T12:00:00.000Z', 'scaled', 'blot_07_rescan.tif', 'blot_07_final.tif')]
    const json2 = passport([cell('c1', 'img1', 0, 0)], [image('img1', { replacements: two })])
    const d2 = replacementDateText('2026-12-06T12:00:00.000Z')
    check(json2.legend.legendText.includes(`source file replaced on ${d1}; crop positions kept; source file replaced on ${d2}; crop positions scaled`), 'two records: two statements, oldest first; scaled says scaled')
    const plain = passport([cell('c1', 'img1', 0, 0)], [image('img1')])
    check(!/replaced/.test(plain.legend.legendText) && !('replacements' in plain.panels[0]), 'nothing at all when there are no records')
  }

  console.log('2c. readable report HTML (Prompt 163, FP-9)')
  {
    const evil = `A<b>&"'x`
    const json = passport(
      [cell('c1', 'img1', 0, 0, { annotation: { id: 'ann-1', name: `crop ${evil}`, entryName: 'E', proteinName: `p ${evil}` } }), cell('c2', 'img2', 0, 1, { display: { min: 100, max: 40000, gamma: 1.4, inverted: true } }), cell('c3', 'img1', 1, 0)],
      [image('img1', { originalFileName: `file ${evil}.tif`, replacements: [{ replacedAt: '2026-12-05T12:00:00.000Z', oldFileName: 'old.tif', oldSha256: 'a'.repeat(64), oldSizeBytes: 1, oldWidth: 1, oldHeight: 1, newFileName: 'new.tif', newSha256: 'b'.repeat(64), newSizeBytes: 1, newWidth: 1, newHeight: 1, positions: 'kept', clampedCount: 0 }] }), image('img2')]
    )
    json.figure.name = `Fig ${evil}`
    json.sources[0].cropsPicture = 'source/01_file A_crops.png'
    const html = buildPassportHtml(json)
    check(html.startsWith('<!DOCTYPE html>') && /<style>[\s\S]*@page \{ size: A4 portrait; margin: 12mm; \}/.test(html), 'one HTML document with inline CSS and an A4 portrait @page')
    check(json.panels.every((p) => html.includes(`<h3>${p.panel} `)), 'one block per panel (P1..Pn)')
    check((html.match(/class="marker"/g) ?? []).length === 3 && html.includes('<span class="marker-label">P3</span>'), 'P1..Pn markers on the figure when rectInExport exists')
    check(!html.includes(evil) && html.includes(escapeHtml(evil)) && html.includes('A&lt;b&gt;&amp;&quot;&#39;x'), 'every user text escaped (<, &, quotes) - figure, file, protein and crop names')
    check(!/<script/i.test(html) && !/\son[a-z]+=/i.test(html), 'no <script> and no inline event handler')
    check(!/https?:/i.test(html) && !/url\(/i.test(html), 'no http: / https: and no CSS url()')
    const srcs = [...html.matchAll(/src="([^"]*)"/g)].map((m) => m[1])
    check(srcs.length > 0 && srcs.every((u) => !u.includes(':') && !u.startsWith('/') && (u.startsWith('../') || u.startsWith('source/'))), `images by relative path only (${[...new Set(srcs)].join(' | ')})`)
    check(srcs.includes('../Fig%201.png') && srcs.includes('source/01_file%20A_crops.png'), 'the exported figure as ../<name> and the map as source/..., percent-encoded')
    check(html.includes('display gamma 1.40') && html.includes('displayed inverted') && html.includes('gamma 1.40, inverted'), 'the gamma / inverted panel says so (legend + panel display line)')
    check(html.includes('old.tif → new.tif; positions kept'), 'the replaced panel lists its replacement')
    check(html.includes('<h2>Legend</h2>') && html.includes('<h2>Methods</h2>') && html.includes('<h2>Sources</h2>') && html.includes('<h2>Crop maps</h2>'), 'legend, methods, sources and maps sections')
    check(html.indexOf('<h2>Figure</h2>') < html.indexOf('<h2>Legend</h2>') && html.indexOf('<h2>Legend</h2>') < html.indexOf('<h2>Panels</h2>') && html.indexOf('<h2>Panels</h2>') < html.indexOf('<h2>Sources</h2>'), 'order: header, figure, legend + methods, panels, sources, maps')
    check(/\.panel \{ break-inside: avoid; page-break-inside: avoid;/.test(html) && /\.hash \{[^}]*word-break: break-all/.test(html), 'a panel block never splits across pages; long hashes wrap')
    check(!/prefers-color-scheme|var\(--bs-/.test(html) && html.includes('<meta name="color-scheme" content="light">'), 'light colours only, never themed')
    const only = passport([cell('c1', 'img1', 0, 0)], [image('img1')], null)
    only.exportedFile = null
    only.sources[0].cropsPicture = 'source/01_img1_crops.png'
    const htmlOnly = buildPassportHtml(only)
    check(htmlOnly.includes('Passport-only export: no figure file') && !htmlOnly.includes('class="marker"') && !htmlOnly.includes('../') && htmlOnly.includes('class="map-thumb" src="source/01_img1_crops.png"'), 'passport-only: one line instead of the figure; the panel shows its map')
    only.warnings = ['PDF not written: timed out after 30 s']
    check(buildPassportHtml(only).includes('<h2>Warnings</h2>') && !buildPassportHtml(passport([cell('c1', 'img1', 0, 0)], [image('img1')])).includes('<h2>Warnings</h2>'), 'warnings section only when there are warnings')
    check(relativeUrl('../a b#c?.png') === '../a%20b%23c%3F.png', 'relative URLs percent-encode each segment')
  }

  console.log('3. PNG iTXt round trip')
  {
    const raw = Buffer.alloc(40 * 30 * 4)
    for (let i = 0; i < raw.length; i++) raw[i] = (i * 37) % 256
    const png = new Uint8Array(await sharp(raw, { raw: { width: 40, height: 30, channels: 4 } }).png().toBuffer())
    const json = JSON.stringify({ hello: 'wörld µm ✓', n: 1 })
    const out = embedPassportInPng(png, json)
    const chunks = listPngChunks(out)
    check(chunks.every((c) => c.crcOk), `every chunk CRC valid (${chunks.map((c) => c.type).join(' ')})`)
    check(chunks[chunks.length - 1].type === 'IEND' && chunks[chunks.length - 2].type === 'iTXt', 'the iTXt sits just before IEND')
    check(readPassportFromPng(out) === json, 'the chunk reads back (UTF-8)')
    const a = await sharp(Buffer.from(png)).raw().toBuffer()
    const b = await sharp(Buffer.from(out)).raw().toBuffer()
    check(a.equals(b), 'decoded pixels byte-identical')
    const again = embedPassportInPng(out, '{"second":true}')
    check(listPngChunks(again).filter((c) => c.type === 'iTXt').length === 1 && readPassportFromPng(again) === '{"second":true}', 'embedding again replaces, never two passports')
    check(readPassportFromPng(png) === null, 'a plain PNG has no passport')
    const kw = Buffer.from(out).indexOf(PASSPORT_PNG_KEYWORD)
    check(kw > 0, 'keyword BlotStudio-Passport present')
  }

  console.log('4. SVG metadata round trip')
  {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 10 10" data-x="a>b"><rect width="5" height="5"/></svg>'
    const json = JSON.stringify({ tricky: 'a]]>b', text: '<tag>&' })
    const out = embedPassportInSvg(svg, json)
    check(out.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 10 10" data-x="a>b"><metadata id="blotstudio-passport"><![CDATA['), 'metadata is the first child of the root (quote-aware)')
    check(readPassportFromSvg(out) === json, 'JSON reads back (a `]]>` inside survives)')
    check(stripPassportFromSvg(out) === svg, 'nothing else in the SVG changed')
    check(readPassportFromSvg(svg) === null, 'a plain SVG has no passport')
  }

  if (failures > 0) {
    console.log(`verify-passport-model: ${failures} check(s) FAILED`)
    process.exit(1)
  }
  console.log('verify-passport-model: all checks passed')
}

void main().catch((error) => {
  console.error(error)
  process.exit(1)
})
