// Prompt 163 (spec 10B, FP-9) - the readable Figure Passport: ONE self-contained HTML page built from the passport JSON alone. Pure.
// Rules: inline CSS only, NO script, NO network URL, light colours only (never themed: the report is a document, like the figure), system sans-serif, every
// text from the library HTML-escaped. Images are referenced by RELATIVE path from the passport folder: the exported figure as `../<exported file name>` (the
// folder sits beside it; a ` (2)` folder too), the marked-up maps as `source/NN_<stem>_crops.png`. The same page is printed to `passport.pdf` (A4 portrait).
import { antibodyReportLine } from '../antibodyTypes'
import { formatMwValue } from '../mwUnits'
import { lossySourceText, saturationCannotText } from '../sourceKind'
import { sourceKindInputOf } from './legendText'
import { PASSPORT_TIFF_PREVIEW_NAME, type PassportJson, type PassportPanel, type PassportSource } from './passportTypes'

export const PASSPORT_HTML_NAME = 'passport.html'
export const PASSPORT_PDF_NAME = 'passport.pdf'

// Prompt 238 (IR-9, DEFAULT): the scope of a passport, in the report (html / pdf) and in the review package's README.
export const PASSPORT_SCOPE_TEXT = 'Scope: this passport supports submission and peer review. Journals re-encode figures, so after publication the deposited source data is the record.'

const FIGURE_MAX_CSS_PX = 680 // about the A4 text width at 96 px / inch with 12 mm margins
const THUMB_MAX_CSS_PX = 260

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

// `250, 130 kDa`; values in bp / nt each with their own unit (`1.5 kb, 500 bp`)
function mwValuesText(panel: PassportPanel): string {
  const units = panel.mwValuesShownUnits
  return units ? panel.mwValuesShownKda.map((v, i) => formatMwValue(v, units[i] ?? 'kDa')).join(', ') : `${panel.mwValuesShownKda.join(', ')} kDa`
}

// a relative URL from path segments: each segment percent-encoded (spaces, `#`, `?` ...), so a file name can never become a scheme or a query
export function relativeUrl(relativePath: string): string {
  return relativePath
    .split('/')
    .map((segment) => (segment === '..' ? '..' : encodeURIComponent(segment)))
    .join('/')
}

const num = (v: number, digits = 2): string => (Number.isInteger(v) ? String(v) : v.toFixed(digits))
const bytesText = (n: number | null): string => (n === null ? 'unknown size' : n >= 1024 * 1024 ? `${(n / (1024 * 1024)).toFixed(1)} MB` : n >= 1024 ? `${(n / 1024).toFixed(1)} kB` : `${n} B`)
const hash = (h: string | null): string => (h ? `<span class="hash">${escapeHtml(h)}</span>` : '<span class="muted">not recorded</span>')

function row(label: string, valueHtml: string | null): string {
  return valueHtml === null || valueHtml === '' ? '' : `<tr><th>${escapeHtml(label)}</th><td>${valueHtml}</td></tr>`
}
const text = (value: string | null | undefined): string | null => (value === null || value === undefined || value.trim() === '' ? null : escapeHtml(value))

const STATUS_WORDS: Record<PassportSource['status'], string> = { matches: 'matches the library', differs: 'DIFFERS from the library', missing: 'MISSING from the library', 'not-checkable': 'not checkable' }
const KIND_WORDS: Record<PassportSource['contentHashKind'], string> = { file: 'SHA-256 of the file', 'container-channel': 'one channel of a container file', 'svg-source': 'drawn from an SVG; the SVG was not kept' }

function exportedFigureUrl(json: PassportJson): string | null {
  if (json.figurePicture) return relativeUrl(json.figurePicture) // IR-8 (Prompt 239): the library copy holds its own picture of the figure (Copy has no exported file)
  if (!json.exportedFile) return null
  // FA-1 (Prompt 175): a browser cannot show a TIFF; the passport folder holds a PNG of the same pixels
  return json.export.format === 'tiff' ? relativeUrl(PASSPORT_TIFF_PREVIEW_NAME) : relativeUrl(`../${json.exportedFile.name}`)
}

