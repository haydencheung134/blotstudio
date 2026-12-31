// Prompt 188 (spec Rev 291 FN-1, FN-2, FN-5) - the one `Finish ▾` split button of My Figures that replaced `Export figure ▾` and `Copy figure ▾`: its words and its entries, as data, so the
// word can change in one line and a test can read exactly what is offered (and what a review package keeps).
import { REDRAW_COMPARE_LABEL } from '../../../../shared/redrawCompare'
import { EXPORT_INTERACTIVE_LABEL, EXPORT_PACKAGE_LABEL } from '../../../../shared/openblot/openBlotExportApi'

export const FINISH_LABEL = 'Finish' // the one string for the button's word (FN-1)
export const FINISH_ARROW = '▾'
export const EXPORTED_LABEL = 'Exported' // AS-6 (Prompt 338): the button's word, with a tick, once a file is written
export const EXPORTED_MS = 1500
export const SAVE_WORD = 'Save' // FN-2: what used to be `Export` for a figure
export const GET_PASSPORT_LABEL = 'Get Figure Passport' // IR-8 (Prompt 239)

// Prompt 307 (spec Rev 338 FP-1): the words of the Finish result toast. `Saved to the library` heads the toast of `Save to library`; every save that writes the library
// passport has `Show figure` (File Explorer with the saved file selected) and `Show passport` (the figure's passport folder). Both act on paths from the export result.
export const SAVED_TO_LIBRARY = 'Saved to the library'
export const SHOW_FIGURE_LABEL = 'Show figure'
export const SHOW_PASSPORT_LABEL = 'Show passport'
export const SAVE_TO_LIBRARY_NOTE = 'The figure goes to Figures and its passport to passports in your library folder.'
export const FINISH_TOAST_MS = 8000 // DEFAULT: the result toast stays 8 s, longer while the pointer is on it
export const SAVING_TO_LIBRARY_TEXT = 'Saving to the library…'
export const SAVING_TEXT = 'Saving…'
export const COPYING_TEXT = 'Copying…'

// Prompt 269 (PDF-1): PDF joins the remembered formats (Copy stays a picture with PDF)
export type FigureSaveFormat = 'png' | 'svg' | 'tiff' | 'pdf'
export const FIGURE_SAVE_FORMATS: readonly FigureSaveFormat[] = ['png', 'svg', 'tiff', 'pdf']
export const formatName = (format: FigureSaveFormat): string => format.toUpperCase()

export type FinishEntryId = 'copyImage' | 'saveLibrary' | 'saveElsewhere' | 'createPackage' | 'share' | 'savePassport' | 'exportOpenBlot' | 'exportInteractive' | 'copyLegend' | 'redrawCompare'
export interface FinishEntry {
  id: FinishEntryId
  label: string // the words; the Save entries add the remembered format (see finishEntryLabel)
  inPackage: boolean // FN-5: works in an open review package (it only reads); every other entry is hidden there, as 184's showContextMenu hides an unmarked entry
  group: 'copy' | 'save' | 'package' | 'extra'
  packageOnly?: true // Prompt 236 (IR-2): shown ONLY in an open review package
  followsFormat?: true // Prompt 324 (FM-1): what it writes or copies follows the chosen file type, so the entry shows the format at its right edge
}

// in menu order. Prompt 284 (K-12): `Save to library` (the main action) comes first, then `Copy` and `Save as` (was `Save to another folder`), a divider, the rest.
// Prompt 324 (FM-1, FM-2): the format row is LAST again (IR-17's shape), with the header `File format`; the entries that follow it show the format at their right edge.
// The ids stay. The `extra` group is the two Figure Passport helpers the old Export menu had.
export const FINISH_ENTRIES: readonly FinishEntry[] = [
  { id: 'saveLibrary', label: `${SAVE_WORD} to library`, inPackage: false, group: 'save', followsFormat: true },
  // IR-17 (Prompt 240): ONE `Copy` entry replaces `Copy as image` and `Copy as SVG`; the id `copyImage` stays
  { id: 'copyImage', label: 'Copy', inPackage: true, group: 'save', followsFormat: true },
  { id: 'saveElsewhere', label: `${SAVE_WORD} as`, inPackage: false, group: 'save', followsFormat: true },
  { id: 'createPackage', label: 'Create review package', inPackage: false, group: 'package' },
  { id: 'share', label: 'Share', inPackage: false, group: 'package' }, // SH-1 (Prompt 273): an editable copy for someone with their own library
  // IR-8 (Prompt 239): was `Save Figure Passport only`; every export now writes its passport into the library by itself, and this gets the FULL passport
  // (with the source files) again, anywhere. The id stays.
  { id: 'savePassport', label: GET_PASSPORT_LABEL, inPackage: false, group: 'extra' },
  // OB-D1 (Prompt 300, spec Rev 337): the Open Blot package (through the `Export for a data repository` dialog) and the interactive figure, right after the passport.
  // The contract fixes these words, so they are the only entries that say `Export` (FN-2's rule is for the Save entries).
  { id: 'exportOpenBlot', label: EXPORT_PACKAGE_LABEL, inPackage: false, group: 'extra' },
  { id: 'exportInteractive', label: EXPORT_INTERACTIVE_LABEL, inPackage: false, group: 'extra' },
  { id: 'copyLegend', label: 'Copy legend text', inPackage: false, group: 'extra' }
]

// Prompt 236 (IR-2): the entries shown ONLY in an open review package, after the ones above that work there: every figure of the package drawn again and compared
// with its PNG in the package (reads only). Kept out of FINISH_ENTRIES, so an ordinary library's menu (and the tutorial's callouts) are unchanged.
export const PACKAGE_ONLY_FINISH_ENTRIES: readonly FinishEntry[] = [{ id: 'redrawCompare', label: REDRAW_COMPARE_LABEL, inPackage: true, group: 'package', packageOnly: true }]

export function finishEntries(viewOnly: boolean): FinishEntry[] {
  return viewOnly ? [...FINISH_ENTRIES.filter((e) => e.inPackage), ...PACKAGE_ONLY_FINISH_ENTRIES] : [...FINISH_ENTRIES]
}

// Prompt 284 (K-12): a label never names the format (was `Save to library · PNG`, `Copy · SVG`); the format argument stays for the callers.
export function finishEntryLabel(entry: FinishEntry, _format?: FigureSaveFormat): string {
  return entry.label
}

// Prompt 324 (FM-1): the format shown at the right edge of an entry, like a shortcut hint (`Copy` … `PDF`); null for an entry that does not use the file type, and in a
// review package (there is no format row there: Copy is always a picture).
export const FORMAT_ROW_HEADER = 'File format'
export function finishEntryFormatHint(entry: FinishEntry, format: FigureSaveFormat, viewOnly = false): string | null {
  return entry.followsFormat === true && !viewOnly ? formatName(format) : null
}

// IR-17: what Copy puts on the clipboard for the remembered format: SVG copies SVG (with its picture fallback); PNG, TIFF and PDF copy a picture (DEFAULT)
export function copyFormatFor(format: FigureSaveFormat): 'svg' | 'png' {
  return format === 'svg' ? 'svg' : 'png'
}

// what the label part of the split button does: save to the library; in a package (view only) copy the image
export function finishDefaultAction(viewOnly: boolean): FinishEntryId {
  return viewOnly ? 'copyImage' : 'saveLibrary'
}
