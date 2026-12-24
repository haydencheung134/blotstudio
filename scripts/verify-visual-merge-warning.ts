// Prompt 222 (MG-4, MG-1) - parts 3-4 of verify-visual-merge-cells.ts (the merged-cell warning with `Split these cells`, the error boundary's message, and
// the pictures for qa-shots/222), at 1280 x 800 and an unmaximised 1100 x 750. Same file, run with BS_MERGE_PART=warning so each test stays well under the
// runner's time limit. Needs `npm run build` first.
// Prompt 262 (E-4): the pass line is printed by the required file, named for this test: `verify-visual-merge-warning: all checks passed` (or `... N FAILED`); the runner
// reads the child's whole output, so this wrapper has no pass wording of its own.
import { app } from 'electron'

void app
process.env.BS_MERGE_PART = 'warning'
// eslint-disable-next-line @typescript-eslint/no-require-imports
require('./verify-visual-merge-cells')
