// §7.1.10 — the read-only `librarySearch:query`: every field kind matches, trashed items / items in
// trashed folders / members of trashed sets are excluded, bound-annotation cells are skipped, the kinds
// filter and per-group limit work, and a synthetic multi-thousand-item library stays responsive.
// Runs under Electron like the other DB scripts.
import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createBlankPanel } from '../src/main/db/figurePanelRepository'
import { searchLibrary } from '../src/main/db/librarySearchRepository'
import type { LibrarySearchKind, LibrarySearchRow } from '../src/shared/librarySearchTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

const ALL: LibrarySearchKind[] = ['imagesAndSets', 'folders', 'figures', 'crops', 'figureText']

function run(): void {
  const root = mkdtempSync(join(tmpdir(), 'bs-search-'))
  const db = openOrCreateProjectDatabase(root)
  try {
    const search = (q: string, kinds: LibrarySearchKind[] = ALL, limit = 100): LibrarySearchRow[] => searchLibrary(db, { q, kinds, limit }).rows
    const ids = (rows: LibrarySearchRow[]): string[] => rows.map((row) => row.id)

    const item = (id: string, type: string, name: string, parent: string | null = null, archived = 0): void => {
      db.prepare('INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)').run(id, parent, type, name, archived, '2026-01-01', '2026-01-01')
    }
    const image = (id: string, name: string, filename: string, parent: string | null = null, archived = 0, setId: string | null = null): void => {
      item(id, 'image', name, parent, archived)
      db.prepare(
        "INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at, image_set_id) VALUES (?, 'image/png', ?, 1, 1, 1, ?, 'x', 'x', ?)"
      ).run(id, filename, `h-${id}`, setId)
    }
    const tag = (id: string, name: string): void => void db.prepare('INSERT INTO tags (id, name) VALUES (?, ?)').run(id, name)
    const crop = (id: string, imageId: string, entry: string, protein: string, extra: { notes?: string; group?: string | null; mw?: number | null; linked?: string | null; orphaned?: number } = {}): void => {
      db.prepare(
        "INSERT INTO annotations (id, image_id, name, entry_name, protein_name, tool, geometry_json, replicate_group_id, expected_mw_kda, notes, linked_group_id, is_orphaned, created_at, last_edited_at) VALUES (?, ?, ?, ?, ?, 'rectangle', '{}', ?, ?, ?, ?, ?, 'x', 'x')"
      ).run(id, imageId, id, entry, protein, extra.group ?? null, extra.mw ?? null, extra.notes ?? '', extra.linked ?? null, extra.orphaned ?? 0)
    }

    // --- folders / images / sets -----------------------------------------------------------------
    item('fld', 'folder', 'Mouse brain')
    item('fldTagged', 'folder', 'Plain folder')
    tag('t-fold', 'cohortzeta')
    db.prepare('INSERT INTO filesystem_folder_tags (folder_id, tag_id) VALUES (?, ?)').run('fldTagged', 't-fold')
    item('deadFolder', 'folder', 'Dead folder', null, 1)
    image('img1', 'Hippocampus scan', 'IMG_0042.tif', 'fld')
    tag('t-img', 'tumourmarker')
    db.prepare('INSERT INTO filesystem_image_tags (image_id, tag_id) VALUES (?, ?)').run('img1', 't-img')
    db.prepare('INSERT INTO mw_marks (id, image_id, position_x, position_y, value_kda) VALUES (?, ?, 0, 0, ?)').run('mw1', 'img1', 37)
    image('imgTrashed', 'Hippocampus trashed', 'trashed.tif', 'fld', 1)
    image('imgInDeadFolder', 'Hippocampus in dead folder', 'x.tif', 'deadFolder')
    item('set1', 'imageSet', 'Cortex set', 'fld')
    image('mem1', 'member one', 'cortex_C1.tif', 'fld', 0, 'set1')
    item('deadSet', 'imageSet', 'Dead set', null, 1)
    image('memDead', 'member dead', 'deadmember.tif', null, 0, 'deadSet')
    tag('t-mem', 'memberlabel')
    db.prepare('INSERT INTO filesystem_image_tags (image_id, tag_id) VALUES (?, ?)').run('mem1', 't-mem')

    assert(ids(search('hippocampus', ['imagesAndSets'])).join() === 'img1', `image by name; trashed + in-trashed-folder excluded: ${ids(search('hippocampus', ['imagesAndSets']))}`)
    assert(ids(search('IMG_0042')).includes('img1'), 'image by original filename')
    assert(ids(search('tumourmarker')).join() === 'img1', 'image by tag')
    assert(search('37 kda', ['imagesAndSets']).some((r) => r.id === 'img1' && r.matchedField === 'MW marker'), 'image by MW mark value, `37 kda` ignores the unit')
    assert(ids(search('cortex_C1')).join() === 'set1', 'a set matches through its member file name')
    assert(ids(search('memberlabel')).join() === 'set1', 'a set matches through its member tags')
    assert(ids(search('deadmember')).length === 0, 'a member of a trashed set is excluded')
    assert(ids(search('cohortzeta')).join() === 'fldTagged', 'folder by tag')
    assert(ids(search('mouse', ['folders'])).join() === 'fld', 'folder by name')
    assert(!ids(search('dead')).some((id) => ['deadFolder', 'deadSet', 'imgInDeadFolder', 'memDead'].includes(id)), 'trashed folder / set / contents excluded')

    // --- crops -------------------------------------------------------------------------------------
    crop('c1', 'img1', '20260820 Biotin', 'p53', { notes: 'strong bandx', group: 'treated', mw: 53 })
    tag('t-crop', 'cropflag')
    db.prepare('INSERT INTO annotation_tags (annotation_id, tag_id) VALUES (?, ?)').run('c1', 't-crop')
    crop('cOrphan', 'img1', 'orphanentry', '', { orphaned: 1 })
    crop('cTrashed', 'imgTrashed', 'trashedcrop', '')
    crop('cDeadSet', 'memDead', 'deadsetcrop', '')
    crop('cA', 'mem1', 'regionentry', '', { linked: 'region1' })
    crop('cB', 'img1', 'regionentry', '', { linked: 'region1' })
    assert(ids(search('p53 treated')).join() === 'c1', '`p53 treated`: word in the protein, word in the group')
    for (const [q, field] of [['biotin', 'entry name'], ['p53', 'protein name'], ['bandx', 'notes'], ['cropflag', 'tag'], ['treated', 'group'], ['53.0', 'expected MW']] as const) {
      const hit = search(q, ['crops']).find((r) => r.id === 'c1')
      assert(hit && hit.matchedField === field, `crop ${field}: ${JSON.stringify(hit)}`)
    }
    assert(search('53 kda', ['crops']).some((r) => r.id === 'c1'), '`53 kda` on a numeric field')
    assert(!ids(search('orphanentry')).includes('cOrphan'), 'orphaned carriers are not results')
    assert(ids(search('trashedcrop')).length === 0 && ids(search('deadsetcrop')).length === 0, 'crops of trashed images / trashed-set members excluded')
    assert(search('regionentry', ['crops']).length === 1, 'one result per crop region, not per channel')

    // --- figures -----------------------------------------------------------------------------------------
    const fig = createBlankPanel(db, { parentId: null, title: 'Western Fig 3', numLanes: 3, notes: 'contains secretword here', tagNames: ['figtagq'] })
    const tpl = createBlankPanel(db, { parentId: 'fld', title: 'Template Z', numLanes: 2, notes: '', tagNames: [], asTemplate: true })
    const deadFig = createBlankPanel(db, { parentId: 'deadFolder', title: 'Western in dead folder', numLanes: 2, notes: '', tagNames: [] })
    assert(ids(search('western', ['figures'])).join() === fig.id, 'figure by name; one in a trashed folder excluded')
    assert(!ids(search('western')).includes(deadFig.id), 'a figure inside a trashed folder is excluded')
    assert(search('secretword').some((r) => r.id === fig.id && r.matchedField === 'notes'), 'figure by notes')
    assert(ids(search('figtagq')).join() === fig.id, 'figure by tag')
    const tplRow = search('template z', ['figures'])[0]
    assert(tplRow && tplRow.id === tpl.id && tplRow.kind === 'template' && tplRow.path === 'Mouse brain', `template result with path: ${JSON.stringify(tplRow)}`)

    // --- figure text ---------------------------------------------------------------------------------------
    const cellId = (db.prepare('SELECT c.id FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id WHERE r.panel_id = ? LIMIT 1').get(fig.id) as { id: string }).id
    const cellId2 = (db.prepare('SELECT c.id FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id WHERE r.panel_id = ? AND c.id <> ? LIMIT 1').get(fig.id, cellId) as { id: string }).id
    db.prepare("UPDATE figure_cells SET content_type = 'text', text_value = ? WHERE id = ?").run('Lane label uniquecell', cellId)
    db.prepare("UPDATE figure_cells SET content_type = 'text', text_value = ? WHERE id = ?").run(JSON.stringify({ annotationId: 'c1', sideRelativeToImage: 'left', valueType: 'bandAnnotation', version: 2, boundtoken: 'zzbound' }), cellId2)
    db.prepare("INSERT INTO panel_shapes (id, panel_id, shape_type, x, y, width, height, created_at, text_value) VALUES ('shp1', ?, 'textBox', 0, 0, 10, 10, 'x', ?)").run(fig.id, 'Text box uniqueshape')
    const cellHit = search('uniquecell', ['figureText'])[0]
    assert(cellHit && cellHit.id === fig.id && cellHit.cellId === cellId && cellHit.matchedField === 'cell text', `cell text: ${JSON.stringify(cellHit)}`)
    const shapeHit = search('uniqueshape', ['figureText'])[0]
    assert(shapeHit && shapeHit.shapeId === 'shp1' && shapeHit.matchedField === 'text box', `text box text: ${JSON.stringify(shapeHit)}`)
    assert(search('zzbound').length === 0 && search('bandAnnotation').length === 0, 'bound-annotation (JSON) cells are skipped')

    // --- query handling, kinds, limit ------------------------------------------------------------------------
    assert(search('').length === 0 && search('   ').length === 0, 'blank query -> no results')
    assert(search('100%').length === 0 && search('a_b').length === 0, '% and _ are not wildcards')
    assert(search('hippocampus', ['folders']).length === 0, 'kinds filter restricts the groups searched')
    for (let n = 0; n < 40; n++) image(`bulk${n}`, `Bulkname ${n}`, `bulk${n}.tif`)
    const limited = searchLibrary(db, { q: 'bulkname', kinds: ['imagesAndSets'], limit: 10 })
    assert(limited.rows.length === 10 && limited.totals.imagesAndSets === 40, `limit per group, totals kept: ${limited.rows.length}/${limited.totals.imagesAndSets}`)
    assert(limited.rows[0].kind === 'image', 'rows carry their kind')

    // --- performance: a few thousand items -------------------------------------------------------------------
    const insertItem = db.prepare('INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, ?, ?, ?, 0, 0, ?, ?)')
    const insertImage = db.prepare(
      "INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at) VALUES (?, 'image/png', ?, 1, 1, 1, ?, 'x', 'x')"
    )
    const insertCrop = db.prepare(
      "INSERT INTO annotations (id, image_id, name, entry_name, protein_name, tool, geometry_json, notes, created_at, last_edited_at) VALUES (?, ?, ?, ?, ?, 'rectangle', '{}', ?, 'x', 'x')"
    )
    db.transaction(() => {
      for (let f = 0; f < 40; f++) insertItem.run(`pf${f}`, null, 'folder', `Perf folder ${f}`, 'x', 'x')
      for (let n = 0; n < 4000; n++) {
        const id = `pimg${n}`
        insertItem.run(id, `pf${n % 40}`, 'image', `2026 scan ${n} lysate`, 'x', 'x')
        insertImage.run(id, `scan_${n}.tif`, `ph${n}`)
        for (let c = 0; c < 3; c++) insertCrop.run(`${id}-c${c}`, id, `c${c}`, `entry ${n} ${c}`, c === 0 ? 'GAPDH' : 'p53', 'some notes about the blot')
      }
    })()
    const total = (db.prepare('SELECT COUNT(*) AS n FROM filesystem_items').get() as { n: number }).n
    const timings: string[] = []
    let slowest = 0
    for (const q of ['gapdh', 'lysate scan', 'alpha tub', 'zzznomatch', 'entry 3999']) {
      const started = performance.now()
      const result = searchLibrary(db, { q, kinds: ALL, limit: 200 })
      const ms = performance.now() - started
      slowest = Math.max(slowest, ms)
      timings.push(`"${q}" ${ms.toFixed(0)} ms (${Object.values(result.totals).reduce((a, b) => a + b, 0)} matches)`)
    }
    console.log(`  perf over ${total} items + 12000 crops: ${timings.join('; ')}`)
    console.log(slowest > 300 ? `  WARNING: slowest query ${slowest.toFixed(0)} ms exceeds the ~300 ms budget` : `  slowest query ${slowest.toFixed(0)} ms (budget ~300 ms)`)

    console.log('verify-library-search-db: all checks passed')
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
