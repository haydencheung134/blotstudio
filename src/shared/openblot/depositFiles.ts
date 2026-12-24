// Prompt 297 (wave 296, spec Rev 337 OB-2 / OB-D2 / OB-D3) - the plain-words and metadata files of an Open Blot package: README.txt, LICENSE.txt,
// ro-crate-metadata.json (RO-Crate 1.1) and .zenodo.json. Pure functions (no Node, no DOM), so the in-app dialog (P300) and the tests can use them too.

import { OPENBLOT_FORMAT_VERSION, OPENBLOT_JSON, OPENBLOT_RO_CRATE, OPENBLOT_SIGNATURE, type OpenBlotDeposit, type OpenBlotLicence } from './openBlotTypes'

export const LICENCE_URL: Record<Exclude<OpenBlotLicence, 'All rights reserved'>, string> = {
  'CC BY 4.0': 'https://creativecommons.org/licenses/by/4.0/',
  'CC0 1.0': 'https://creativecommons.org/publicdomain/zero/1.0/'
}
export const ZENODO_LICENCE: Record<Exclude<OpenBlotLicence, 'All rights reserved'>, string> = { 'CC BY 4.0': 'cc-by-4.0', 'CC0 1.0': 'cc0-1.0' }
export const RO_CRATE_CONTEXT = 'https://w3id.org/ro/crate/1.1/context'
export const RO_CRATE_SPEC = 'https://w3id.org/ro/crate/1.1'

const orcidUrl = (orcid: string): string => `https://orcid.org/${orcid}`
const creatorNames = (d: OpenBlotDeposit): string => (d.creators.length > 0 ? d.creators.map((c) => c.name).join(', ') : 'the authors')

export function licenceText(d: OpenBlotDeposit, year: number): string {
  if (d.licence === 'CC BY 4.0') {
    return `Licence of the data in this package: Creative Commons Attribution 4.0 International (CC BY 4.0)

Copyright ${year} ${creatorNames(d)}.

You are free to share (copy and redistribute the material in any medium or format) and adapt (remix, transform and build upon the material) for any
purpose, even commercially, as long as you give appropriate credit, provide a link to the licence and indicate if changes were made.

This is a short notice, not the licence. The full licence text is at:
${LICENCE_URL['CC BY 4.0']}
`
  }
  if (d.licence === 'CC0 1.0') {
    return `Licence of the data in this package: Creative Commons CC0 1.0 Universal (CC0 1.0), public domain dedication

${creatorNames(d)} dedicated this work to the public domain by waiving all of their rights to it under copyright law, to the extent allowed by law.
You can copy, modify and distribute it, even for commercial purposes, without asking permission.

This is a short notice, not the legal code. The full text is at:
${LICENCE_URL['CC0 1.0']}
`
  }
  return `Copyright ${year} ${creatorNames(d)}. All rights reserved.

No licence is granted to copy, change or share the files in this package beyond what the law allows without one.
Ask the creators named above for permission.
`
}

export function readmeText(args: { figureName: string; appVersion: string; createdAt: string; panelCount: number; sourceCount: number; licence: OpenBlotLicence; hasViewer: boolean }): string {
  return `Open Blot package: ${args.figureName}

This zip file is an Open Blot package (format version ${OPENBLOT_FORMAT_VERSION}). It holds one published figure together with everything needed to check it:
the original image files it was cut from, the raw pixel samples of every region the figure uses, the exact steps that turn those samples into each
published panel, and the stored measurements with the rule that recomputes them. It was made by BlotStudio ${args.appVersion} on ${args.createdAt}.
It holds ${args.panelCount} panel(s) from ${args.sourceCount} source image(s).

What is inside
  openblot.json            the root record: the figure, every panel, every source, and the size and SHA-256 of every file in the package
  figure/                  figure.png (the figure as published), figure.svg, passport.json (the Figure Passport of the figure)
  panels/<panel>/          panel.png (the panel exactly as it appears in figure.png), recipe.json (how to remake it from the raw samples),
                           quantification.json (the measurements inside this panel, when there are any)
  sources/<source>/        original.<ext> (the original file, unchanged), region.bin (raw samples, no header; their layout is in openblot.json),
                           preview.png (the whole scan at the published display)
  ro-crate-metadata.json   RO-Crate 1.1 description of this dataset; .zenodo.json: deposit metadata for Zenodo
  LICENSE.txt              the licence of the data (${args.licence})

How to look at it
  ${args.hasViewer ? 'Open viewer.html in any current web browser (Chrome, Edge, Firefox, Safari). It works offline and loads nothing from the internet.' : 'Any image viewer opens the PNG files; any text editor opens the JSON and TXT files.'}
  Every file can also be read without BlotStudio: the format is described in full in docs/openblot/SPEC.md of the BlotStudio project.

How to check it
  openblot.json lists the SHA-256 of every other file. A file whose SHA-256 differs was changed after the package was made.
  If the package carries signature/signature.json, a signature check (BlotStudio, or the viewer) shows whether any file changed after signing and
  which key signed it. A signature tells you which key signed, not who owns the key: compare the key's fingerprint with one you trust.
  Unsigned, the hashes catch damage and simple changes, but someone who changes a file and rewrites its hash would not be caught.
`
}