// ---------------------------------------------------------------- (b) the figure with P1..Pn markers
function figureSection(json: PassportJson): string {
  const url = exportedFigureUrl(json)
  const w = json.export.widthPx
  const h = json.export.heightPx
  if (!url || !w || !h) return '<section><h2>Figure</h2><p class="muted">Passport-only export: no figure file was written with this passport, so the figure is not shown.</p></section>'
  const shownWidth = Math.min(FIGURE_MAX_CSS_PX, w)
  const markers = json.panels
    .filter((p) => p.rectInExport)
    .map((p) => {
      const r = p.rectInExport!
      const style = `left:${((r.x / w) * 100).toFixed(4)}%;top:${((r.y / h) * 100).toFixed(4)}%;width:${((r.width / w) * 100).toFixed(4)}%;height:${((r.height / h) * 100).toFixed(4)}%`
      return `<div class="marker" style="${style}"><span class="marker-label">${escapeHtml(p.panel)}</span></div>`
    })
    .join('')
  return `<section><h2>Figure</h2><div class="figure" style="width:${shownWidth}px"><img src="${escapeHtml(url)}" alt="${escapeHtml(json.exportedFile?.name ?? '')}" style="width:100%;display:block">${markers}</div></section>`
}

// ---------------------------------------------------------------- (d) one block per panel
function cropThumb(json: PassportJson, panel: PassportPanel, source: PassportSource | undefined): string {
  const url = exportedFigureUrl(json)
  const r = panel.rectInExport
  const w = json.export.widthPx
  const h = json.export.heightPx
  if (url && r && w && h && r.width > 0 && r.height > 0) {
    const s = Math.min(1, THUMB_MAX_CSS_PX / r.width)
    const box = `width:${num(r.width * s)}px;height:${num(r.height * s)}px`
    const img = `left:${num(-r.x * s)}px;top:${num(-r.y * s)}px;width:${num(w * s)}px;height:${num(h * s)}px`
    return `<div class="thumb" style="${box}"><img src="${escapeHtml(url)}" alt="${escapeHtml(panel.panel)}" style="${img}"></div>`
  }
  if (source?.cropsPicture) return `<img class="map-thumb" src="${escapeHtml(relativeUrl(source.cropsPicture))}" alt="${escapeHtml(source.originalFileName)} with its crops outlined">`
  return '<p class="muted">No crop picture available.</p>'
}

