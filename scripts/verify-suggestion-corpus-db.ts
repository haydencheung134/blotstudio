// §8.3.10 — the read-only `suggestions:corpus` query: distinct values, per-string counts, archived
// items and auto-generated placeholder names excluded. Runs under Electron like the other DB scripts.
import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { getSuggestionCorpus, getTagSuggestionCorpus } from '../src/main/db/suggestionRepository'
import { createBlankPanel, getPanelWithContents } from '../src/main/db/figurePanelRepository'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

function run(): void {
  const root = mkdtempSync(join(tmpdir(), 'bs-corpus-'))
  const db = openOrCreateProjectDatabase(root)
  try {
    const item = (id: string, type: string, name: string, archived = 0, created = '2026-01-01T00:00:00.000Z'): void => {
      db.prepare('INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, NULL, ?, ?, ?, 0, ?, ?)').run(id, type, name, archived, created, created)
    }
    const image = (id: string, archived = 0): void => {
      item(id, 'image', id, archived)
      db.prepare(
        "INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at) VALUES (?, 'image/png', ?, 1, 1, 1, ?, 'x', 'x')"
      ).run(id, `${id}.png`, `h-${id}`)
    }
    const annotation = (id: string, imageId: string, entry: string, protein: string, edited: string): void => {
      db.prepare(
        "INSERT INTO annotations (id, image_id, name, entry_name, protein_name, tool, geometry_json, created_at, last_edited_at) VALUES (?, ?, ?, ?, ?, 'rectangle', '{}', ?, ?)"
      ).run(id, imageId, id, entry, protein, edited, edited)
    }
    image('live')
    image('trashed', 1)
    annotation('a1', 'live', '20260820 Biotin, 600 LT', 'GAPDH', '2026-08-20')
    annotation('a2', 'live', '20260821 Biotin', 'GAPDH', '2026-08-25')
    annotation('a3', 'live', '', 'β-actin', '2026-08-26')
    annotation('a4', 'live', '   ', '', '2026-08-27')
    annotation('a5', 'trashed', 'Deleted entry', 'Deleted protein', '2026-08-28')

    const protein = getSuggestionCorpus(db, 'proteinName')
    const gapdh = protein.find((row) => row.text === 'GAPDH')
    assert(gapdh && gapdh.count === 2 && gapdh.lastUsedAt === '2026-08-25', `GAPDH counted twice, most recent edit: ${JSON.stringify(gapdh)}`)
    assert(protein.some((row) => row.text === 'β-actin' && row.count === 1), 'distinct values')
    assert(!protein.some((row) => row.text.trim() === ''), 'empty / blank values excluded')
    assert(!protein.some((row) => row.text === 'Deleted protein'), 'items on archived (trashed) images excluded')
    const entries = getSuggestionCorpus(db, 'entryName').map((row) => row.text).sort()
    assert(JSON.stringify(entries) === JSON.stringify(['20260820 Biotin, 600 LT', '20260821 Biotin']), `entry names: ${entries}`)

    item('f1', 'figurePanel', 'Fig 1 Blots', 0, '2026-02-01T00:00:00.000Z')
    item('f2', 'figurePanelTemplate', 'Fig 1 Blots', 0, '2026-03-01T00:00:00.000Z')
    item('f3', 'figurePanel', 'Untitled figure panel 3')
    item('f4', 'figurePanel', 'Old figure', 1)
    item('s1', 'imageSet', 'Brain sections')
    item('s2', 'imageSet', 'Untitled image set 2')
    item('s3', 'imageSet', 'Gone set', 1)
    const figures = getSuggestionCorpus(db, 'figureTitle')
    assert(figures.length === 1 && figures[0].text === 'Fig 1 Blots' && figures[0].count === 2, `figure titles: ${JSON.stringify(figures)}`)
    assert(figures[0].lastUsedAt === '2026-03-01T00:00:00.000Z', 'titles use created_at')
    const sets = getSuggestionCorpus(db, 'imageSetTitle').map((row) => row.text)
    assert(JSON.stringify(sets) === JSON.stringify(['Brain sections']), `image set titles: ${sets}`)
    assert(!figures.some((row) => /^Untitled/.test(row.text)) && !sets.some((text) => /^Untitled/.test(text)), 'placeholder names excluded')

    // channelTitle (rev 203): existing channel titles of LIVE images + crop protein names, merged
    db.prepare("UPDATE images SET channel_title = 'Actin' WHERE id = 'live'").run()
    db.prepare("UPDATE images SET channel_title = 'Hidden title' WHERE id = 'trashed'").run()
    const channel = getSuggestionCorpus(db, 'channelTitle')
    assert(channel.some((row) => row.text === 'Actin' && row.count === 1), 'an existing channel title is a candidate')
    assert(channel.some((row) => row.text === 'GAPDH' && row.count === 2), 'crop protein names are candidates (counted)')
    assert(!channel.some((row) => row.text === 'Hidden title' || row.text === 'Deleted protein'), 'trashed images are excluded from both sources')
    assert(!channel.some((row) => row.text.trim() === ''), 'blank values excluded')

    // --- used tags (rev 205): image, folder, panel and crop tags; tags attached only to trashed items excluded ---
    const tag = (id: string, name: string): void => {
      db.prepare('INSERT INTO tags (id, name) VALUES (?, ?)').run(id, name)
    }
    tag('t-img', 'western'); tag('t-crop', 'p-ERK'); tag('t-folder', 'cohort A'); tag('t-panel', 'draft'); tag('t-trash', 'trashed only'); tag('t-mixed', 'shared'); tag('t-unused', 'unused')
    item('folderA', 'folder', 'Folder A')
    item('folderGone', 'folder', 'Folder gone', 1)
    for (const id of ['f1', 'f4']) db.prepare("INSERT INTO figure_panels (id, column_widths_json) VALUES (?, '[]')").run(id)
    db.prepare("INSERT INTO filesystem_image_tags (image_id, tag_id) VALUES ('live', 't-img'), ('live', 't-mixed'), ('trashed', 't-mixed'), ('trashed', 't-trash')").run()
    db.prepare("INSERT INTO annotation_tags (annotation_id, tag_id) VALUES ('a1', 't-crop'), ('a2', 't-crop'), ('a5', 't-trash')").run()
    db.prepare("INSERT INTO filesystem_folder_tags (folder_id, tag_id) VALUES ('folderA', 't-folder'), ('folderGone', 't-trash')").run()
    db.prepare("INSERT INTO figure_panel_tags (panel_id, tag_id) VALUES ('f1', 't-panel'), ('f1', 't-mixed'), ('f4', 't-trash')").run()
    const tags = getTagSuggestionCorpus(db)
    const byText = new Map(tags.map((row) => [row.text, row]))
    assert(byText.has('western') && byText.has('p-ERK') && byText.has('cohort A') && byText.has('draft'), `image, crop, folder and panel tags are offered: ${[...byText.keys()]}`)
    assert(!byText.has('trashed only'), 'a tag attached only to trashed items (image, crop, folder, panel) is excluded')
    assert(!byText.has('unused'), 'a tag attached to nothing is not "in use"')
    assert(byText.get('p-ERK')!.count === 2, 'a tag counts the items using it (two crops)')
    assert(byText.get('shared')!.count === 2, 'items in the Trash do not count: live image + panel = 2, trashed image ignored')
    assert(byText.get('p-ERK')!.lastUsedAt === '2026-08-25', `tag recency = latest live item edit: ${byText.get('p-ERK')!.lastUsedAt}`)

        // --- cellText (rev 209): plain text already used in figure cells --------------------------------------------------------------
    {
      const mkPanel = (title: string, edited: string): { id: string; cells: Array<{ id: string }> } => {
        const created = createBlankPanel(db, { parentId: null, title, numLanes: 4, notes: '', tagNames: [] })
        db.prepare('UPDATE filesystem_items SET last_edited_at = ? WHERE id = ?').run(edited, created.id)
        const cells = getPanelWithContents(db, created.id)!.cells
        return { id: created.id, cells }
      }
      const setText = (cellId: string, text: string): void => {
        db.prepare("UPDATE figure_cells SET content_type = 'text', text_value = ? WHERE id = ?").run(text, cellId)
      }
      const live = mkPanel('Live figure', '2026-07-01T00:00:00.000Z')
      const template = mkPanel('A template', '2026-08-01T00:00:00.000Z')
      db.prepare("UPDATE filesystem_items SET type = 'figurePanelTemplate' WHERE id = ?").run(template.id)
      const trashed = mkPanel('Trashed figure', '2026-09-01T00:00:00.000Z')
      db.prepare('UPDATE filesystem_items SET is_archived = 1 WHERE id = ?').run(trashed.id)

      setText(live.cells[0].id, 'Lane 1')
      setText(live.cells[1].id, '  Lane 1  ') // trims to the same string: counted together
      setText(live.cells[2].id, 'Only here')
      setText(live.cells[3].id, 'two\nlines') // multi-line: excluded
      setText(live.cells[4].id, 'x'.repeat(81)) // too long: excluded
      setText(live.cells[5].id, 'y'.repeat(80)) // exactly 80: included
      setText(live.cells[6].id, '   ') // blank: excluded
      setText(live.cells[7].id, JSON.stringify({ valueType: 'bandAnnotation', version: 2, annotationId: 'a1', sideRelativeToImage: 'left' })) // bound annotation: excluded
      db.prepare("UPDATE figure_cells SET content_type = 'crop', text_value = 'Crop cell text' WHERE id = ?").run(live.cells[8].id) // crop cell: excluded
      setText(template.cells[0].id, 'Lane 1') // a template counts too
      setText(template.cells[1].id, 'Template only')
      setText(trashed.cells[0].id, 'Lane 1') // a trashed figure adds nothing
      setText(trashed.cells[1].id, 'Trashed only')

      const cellCorpus = getSuggestionCorpus(db, 'cellText')
      const byText = new Map(cellCorpus.map((row) => [row.text, row]))
      assert(byText.get('Lane 1')?.count === 3, `Lane 1 counted per cell: two live cells + one template cell, trashed ignored (${byText.get('Lane 1')?.count})`)
      assert(byText.get('Lane 1')?.lastUsedAt === '2026-08-01T00:00:00.000Z', 'recency is the latest LIVE panel edit (the template), not the trashed one')
      assert(byText.has('Only here') && byText.has('Template only'), 'live figures and templates are included')
      assert(!byText.has('Trashed only'), 'a trashed figure is excluded')
      assert(!cellCorpus.some((row) => row.text.includes('\n')), 'multi-line text is excluded')
      assert(!byText.has('x'.repeat(81)) && byText.has('y'.repeat(80)), 'the limit is 80 characters')
      assert(!cellCorpus.some((row) => row.text.trim() === ''), 'blank cells are excluded')
      assert(!cellCorpus.some((row) => row.text.includes('bandAnnotation')), 'bound-annotation cells are excluded')
      assert(!byText.has('Crop cell text'), 'crop cells are excluded')
      // an archived figure restored brings its strings back; the corpus is a plain read (no write, no schema)
      db.prepare('UPDATE filesystem_items SET is_archived = 0 WHERE id = ?').run(trashed.id)
      assert(getSuggestionCorpus(db, 'cellText').some((row) => row.text === 'Trashed only'), 'restoring the figure brings its text back')
    }

    console.log('verify-suggestion-corpus-db: all checks passed')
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