const MEDIA_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.txt': 'text/plain',
  '.bin': 'application/octet-stream',
  '.html': 'text/html',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp'
}
export function mediaTypeOf(p: string): string {
  const i = p.lastIndexOf('.')
  return (i >= 0 ? MEDIA_TYPES[p.slice(i).toLowerCase()] : undefined) ?? 'application/octet-stream'
}

function fileDescription(p: string): string | undefined {
  if (p === OPENBLOT_JSON) return 'Open Blot root record: the figure, its panels and sources, and the SHA-256 of every file'
  if (p === OPENBLOT_SIGNATURE) return 'Ed25519 signature over openblot.json and every file it lists (Open Blot signature format 1)'
  if (p === 'figure/figure.png') return 'The figure as published (PNG, 300 dpi, Figure Passport embedded)'
  if (p === 'figure/figure.svg') return 'The figure as SVG'
  if (p === 'figure/passport.json') return 'The Figure Passport of the figure'
  if (p === 'viewer.html') return 'The interactive figure: opens offline in any web browser'
  if (/^panels\/[^/]+\/panel\.png$/.test(p)) return 'One panel exactly as it appears in figure.png'
  if (/^panels\/[^/]+\/recipe\.json$/.test(p)) return 'The steps that remake panel.png from the source region samples'
  if (/^panels\/[^/]+\/quantification\.json$/.test(p)) return 'The stored measurements inside this panel and the rule that recomputes them'
  if (/^sources\/[^/]+\/region\.bin$/.test(p)) return 'Raw native samples of the region the figure uses (layout in openblot.json)'
  if (/^sources\/[^/]+\/preview\.png$/.test(p)) return 'The whole oriented scan at the published display, 8-bit'
  if (/^sources\/[^/]+\/original\./.test(p)) return 'The original image file, byte-identical to the stored original'
  return undefined
}

// OB-D3: `files` = every file in the zip except ro-crate-metadata.json itself (sizes where known; openblot.json and the signature are written after this file).
export function roCrateMetadata(d: OpenBlotDeposit, datePublished: string, files: Array<{ path: string; sizeBytes: number | null }>): Record<string, unknown> {
  const people = d.creators.map((c, i) => ({ '@id': c.orcid ? orcidUrl(c.orcid) : `#creator-${i + 1}`, '@type': 'Person', name: c.name }))
  const licence = d.licence === 'All rights reserved' ? null : { '@id': LICENCE_URL[d.licence], '@type': 'CreativeWork', name: d.licence }
  const parts = files.filter((f) => f.path !== OPENBLOT_RO_CRATE)
  const graph: Array<Record<string, unknown>> = [
    { '@id': OPENBLOT_RO_CRATE, '@type': 'CreativeWork', conformsTo: { '@id': RO_CRATE_SPEC }, about: { '@id': './' } },
    {
      '@id': './',
      '@type': 'Dataset',
      name: d.title,
      description: d.description,
      datePublished,
      license: licence ? { '@id': licence['@id'] } : 'All rights reserved',
      author: people.map((p) => ({ '@id': p['@id'] })),
      keywords: d.keywords.join(', '),
      conformsTo: { '@id': '#openblot-format' },
      hasPart: parts.map((f) => ({ '@id': f.path }))
    },
    ...people,
    ...(licence ? [licence] : []),
    {
      '@id': '#openblot-format',
      '@type': 'CreativeWork',
      name: `Open Blot package format ${OPENBLOT_FORMAT_VERSION}`,
      description: 'An open format for a published blot or gel figure with its original files, raw region samples, panel recipes and measurements. Described in docs/openblot/SPEC.md of the BlotStudio project.',
      version: OPENBLOT_FORMAT_VERSION
    },
    ...parts.map((f) => {
      const description = fileDescription(f.path)
      return { '@id': f.path, '@type': 'File', encodingFormat: mediaTypeOf(f.path), ...(f.sizeBytes !== null ? { contentSize: String(f.sizeBytes) } : {}), ...(description ? { description } : {}) }
    })
  ]
  return { '@context': RO_CRATE_CONTEXT, '@graph': graph }
}

export function zenodoMetadata(d: OpenBlotDeposit): Record<string, unknown> {
  const open = d.licence !== 'All rights reserved'
  return {
    title: d.title,
    upload_type: 'dataset',
    description: d.description,
    creators: d.creators.map((c) => ({ name: c.name, ...(c.orcid ? { orcid: c.orcid } : {}) })),
    ...(open ? { license: ZENODO_LICENCE[d.licence as Exclude<OpenBlotLicence, 'All rights reserved'>] } : {}),
    access_right: open ? 'open' : 'closed',
    keywords: d.keywords
  }
}
