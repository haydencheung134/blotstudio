// §10.0.4 — updateFigurePanelNotes: one history step, parent Date Edited advanced, unchanged text
// writes nothing, undo/redo restore, locked figures stay editable, templates work.
// Runs under Electron like the other DB scripts.
import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createBlankPanel, lockFigurePanel, updateFigurePanelNotes } from '../src/main/db/figurePanelRepository'
import { getHistoryStatus, redo, undo } from '../src/main/db/mutate'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

function run(): void {
  const root = mkdtempSync(join(tmpdir(), 'bs-notes-'))
  const db = openOrCreateProjectDatabase(root)
  try {
    const panel = createBlankPanel(db, { parentId: null, title: 'Fig A', numLanes: 3, notes: 'first', tagNames: [] })
    const notes = (id: string): string => (db.prepare('SELECT notes FROM figure_panels WHERE id = ?').get(id) as { notes: string }).notes
    const edited = (id: string): string => (db.prepare('SELECT last_edited_at FROM filesystem_items WHERE id = ?').get(id) as { last_edited_at: string }).last_edited_at
    const steps = (): number => (db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history').get() as { n: number }).n

    // Unchanged text writes nothing (no history step, Date Edited untouched).
    const stepsBefore = steps()
    const editedBefore = edited(panel.id)
    assert(updateFigurePanelNotes(db, panel.id, 'first') === true, 'unchanged notes report success')
    assert(steps() === stepsBefore && edited(panel.id) === editedBefore, 'unchanged text writes nothing')

    // A change is exactly one history step and advances the parent's Date Edited.
    assert(updateFigurePanelNotes(db, panel.id, 'second') === true, 'change succeeds')
    assert(notes(panel.id) === 'second', 'notes stored')
    assert(steps() === stepsBefore + 1, `one history step (${steps() - stepsBefore})`)
    const editedAfter = edited(panel.id)
    assert(editedAfter > editedBefore, `Date Edited advanced: ${editedBefore} -> ${editedAfter}`)

    // Clearing is a normal change.
    assert(updateFigurePanelNotes(db, panel.id, '') === true && notes(panel.id) === '', 'notes can be cleared')
    assert(updateFigurePanelNotes(db, panel.id, 'second') === true, 'restore text')

    // Undo restores the text AND the parent's Date Edited (same command); redo reapplies both.
    assert(undo(db) !== null && notes(panel.id) === '', 'undo restores the previous text')
    assert(undo(db) !== null && notes(panel.id) === 'second' && edited(panel.id) > editedBefore, 'second undo step')
    assert(undo(db) !== null && notes(panel.id) === 'first' && edited(panel.id) === editedBefore, 'undo restores text and Date Edited')
    assert(getHistoryStatus(db).canRedo, 'redo available')
    assert(redo(db) !== null && notes(panel.id) === 'second' && edited(panel.id) === editedAfter, 'redo reapplies text and Date Edited')

    // Locked figures: notes stay editable, like tags.
    assert(lockFigurePanel(db, panel.id).ok, 'lock')
    assert(updateFigurePanelNotes(db, panel.id, 'while locked') === true && notes(panel.id) === 'while locked', 'locked figure notes editable')

    // Templates work; missing / wrong-type targets report false without writing.
    const template = createBlankPanel(db, { parentId: null, title: 'Tpl', numLanes: 2, notes: '', tagNames: [], asTemplate: true })
    assert(updateFigurePanelNotes(db, template.id, 'template note') === true && notes(template.id) === 'template note', 'template notes')
    assert(updateFigurePanelNotes(db, 'no-such-id', 'x') === false, 'missing target -> false')

    console.log('verify-figure-notes-db: all checks passed')
  } finally {
    db.close()
    rmSync(root, { recursive: true, force: true })
  }
}

void app.whenReady().then(run).then(
  () => app.quit(),
  (error) => {
    console.error(error)
    app.exit(1)
  }
)
