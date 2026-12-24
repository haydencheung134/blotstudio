// Prompt 131 audit helper - prints what the .1sc reader finds in a file (plain node, read-only).
import fs from 'node:fs'
import { BIORAD_1SC, readOneScFacts } from '../src/main/import/formats/bioRad1sc'
for (const file of process.argv.slice(2)) {
  const facts = readOneScFacts(fs.readFileSync(file))
  console.log('==', file)
  console.log('size', facts.width, 'x', facts.height, 'bytes/pix', facts.bytesPerPixel)
  const show = (m: Map<string, unknown>): string => [...m.entries()].map(([k, v]) => `${k}=${typeof v === 'object' && v !== null && !Array.isArray(v) ? '{..}' : JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? Number(x) : x)).slice(0, 80)}`).join('\n  ')
  console.log('SCN:\n  ' + show(facts.scn))
  console.log('PARAMS:\n  ' + show(facts.params))
  console.log(BIORAD_1SC.describe(file).rawMetadataText)
}