function panelBlock(json: PassportJson, panel: PassportPanel): string {
  const source = json.sources.find((s) => s.imageId === panel.image.id)
  const acq = panel.acquisition
  const instrument = acq ? [acq.vendor, acq.model, acq.instrumentName].filter((s): s is string => !!s && s.trim() !== '').join(' ') : ''
  const software = acq ? [acq.softwareVersion && `software ${acq.softwareVersion}`, acq.firmwareVersion && `firmware ${acq.firmwareVersion}`].filter(Boolean).join(', ') : ''
  const ch = panel.channel
  const channel = ch ? [ch.label, ch.rawLabel && ch.rawLabel !== ch.label ? `(${ch.rawLabel})` : null, ch.excitationNm ? `excitation ${ch.excitationNm} nm` : null, ch.emissionNm ? `emission ${ch.emissionNm} nm` : null].filter(Boolean).join(' ') : ''
  const c = panel.crop
  const d = c.derived
  const box = panel.cropPixels?.box
  const cropWords = [
    d ? `centre (${num(d.centre.x, 1)}, ${num(d.centre.y, 1)}), ${num(d.length, 1)} px long${d.thickness !== null ? ` x ${num(d.thickness, 1)} px` : ''}, angle ${num(d.angleDeg, 2)}°` : null,
    `frame ${escapeHtml(JSON.stringify(c.frame))}, frame height ${num(c.frameHeightPx, 1)} px (oriented source pixels${c.fromLockSnapshot ? ', from the lock snapshot' : ''})`
  ].filter(Boolean).join('<br>')
  const outputScale = c.cropOutputPxPerFigureUnit ?? null
  const scale = c.nativePxPerFigureUnit !== null ? `${num(c.nativePxPerFigureUnit, 3)} source px per figure unit${outputScale ? `; crop drawn at ${num(outputScale, 2)} output px per figure unit` : ''}` : null
  const disp = panel.display
  const display = `min ${num(disp.min, 4)}, max ${num(disp.max, 4)}, gamma ${num(disp.gamma, 2)}${disp.inverted ? ', inverted' : ''}${disp.fromLockSnapshot ? ' (from the lock snapshot)' : ''}`
  const disclosure = disp.disclosureLines.length > 0 ? `<ul>${disp.disclosureLines.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>` : null
  const sat = panel.saturation
  // Prompt 238 (IR-3): a non-raw 8-bit or lossy source cannot show saturation (one sentence, whatever the file states); IR-13: the lossy / palette / drawing line
  const cannotAssess = saturationCannotText(sourceKindInputOf(panel))
  const lossy = lossySourceText(panel.image)
  const saturation = cannotAssess
    ? escapeHtml(cannotAssess)
    : sat.value === null
      ? 'detector maximum not stated by the file'
      : `detector maximum ${num(sat.value)}; whole image: ${sat.wholeImage ? `${sat.wholeImage.count} pixels (${(sat.wholeImage.fraction * 100).toFixed(3)}%)` : 'not counted'}${sat.withinCropBox !== null ? `; within the crop box: ${sat.withinCropBox}` : ''}`
  const replacements = (panel.replacements ?? []).length > 0
    ? `<ul>${panel.replacements!.map((r) => `<li>${escapeHtml(r.replacedAt)}: ${escapeHtml(r.oldFileName ?? '?')} → ${escapeHtml(r.newFileName ?? '?')}; positions ${escapeHtml(r.positions)}${r.clampedCount > 0 ? `, ${r.clampedCount} clamped` : ''}<br>old ${hash(r.oldSha256)}<br>new ${hash(r.newSha256)}</li>`).join('')}</ul>`
    : null
  const pixelSize = panel.image.pixelSizeUm ? `${num(panel.image.pixelSizeUm.x, 3)} x ${num(panel.image.pixelSizeUm.y, 3)} µm` : null
  const names = [panel.label.protein && `protein ${panel.label.protein}`, panel.label.entryName && `entry ${panel.label.entryName}`, panel.label.cropName && `crop ${panel.label.cropName}`].filter((s): s is string => !!s)
  const rows = [
    row('Source file', `${escapeHtml(panel.image.originalFileName)} (${bytesText(panel.image.fileSizeBytes)})`),
    row('SHA-256 (library key)', hash(panel.image.contentHash)),
    row('Decoder', panel.decoder ? escapeHtml(`${panel.decoder.id}, version ${panel.decoder.version}`) : null), // IR-4 (Prompt 239)
    row('Key / status', source ? `${escapeHtml(KIND_WORDS[source.contentHashKind])}; copy ${escapeHtml(STATUS_WORDS[source.status])}${source.statusNote ? ` (${escapeHtml(source.statusNote)})` : ''}` : null),
    row('Format', text([panel.image.bitDepth, panel.image.mimeType].filter(Boolean).join(', '))),
    row('Pixel size', `${panel.image.orientedWidth} x ${panel.image.orientedHeight} px${pixelSize ? `; ${pixelSize} per pixel` : ''}`),
    row('Instrument', text(instrument)),
    row('Software', text(software)),
    row('Acquired', text(acq?.acquiredAt ?? null)),
    row('Scan area', text(acq?.scanAreaName ?? null)),
    row('Channel', text(channel)),
    row('Image set', panel.imageSet ? `${escapeHtml(panel.imageSet.name)}${panel.imageSet.channelSlot ? `, slot ${escapeHtml(panel.imageSet.channelSlot)}` : ''}` : null),
    row('Orientation', text(panel.orientation.words)),
    row('Crop', cropWords),
    row('Scale', scale),
    row('Crop pixels SHA-256', panel.cropPixels ? `${hash(panel.cropPixels.sha256)}<br><span class="muted">${escapeHtml(panel.cropPixels.layout)}; box ${box ? `${box.left}, ${box.top}, ${box.width} x ${box.height}` : '?'}${panel.cropPixels.boxIsBoundingBoxOfRotatedFrame ? '; bounding box of a rotated frame' : ''}${panel.cropPixels.clampedToImage ? '; clamped to the image' : ''}</span>` : null),
    row('Display', display),
    row('Disclosure', disclosure),
    row('Saturation', saturation),
    row('Source note', lossy ? escapeHtml(`${panel.panel}: ${lossy}`) : null),
    row('Rendered as', escapeHtml(panel.renderedAs)),
    row('Canvas-only tint', panel.tintOnCanvasOnly ? `${escapeHtml(panel.tintOnCanvasOnly)} (never reaches the figure)` : null),
    row('Replacements', replacements),
    row('Quantification regions', String(panel.quantificationRegions)),
    row('Names', names.length > 0 ? escapeHtml(names.join('; ')) : null),
    row('Antibody', panel.antibody ? escapeHtml(antibodyReportLine(panel.antibody)) : null),
    row('MW values shown', panel.mwValuesShownKda.length > 0 ? escapeHtml(mwValuesText(panel)) : null),
    row('Rendered', panel.rendered ? null : 'could not be rendered and is blank in the figure')
  ].join('')
  return `<section class="panel"><h3>${escapeHtml(panel.panel)} <span class="muted">row ${panel.grid.row}, column ${panel.grid.column}</span></h3>${cropThumb(json, panel, source)}<table class="facts">${rows}</table></section>`
}

