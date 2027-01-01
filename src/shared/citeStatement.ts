// Wave 326 P329 (FR-4, FR-9), CL-1..CL-3 (Prompt 344, spec Rev 358): the texts on citing and the licence, shown in the Cite window and in Settings > General.
export const CITE_STATEMENT = 'Made a figure with BlotStudio? If you use it in a paper, poster, thesis or talk, please cite BlotStudio. It helps other researchers find the tool.'
export const CITE_COPY_LABEL = 'Copy citation'
export const CITE_COPIED_LABEL = 'Copied'
// The public GitHub login the contract names (FR-9 `Created by <login>`), kept in this one place. The GH-4 personal-data scan
// (scripts/helpers/personalData.ts) reads this line and lets exactly this public login through, nothing else.
export const CITE_AUTHOR_LOGIN = 'haydencheung134'
export const CITE_GITHUB_URL = `https://github.com/${CITE_AUTHOR_LOGIN}/blotstudio`
export const createdByLine = (): string => `Created by ${CITE_AUTHOR_LOGIN}`
// CL-1: what `Copy citation` copies, whole
export const createdWithLine = (version: string): string => `Created in BlotStudio ${version}.`
// CL-2: two examples of where it can stand; shown, never copied
export const CITE_EXAMPLES_HEADING = 'Examples'
export const citeExamples = (version: string): Array<{ label: string; text: string }> => [
  { label: 'In the methods', text: `Figures were cropped, labelled and assembled from the original scans. ${createdWithLine(version)}` },
  { label: 'In a figure caption', text: `Figure 1. Western blot of protein X in treated and untreated cells. ${createdWithLine(version)}` }
]

// Prompt 339 (spec Rev 354 SF-2): the licence, stated in Settings > General and in the Cite window. Not part of the text a user copies as a citation.
export const LICENCE_LINE = 'Free software under the GNU General Public License, version 3 only (GPL-3.0-only).'
// CL-3: what that means, under the licence line in both places
export const LICENCE_RIGHTS =
  'You may use, study, share and change BlotStudio for free. If you pass on a copy or a changed version, it must stay under the same licence, with its source code. Your images and figures remain yours.'
