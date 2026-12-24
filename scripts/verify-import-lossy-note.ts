// Prompt 238 (spec Rev 310 IR-13) - the non-blocking note at import and under Quantify's table. Plain node, on the pure rule and on the wiring in the source:
//   - a JPEG, GIF or SVG gets one note for its kind per import (two JPEGs: one note); TIFF, PNG and instrument raw formats get none; a file that failed to import gets none;
//   - the import manager shows each note as a plain (non-error) toast after the `Imported N image(s).` toast; nothing is refused or blocked;
//   - Quantify's table receives the same line for the open image and prints it once, as a note under the table.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-import-lossy-note.js
import fs from 'node:fs'
import path from 'node:path'
import { importSourceNotes } from '../src/shared/sourceKind'

let failures = 0
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok   ${label}`)
  else {
    failures++
    console.log(`  FAIL ${label}`)
  }
}
const f = (p: string, mimeType: string): { path: string; mimeType: string } => ({ path: p, mimeType })

const jpeg = 'JPEG uses lossy compression: fine for figures, use caution for quantification.'
const gif = 'GIF has only 256 colours: fine for figures, use caution for quantification.'
const svg = 'SVG is a drawing, not a scan: fine for figures, not for quantification.'

console.log('1. the notes of a batch')
check(JSON.stringify(importSourceNotes([f('C:\\a\\x.jpg', 'image/jpeg')])) === JSON.stringify([jpeg]), 'a JPEG: the JPEG note')
check(JSON.stringify(importSourceNotes([f('/a/x.jpg', 'image/jpeg'), f('/a/y.jpeg', 'image/jpeg')])) === JSON.stringify([jpeg]), 'two JPEGs: the note once')
check(JSON.stringify(importSourceNotes([f('/a/x.gif', 'image/gif')])) === JSON.stringify([gif]), 'a GIF: the GIF note')
check(JSON.stringify(importSourceNotes([f('/a/d.svg', 'image/svg+xml')])) === JSON.stringify([svg]), 'an SVG: the SVG note')
check(JSON.stringify(importSourceNotes([f('/a/x.jpg', 'image/jpeg'), f('/a/y.gif', 'image/gif'), f('/a/d.svg', 'image/svg+xml')])) === JSON.stringify([jpeg, gif, svg]), 'a mixed batch: one note per kind, in order')
check(importSourceNotes([f('/a/x.tif', 'image/tiff'), f('/a/y.png', 'image/png'), f('/a/z.img', 'application/x-typhoon-img'), f('/a/q.scn', 'application/x-biorad-scn')]).length === 0, 'TIFF, PNG and instrument raw formats: no note')

console.log('2. the wiring')
const manager = fs.readFileSync(path.resolve('src/renderer/src/state/useImportManager.ts'), 'utf8')
check(/importSourceNotes\(files\.filter\(\(f\) => !failedPaths\.has\(f\.path\)\)\)/.test(manager) && /showToast\(note\)/.test(manager), 'the import manager shows each note as a plain toast, for files that were imported')
check(!/showToast\(note, 'error'\)/.test(manager), 'the note is not an error toast (nothing is refused)')
const app = fs.readFileSync(path.resolve('src/renderer/src/App.tsx'), 'utf8')
check(/sourceNote=\{openImage\.image \? sourceNoteText\(\{ mimeType: openImage\.image\.mime_type, originalFileName: openImage\.image\.original_filename \}\) : null\}/.test(app), "Quantify: the open image's note is passed to the results table")
const table = fs.readFileSync(path.resolve('src/renderer/src/components/quantification/QuantificationTable.tsx'), 'utf8')
check(/\{sourceNote && \(/.test(table) && (table.match(/\{sourceNote\}/g) ?? []).length === 1, 'the table prints the note once, under the table')

if (failures > 0) {
  console.log(`verify-import-lossy-note: ${failures} check(s) FAILED`)
  process.exit(1)
}
console.log('verify-import-lossy-note: all checks passed')