// ---------------------------------------------------------------- (e) sources, (f) maps, (g) warnings
function sourcesSection(json: PassportJson): string {
  if (json.sources.length === 0) return ''
  const rows = json.sources
    .map((s) => `<tr><td>${String(s.index).padStart(2, '0')}</td><td>${escapeHtml(s.originalFileName)}${s.file ? `<br><span class="muted">${escapeHtml(s.file.fileName)}, ${bytesText(s.file.sizeBytes)}</span>` : ''}</td><td>${escapeHtml(KIND_WORDS[s.contentHashKind])}${s.channelIndex !== null ? ` (channel ${s.channelIndex})` : ''}</td><td>${escapeHtml(STATUS_WORDS[s.status])}</td><td>${hash(s.file?.sha256 ?? null)}</td><td>${hash(s.contentHash)}</td></tr>`)
    .join('')
  return `<section><h2>Sources</h2><table class="sources"><thead><tr><th>NN</th><th>Original</th><th>Kind</th><th>Status</th><th>File SHA-256</th><th>Library key</th></tr></thead><tbody>${rows}</tbody></table></section>`
}

function mapsSection(json: PassportJson): string {
  const maps = json.sources.filter((s) => s.cropsPicture)
  if (maps.length === 0) return ''
  return `<section><h2>Crop maps</h2>${maps.map((s) => `<figure class="map"><img src="${escapeHtml(relativeUrl(s.cropsPicture!))}" alt="${escapeHtml(s.originalFileName)} with its crops outlined"><figcaption>${String(s.index).padStart(2, '0')} ${escapeHtml(s.originalFileName)}: ${escapeHtml(s.panels.join(', '))}</figcaption></figure>`).join('')}</section>`
}

export function passportReportWarnings(json: PassportJson): string[] {
  const out: string[] = []
  for (const s of json.sources) if (s.status !== 'matches') out.push(`${s.originalFileName}: ${STATUS_WORDS[s.status]}${s.statusNote ? ` (${s.statusNote})` : ''}`)
  if (json.export.failedCropCells > 0) out.push(`${json.export.failedCropCells} crop cell(s) could not be rendered and are blank in the figure`)
  if (json.figure.sourceChangedSinceLock) out.push('A source image changed after the figure was locked')
  out.push(...(json.warnings ?? []))
  return out
}

