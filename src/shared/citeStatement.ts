// Wave 326 P329 (FR-4, FR-9): the cite statement shown in the Cite dialog and in Settings > General.
export const CITE_STATEMENT = 'Made a figure with BlotStudio? If you use it in a paper, poster, thesis or talk, please cite BlotStudio. It helps other researchers find the tool.'
export const CITE_COPY_LABEL = 'Copy'
export const CITE_COPIED_LABEL = 'Copied'
// The public GitHub login the contract names (FR-9 `Created by <login>`), kept in this one place. The GH-4 personal-data scan
// (scripts/helpers/personalData.ts) reads this line and lets exactly this public login through, nothing else.
export const CITE_AUTHOR_LOGIN = 'haydencheung134'
export const CITE_GITHUB_URL = `https://github.com/${CITE_AUTHOR_LOGIN}/blotstudio`
export const createdByLine = (): string => `Created by ${CITE_AUTHOR_LOGIN}`
export const createdWithLine = (version: string): string => `Created with BlotStudio ${version}`
