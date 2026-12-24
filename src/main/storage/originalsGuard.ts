// Prompt 256 (spec Rev 319 RS-4, RS-5) - may an original under assets/originals be deleted now?
// The cause of the user's missing stored files: the retention sweep (originalsSweep.ts) deleted every versioned original THIS database does not reference.
// With a sync conflict copy of the database in the library folder (OneDrive `project-<COMPUTER>.sqlite`, SD-1) both copies share one assets folder, so one
// copy's sweep deleted files only the other copy still needed. The one rule for every deletion of an original file: nothing is deleted while any other
// `project*.sqlite` is in the library folder (by NAME, whether or not its header is readable yet: a sync placeholder or a half-downloaded copy counts too).
// With no copy, the only database in the folder is this one, so "referenced by no project*.sqlite" is the sweep's own reference check. A skipped deletion
// is retried by the next sweep (at open and whenever history rows are dropped). Prompt 257 extends this with "another computer's open-note is fresh".
import fs from 'node:fs'
import { isSplitCopyName } from '../../shared/librarySplit'
import { freshOtherNote } from '../library/openNote'

export type OriginalsDeletion = { ok: true } | { ok: false; reason: string }

// the other `project*.sqlite` copies in the library folder, by name (null = the folder could not be read)
function copiesInFolder(root: string): string[] | null {
  try {
    return fs.readdirSync(root, { withFileTypes: true }).filter((e) => !e.isDirectory() && isSplitCopyName(e.name)).map((e) => e.name).sort((x, y) => x.localeCompare(y))
  } catch {
    return null
  }
}

// Prompt 259 (Z-1): `Settings > Storage` says `Clean-up of old versions is paused while another copy of the library is in its folder.` while a copy holds the sweep
// back (the first rule of mayDeleteOriginals). Another computer's fresh note alone does not count here (the text speaks of a copy).
export function sweepPausedByCopy(root: string): boolean {
  return (copiesInFolder(root) ?? []).length > 0
}

export function mayDeleteOriginals(root: string): OriginalsDeletion {
  const copies = copiesInFolder(root)
  if (copies === null) return { ok: false, reason: 'the library folder could not be read' }
  if (copies.length > 0) return { ok: false, reason: `another copy of the database is in the library folder (${copies.join(', ')})` }
  // Prompt 257 (RS-5, OC-1): another computer holds this library now (its open-note is fresh): its database may reference files this one does not
  const other = freshOtherNote(root)
  if (other) return { ok: false, reason: `the library is open on another computer (${other.note.computer})` }
  return { ok: true }
}