const CSS = `
@page { size: A4 portrait; margin: 12mm; }
html { background: #ffffff; color: #1a1a1a; }
body { font-family: system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; font-size: 11px; line-height: 1.4; margin: 0 auto; max-width: ${FIGURE_MAX_CSS_PX + 20}px; padding: 8px; }
h1 { font-size: 18px; margin: 0 0 6px; } h2 { font-size: 14px; margin: 16px 0 6px; border-bottom: 1px solid #cccccc; } h3 { font-size: 13px; margin: 0 0 6px; }
.muted { color: #666666; font-weight: normal; }
.hash { font-family: ui-monospace, Consolas, monospace; font-size: 10px; word-break: break-all; overflow-wrap: anywhere; }
table { border-collapse: collapse; width: 100%; } th, td { text-align: left; vertical-align: top; padding: 2px 6px 2px 0; }
.facts th { width: 150px; color: #444444; font-weight: 600; } .facts ul, .warnings ul { margin: 0; padding-left: 16px; }
.sources th, .sources td { border-bottom: 1px solid #e2e2e2; padding: 3px 6px 3px 0; }
.figure { position: relative; border: 1px solid #dddddd; background: #ffffff; margin-top: 20px; }
.marker { position: absolute; box-sizing: border-box; border: 2px solid #d62000; }
.marker-label { position: absolute; left: -2px; top: -16px; background: #d62000; color: #ffffff; font-size: 10px; font-weight: 700; padding: 0 3px; line-height: 14px; }
.panel { break-inside: avoid; page-break-inside: avoid; border: 1px solid #dddddd; padding: 8px; margin: 8px 0; }
.thumb { position: relative; overflow: hidden; border: 1px solid #bbbbbb; margin-bottom: 6px; background: #ffffff; } .thumb img { position: absolute; max-width: none; }
.map-thumb { max-width: ${THUMB_MAX_CSS_PX}px; display: block; margin-bottom: 6px; }
.map { break-inside: avoid; page-break-inside: avoid; margin: 8px 0; } .map img { max-width: 100%; display: block; border: 1px solid #dddddd; }
.text p { white-space: pre-wrap; margin: 0 0 6px; user-select: text; }
.scope { font-size: 12px; color: #444444; margin: 8px 0 0; }
.warnings { border: 1px solid #d62000; padding: 6px 8px; }
`

export function buildPassportHtml(json: PassportJson): string {
  const f = json.exportedFile
  const header = [
    row('Exported at', escapeHtml(json.exportedAt)),
    row('App', escapeHtml(`${json.app.name} ${json.app.version}`)),
    row('Passport id', `<span class="hash">${escapeHtml(json.passportId)}</span>`),
    row(
      'Exported file',
      f
        ? `${escapeHtml(f.name)} (${bytesText(f.sizeBytes)}${json.export.format ? `, ${escapeHtml(json.export.format.toUpperCase())}${json.export.scale ? ` at ${num(json.export.scale)}x` : ''}` : ''})${json.exportedTo === 'review-package' ? ' in a review package' : ''}`
        : json.exportedTo === 'clipboard' && json.export.format
          ? `none: copied to the clipboard (${escapeHtml(json.export.format.toUpperCase())})` // IR-8 (Prompt 239): Copy writes the library copy too
          : 'none (passport-only export)'
    ),
    row('Exported file SHA-256', f ? hash(f.sha256) : null),
    row('Locked', json.figure.lockedAt ? escapeHtml(json.figure.lockedAt) : 'no')
  ].join('')
  const legend = `<section class="text"><h2>Legend</h2>${json.legend.legendText.split('\n').map((l) => `<p>${escapeHtml(l)}</p>`).join('')}<h2>Methods</h2><p>${escapeHtml(json.legend.methodsText)}</p></section>`
  const panels = `<section><h2>Panels</h2>${json.panels.length === 0 ? '<p class="muted">This figure contains no image crops.</p>' : json.panels.map((p) => panelBlock(json, p)).join('')}</section>`
  const warnings = passportReportWarnings(json)
  const warningSection = warnings.length > 0 ? `<section class="warnings"><h2>Warnings</h2><ul>${warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}</ul></section>` : ''
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="color-scheme" content="light"><title>Figure Passport - ${escapeHtml(json.figure.name)}</title><style>${CSS}</style></head>
<body><header><h1>Figure Passport: ${escapeHtml(json.figure.name)}</h1><table class="facts">${header}</table><p class="scope">${escapeHtml(PASSPORT_SCOPE_TEXT)}</p></header>
${figureSection(json)}
${legend}
${panels}
${sourcesSection(json)}
${mapsSection(json)}
${warningSection}
</body></html>
`
}
