/* global window, document, Blob, createImageBitmap, setTimeout */
// Prompt 299 (spec Rev 337 OB-V1, OB-V2, OB-V5) - the interactive figure's page code. Uses window.OpenBlotCheck (openblotCheck.js: zip, SHA-256, Ed25519, the OB-S6 words) and
// window.OpenBlotRebuild (rebuild.js: rebuildPanel, recomputeRegion, the clipping overlay). The data block #openblot-data is `null` (the empty viewer) or
// {format: 'openblot-viewer-data', version: 1, rawOmitted, files: {path: base64}} (buildViewerHtml). window.OpenBlotViewer.loadFile(file) is the drop's own loader.
;(function () {
  'use strict'
  var OB = window.OpenBlotCheck
  var RB = window.OpenBlotRebuild
  var $ = function (id) { return document.getElementById(id) }
  var RAW_NOTE = 'Raw pixels are in the package. Drop the .openblot.zip here to load them.'
  var CONTRAST_MODES = [['published', 'As published'], ['linear', 'Linear, full range'], ['auto', 'Auto (ignore 0.1%)']]
  var TABS = ['source', 'contrast', 'measurements', 'record', 'rebuild']

  var state = { pkg: null, openblot: null, rawOmitted: false, panels: [], sources: {}, selected: null, tab: 'source', images: {}, regions: {}, contrast: 'published', clipping: false, busy: 0, signature: null, rows: [] }

  function el(tag, cls, text) {
    var e = document.createElement(tag)
    if (cls) e.className = cls
    if (text !== undefined && text !== null) e.textContent = text
    return e
  }
  function fmt(n, digits) {
    if (typeof n !== 'number' || !isFinite(n)) return String(n)
    return n.toLocaleString('en-US', { maximumFractionDigits: digits === undefined ? 2 : digits })
  }
  function busy(delta) {
    state.busy += delta
    document.body.setAttribute('data-busy', state.busy > 0 ? 'true' : 'false')
  }
  async function track(promise) {
    busy(1)
    try { return await promise } finally { busy(-1) }
  }

  // ---------------------------------------------------------------- pictures and samples from the package
  async function picture(path) {
    if (state.images[path]) return state.images[path]
    var bytes = await state.pkg.read(path)
    if (!bytes) return null
    var bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
    var c = document.createElement('canvas')
    c.width = bmp.width
    c.height = bmp.height
    var ctx = c.getContext('2d', { willReadFrequently: true })
    ctx.drawImage(bmp, 0, 0)
    var img = { width: bmp.width, height: bmp.height, rgba: ctx.getImageData(0, 0, bmp.width, bmp.height).data, bitmap: bmp }
    state.images[path] = img
    return img
  }
  async function regionOf(sourceId) {
    if (state.regions[sourceId] !== undefined) return state.regions[sourceId]
    var src = state.sources[sourceId]
    var info = src && src.region
    var bytes = info ? await state.pkg.read(info.path) : null
    state.regions[sourceId] = bytes ? RB.regionFromBytes(bytes, info) : null
    return state.regions[sourceId]
  }
  async function jsonOf(path) { return path ? OB.readJson(state.pkg, path) : null }
  function rgbaCanvas(w, h, rgba) {
    var c = document.createElement('canvas')
    c.width = w
    c.height = h
    var ctx = c.getContext('2d')
    var id = ctx.createImageData(w, h)
    id.data.set(rgba)
    ctx.putImageData(id, 0, 0)
    return c
  }
  function saturationOf(src) {
    var d = src && src.detector
    if (!d || typeof d.maxValue !== 'number') return null
    return d.maxValueKind === 'stated' || d.maxValueKind === 'file-max' || d.maxValueKind === 'plateau' ? d.maxValue : null
  }

  // ---------------------------------------------------------------- the header: the signature (the one standout) and the files
  function renderSignature(sig, rows) {
    var box = $('signature')
    box.hidden = false
    box.setAttribute('data-state', sig.state === 'ok' ? 'ok' : sig.state === 'changed' || sig.state === 'bad' ? sig.state : 'none')
    $('sig-headline').textContent = sig.headline
    var line = $('sig-line')
    line.hidden = !sig.signerLine
    line.textContent = sig.signerLine || ''
    var note = $('sig-note')
    var notes = []
    if (sig.changed && sig.changed.length) notes.push('Changed: ' + sig.changed.slice(0, 8).join(', ') + (sig.changed.length > 8 ? ' and ' + (sig.changed.length - 8) + ' more' : '') + '.')
    if (sig.notHere && sig.notHere.length) notes.push('Checked the files in this page; ' + sig.notHere.length + ' more are in the package: drop the .openblot.zip here to check them too.')
    note.hidden = notes.length === 0
    note.textContent = notes.join(' ')
    $('sig-compare').hidden = !sig.fingerprint
    $('trusted-fp').value = ''
    $('compare-result').textContent = ''
    var tbody = $('file-rows')
    tbody.textContent = ''
    rows.forEach(function (r) {
      var tr = el('tr')
      tr.setAttribute('data-status', r.status)
      tr.setAttribute('data-path', r.path)
      tr.appendChild(el('td', 'name', r.path))
      tr.appendChild(el('td', 'status', r.text))
      tr.appendChild(el('td', 'detail', r.detail))
      tbody.appendChild(tr)
    })
    var bad = rows.filter(function (r) { return r.status === 'changed' || r.status === 'missing' || r.status === 'not-listed' }).length
    var checked = rows.filter(function (r) { return r.status !== 'not-here' }).length
    $('sig-files').hidden = rows.length === 0
    $('sig-files-summary').textContent = 'Files against openblot.json: ' + (bad === 0 ? checked + ' unchanged' : bad + ' of ' + rows.length + ' do not match') + (checked < rows.length ? ' (' + (rows.length - checked) + ' not in this page)' : '')
  }
  $('trusted-fp').addEventListener('input', function () {
    var out = $('compare-result')
    var ans = state.signature && state.signature.fingerprint ? OB.compareFingerprint($('trusted-fp').value, state.signature.fingerprint) : null
    out.textContent = ans || ''
    out.setAttribute('data-same', ans === OB.WORDS.sameKey ? 'true' : ans ? 'false' : '')
  })

  // ---------------------------------------------------------------- the figure and its hotspots
  async function renderFigure() {
    var fig = await picture('figure/figure.png')
    var canvas = $('figure-canvas')
    var hotspots = $('hotspots')
    hotspots.textContent = ''
    if (!fig) { canvas.width = 1; canvas.height = 1; return }
    canvas.width = fig.width
    canvas.height = fig.height
    canvas.getContext('2d').drawImage(fig.bitmap, 0, 0)
    var fw = fig.width, fh = fig.height
    state.panels.forEach(function (p) {
      var r = p.rectInFigure || { x: 0, y: 0, width: 0, height: 0 }
      var b = el('button', 'hotspot')
      b.type = 'button'
      b.setAttribute('data-panel', p.panelId)
      b.setAttribute('aria-label', 'Panel ' + (p.label || '?') + ': ' + (p.protein || 'no protein named'))
      b.setAttribute('aria-pressed', 'false')
      b.style.left = (r.x / fw) * 100 + '%'
      b.style.top = (r.y / fh) * 100 + '%'
      b.style.width = (r.width / fw) * 100 + '%'
      b.style.height = (r.height / fh) * 100 + '%'
      b.addEventListener('click', function () { selectPanel(p.panelId) })
      hotspots.appendChild(b)
    })
  }

  // ---------------------------------------------------------------- the side sheet
  function panelById(id) { for (var i = 0; i < state.panels.length; i++) if (state.panels[i].panelId === id) return state.panels[i]; return null }
  function selectPanel(id) {
    var p = panelById(id)
    if (!p) return Promise.resolve()
    state.selected = id
    Array.prototype.forEach.call(document.querySelectorAll('.hotspot'), function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-panel') === id ? 'true' : 'false') })
    $('sheet').hidden = false
    $('layout').classList.remove('no-sheet')
    $('sheet-title').textContent = 'Panel ' + (p.label || '?') + ': ' + (p.protein || 'no protein named')
    TABS.forEach(function (t) { $('pane-' + t).setAttribute('data-panel', ''); $('pane-' + t).setAttribute('data-ready', 'false') })
    return showTab(state.tab)
  }
  function showTab(tab) {
    state.tab = tab
    TABS.forEach(function (t) {
      var b = $('tab-' + t)
      var on = t === tab
      b.setAttribute('aria-selected', on ? 'true' : 'false')
      b.tabIndex = on ? 0 : -1
      $('pane-' + t).hidden = !on
    })
    return renderTab(tab)
  }
  $('tabs').addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('[role=tab]') : null
    if (t) showTab(t.getAttribute('data-tab'))
  })
  $('tabs').addEventListener('keydown', function (e) {
    var i = TABS.indexOf(state.tab)
    var next = null
    if (e.key === 'ArrowRight') next = TABS[(i + 1) % TABS.length]
    else if (e.key === 'ArrowLeft') next = TABS[(i + TABS.length - 1) % TABS.length]
    else if (e.key === 'Home') next = TABS[0]
    else if (e.key === 'End') next = TABS[TABS.length - 1]
    if (!next) return
    e.preventDefault()
    showTab(next)
    $('tab-' + next).focus()
  })
  async function renderTab(tab) {
    var pane = $('pane-' + tab)
    var p = panelById(state.selected)
    if (!p) return
    if (pane.getAttribute('data-panel') === p.panelId && pane.getAttribute('data-ready') === 'true') return
    pane.setAttribute('data-panel', p.panelId)
    pane.setAttribute('data-ready', 'false')
    pane.textContent = ''
    var fn = { source: renderSource, contrast: renderContrast, measurements: renderMeasurements, record: renderRecord, rebuild: renderRebuild }[tab]
    try {
      await track(fn(pane, p, state.sources[p.sourceId]))
    } catch (err) {
      pane.appendChild(el('p', 'load-error', 'This part of the package could not be read: ' + (err && err.message ? err.message : String(err))))
    }
    if (pane.getAttribute('data-panel') === p.panelId) pane.setAttribute('data-ready', 'true')
  }
  function facts(pane, lines) {
    var ul = el('ul', 'facts')
    lines.filter(function (l) { return l !== null && l !== undefined && l !== '' }).forEach(function (l) { ul.appendChild(el('li', null, l)) })
    pane.appendChild(ul)
    return ul
  }
  function pic(pane, label, canvas, wide) {
    if (wide) canvas.className = 'wide'
    var d = el('div', 'pic')
    d.appendChild(el('p', 'pic-label', label))
    d.appendChild(canvas)
    pane.appendChild(d)
    return d
  }
  function rawMissing(pane) { pane.appendChild(el('p', 'muted', RAW_NOTE)) }

  // Source: the whole scan with every crop box of this figure on it, the chosen one highlighted
  async function renderSource(pane, p, src) {
    if (!src) { pane.appendChild(el('p', 'muted', 'The source of this panel is not in the package.')); return }
    var prev = src.preview ? await picture(src.preview) : null
    if (prev) {
      var c = document.createElement('canvas')
      c.width = prev.width
      c.height = prev.height
      var ctx = c.getContext('2d')
      ctx.drawImage(prev.bitmap, 0, 0)
      var full = src.fullSize || { width: prev.width, height: prev.height }
      var sx = prev.width / full.width
      var sy = prev.height / full.height
      var boxes = []
      for (var i = 0; i < state.panels.length; i++) {
        var q = state.panels[i]
        if (q.sourceId !== p.sourceId) continue
        var recipe = await jsonOf(q.recipe)
        var crop = recipe ? RB.stepOf(recipe, 'crop') : null
        if (crop) boxes.push({ chosen: q.panelId === p.panelId, corners: crop.corners })
      }
      boxes.sort(function (a, b) { return a.chosen - b.chosen })
      var lw = Math.max(1, Math.round(prev.width / 300))
      boxes.forEach(function (b) {
        var pts = b.corners.map(function (k) { return [(k[0] + (src.region ? src.region.x : 0)) * sx, (k[1] + (src.region ? src.region.y : 0)) * sy] })
        var path = function () { ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]); for (var j = 1; j < 4; j++) ctx.lineTo(pts[j][0], pts[j][1]); ctx.closePath() }
        ctx.setLineDash(b.chosen ? [] : [4 * lw, 3 * lw])
        path(); ctx.lineWidth = (b.chosen ? 3 : 1) * lw + 2; ctx.strokeStyle = '#ffffff'; ctx.stroke()
        path(); ctx.lineWidth = (b.chosen ? 3 : 1) * lw; ctx.strokeStyle = b.chosen ? '#0550ae' : '#1f2328'; ctx.stroke()
      })
      pic(pane, 'The whole scan, every crop of this figure on it (this panel in blue)', c)
    }
    var recipe0 = await jsonOf(p.recipe)
    var crop0 = recipe0 ? RB.stepOf(recipe0, 'crop') : null
    var o = src.original || {}
    facts(pane, [
      'Full size ' + (src.fullSize ? src.fullSize.width + ' x ' + src.fullSize.height + ' px' : 'not stated'),
      'Crop angle ' + (crop0 && typeof crop0.angleDeg === 'number' ? fmt(crop0.angleDeg, 2) + '°' : 'not stated'),
      'Orientation: ' + (src.orientation || 'not stated'),
      o.fileName ? 'Original file: ' + o.fileName + (typeof o.sizeBytes === 'number' ? ' (' + fmt(o.sizeBytes, 0) + ' bytes)' : '') : null,
      o.sha256 ? 'SHA-256 of the original: ' + o.sha256 : null,
      src.region ? 'Raw region: ' + src.region.width + ' x ' + src.region.height + ' px at ' + src.region.x + ', ' + src.region.y + ' (' + src.region.sampleType + ', ' + src.region.channels + ' channel' + (src.region.channels === 3 ? 's' : '') + ')' : null
    ]).classList.add('source-facts')
  }

  // Contrast: the panel rendered live from the raw samples
  async function renderContrast(pane, p, src) {
    var region = src ? await regionOf(p.sourceId) : null
    var recipe = await jsonOf(p.recipe)
    var crop = recipe ? RB.stepOf(recipe, 'crop') : null
    var disp = recipe ? RB.stepOf(recipe, 'display') : null
    if (!region || !crop || !disp) { rawMissing(pane); return }
    var fs = el('fieldset', 'radios')
    fs.appendChild(el('legend', null, 'Contrast'))
    CONTRAST_MODES.forEach(function (m) {
      var lab = el('label')
      var r = document.createElement('input')
      r.type = 'radio'
      r.name = 'contrast'
      r.value = m[0]
      r.checked = state.contrast === m[0]
      r.addEventListener('change', function () { state.contrast = m[0]; draw() })
      lab.appendChild(r)
      lab.appendChild(document.createTextNode(m[1]))
      fs.appendChild(lab)
    })
    pane.appendChild(fs)
    var lab2 = el('label', 'check')
    var cb = document.createElement('input')
    cb.type = 'checkbox'
    cb.id = 'show-clipping'
    cb.checked = state.clipping
    cb.addEventListener('change', function () { state.clipping = cb.checked; draw() })
    lab2.appendChild(cb)
    lab2.appendChild(document.createTextNode('Show clipping'))
    pane.appendChild(lab2)
    var numbers = el('p', 'numbers')
    pane.appendChild(numbers)
    var chips = el('div', 'chips')
    pane.appendChild(chips)
    var holder = el('div', 'pic')
    pane.appendChild(holder)
    var w = crop.outputWidth, h = crop.outputHeight
    var samples = RB.cropSamples(region, crop.corners, w, h, crop.sampling)
    var nearest = RB.cropSamples(region, crop.corners, w, h, 'nearest')
    var stats = RB.regionStats(region)
    var auto = RB.percentiles(region, 0.1, 99.9)
    var sat = saturationOf(src)
    function draw() {
      var d = state.contrast === 'linear' ? { min: stats.min, max: stats.max, gamma: 1, inverted: !!disp.inverted }
        : state.contrast === 'auto' ? { min: auto.min, max: auto.max > auto.min ? auto.max : stats.max, gamma: 1, inverted: !!disp.inverted }
          : { min: disp.min, max: disp.max, gamma: disp.gamma, inverted: !!disp.inverted }
      var rgba = RB.displayToRgba(samples, region.channels, w, h, d)
      var tint = state.contrast === 'published' ? RB.stepOf(recipe, 'tint') : null
      if (tint) RB.applyTint(rgba, tint)
      chips.textContent = ''
      if (state.clipping) {
        var counts = RB.clippingOverlay(rgba, nearest, region.channels, w, h, d.min, d.max, sat)
        var rows = [['saturated', 'Magenta: clipped at the detector'], ['high', 'Red: above Max'], ['low', 'Blue: below Min']]
        rows.forEach(function (r) {
          if (!counts[r[0]]) return
          var chip = el('span', 'chip')
          chip.setAttribute('data-kind', r[0])
          var sw = el('span', 'swatch')
          sw.style.background = 'rgb(' + RB.CLIP_COLOURS[r[0]].join(',') + ')'
          chip.appendChild(sw)
          chip.appendChild(document.createTextNode(r[1] + ' ' + fmt(counts[r[0]], 0)))
          chips.appendChild(chip)
        })
        if (!chips.childNodes.length) chips.appendChild(el('span', 'chip', 'No clipped pixels in this panel'))
      }
      numbers.textContent = 'Min ' + fmt(d.min) + ', Max ' + fmt(d.max) + ', gamma ' + fmt(d.gamma) + (d.inverted ? ', inverted' : '') + (sat !== null ? '. Detector maximum ' + fmt(sat, 0) + ' (' + src.detector.maxValueKind + ')' : '')
      holder.textContent = ''
      var c = rgbaCanvas(w, h, rgba)
      c.id = 'contrast-canvas'
      c.className = 'wide'
      holder.appendChild(el('p', 'pic-label', 'Rendered from the raw samples in region.bin'))
      holder.appendChild(c)
    }
    draw()
  }

  // Measurements: stored values beside the values recomputed from region.bin
  async function renderMeasurements(pane, p, src) {
    if (!p.quantification) { pane.appendChild(el('p', 'muted', 'No quantification for this panel.')); return }
    var q = await jsonOf(p.quantification)
    if (!q || !Array.isArray(q.regions)) { pane.appendChild(el('p', 'load-error', 'quantification.json cannot be read.')); return }
    var region = src ? await regionOf(p.sourceId) : null
    if (!region) rawMissing(pane)
    var rules = q.rules || {}
    var rule = { inverted: rules.inverted === true || rules.quantInverted === true, white: typeof rules.white === 'number' ? rules.white : undefined, collapseRgb: rules.collapseRgb !== false && rules.collapseColour !== false, minimumPixels: typeof rules.minimumPixels === 'number' ? rules.minimumPixels : 0, imageSize: src && src.fullSize ? src.fullSize : null }
    var t = el('table', 'measure')
    var head = el('tr')
    ;['Entry', 'Role', 'Pixels', 'Stored', 'Recomputed', 'Result'].forEach(function (h) { head.appendChild(el('th', null, h)) })
    var thead = el('thead'); thead.appendChild(head); t.appendChild(thead)
    var tb = el('tbody')
    q.regions.forEach(function (r) {
      var tr = el('tr')
      tr.setAttribute('data-entry', String(r.entryNumber))
      tr.setAttribute('data-role', String(r.role))
      var re = region ? RB.recomputeRegion(region, r.geometry, rule) : null
      var cmp = re ? RB.compareValue(r.rawIntegratedDensity, re.rawIntegratedDensity) : { matches: false, text: 'Not checkable here' }
      if (re && cmp.matches && re.pixelCount !== r.pixelCount) cmp = RB.compareValue(r.pixelCount, re.pixelCount)
      tr.appendChild(el('td', null, String(r.entryNumber)))
      tr.appendChild(el('td', null, r.role === 'background' ? 'Background' : 'Signal'))
      tr.appendChild(el('td', null, fmt(r.pixelCount, 0) + (re && re.pixelCount !== r.pixelCount ? ' (' + fmt(re.pixelCount, 0) + ')' : '')))
      tr.appendChild(el('td', null, fmt(r.rawIntegratedDensity)))
      tr.appendChild(el('td', null, re ? fmt(re.rawIntegratedDensity) : '—'))
      var st = el('td', 'm-status', cmp.text)
      st.setAttribute('data-match', re ? String(cmp.matches) : '')
      tr.appendChild(st)
      tb.appendChild(tr)
    })
    t.appendChild(tb)
    pane.appendChild(el('h3', null, 'Raw integrated density'))
    pane.appendChild(t)
    if (Array.isArray(q.results) && q.results.length) {
      pane.appendChild(el('h3', null, 'Results as published'))
      var keys = []
      q.results.forEach(function (row) { Object.keys(row).forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k) }) })
      var t2 = el('table', 'measure results')
      var h2 = el('tr')
      keys.forEach(function (k) { h2.appendChild(el('th', null, k)) })
      var th2 = el('thead'); th2.appendChild(h2); t2.appendChild(th2)
      var tb2 = el('tbody')
      q.results.forEach(function (row) {
        var tr = el('tr')
        keys.forEach(function (k) { var v = row[k]; tr.appendChild(el('td', null, typeof v === 'number' ? fmt(v, 4) : v === undefined || v === null ? '' : String(v))) })
        tb2.appendChild(tr)
      })
      t2.appendChild(tb2)
      pane.appendChild(t2)
    }
    if (rules.inclusion || rules.background) {
      pane.appendChild(el('h3', null, 'Rules'))
      if (rules.inclusion) pane.appendChild(el('p', 'muted', 'Inside a region: ' + rules.inclusion))
      if (rules.background) pane.appendChild(el('p', 'muted', 'Background: ' + rules.background))
    }
  }

  // the app's own rule for a marker's size (src/shared/mwUnits.ts formatMwValue): no unit = kDa; the number of a kb marker is in bp, shown exactly in kb
  function mwText(m) {
    if (m.unit === 'nt' || m.unit === 'bp') return m.kda + ' ' + m.unit
    if (m.unit === 'kb') return Number((m.kda / 1000).toPrecision(12)) + ' kb'
    return fmt(m.kda) + ' kDa'
  }

  // Record: antibody, acquisition, display disclosure, MW markers, methods, detector clipping (DC-5), duplicate (DU-3)
  async function renderRecord(pane, p, src) {
    var recipe = await jsonOf(p.recipe)
    var disp = recipe ? RB.stepOf(recipe, 'display') : null
    var ab = p.antibody
    pane.appendChild(el('h3', null, 'Antibody'))
    facts(pane, ab ? [[ab.antibody, ab.productCode, ab.dilution, ab.supplier].filter(Boolean).join(', ') || 'Not recorded', ab.rrid ? 'RRID ' + ab.rrid : null] : ['Not recorded'])
    pane.appendChild(el('h3', null, 'Acquisition'))
    var acq = src && src.acquisition
    facts(pane, acq && typeof acq === 'object' ? Object.keys(acq).map(function (k) { var v = acq[k]; return k + ': ' + (v && typeof v === 'object' ? JSON.stringify(v) : String(v)) }) : ['Not recorded'])
    pane.appendChild(el('h3', null, 'Display'))
    if (disp) {
      facts(pane, [
        'Display min ' + fmt(disp.min) + ', max ' + fmt(disp.max) + ', gamma ' + fmt(disp.gamma) + (disp.gamma !== 1 ? ' (non-linear)' : '') + (disp.inverted ? ', inverted' : ''),
        disp.formula ? 'Transfer: ' + disp.formula : null
      ])
    } else facts(pane, ['Not recorded'])
    pane.appendChild(el('h3', null, 'Molecular weight markers'))
    var mw = Array.isArray(p.mwMarkers) ? p.mwMarkers : []
    facts(pane, mw.length ? mw.map(function (m) { return mwText(m) + ' at ' + fmt(m.yInPanel) + ' px from the top of the panel' }) : ['None'])
    pane.appendChild(el('h3', null, 'Detector clipping'))
    var dc = p.detectorClipping
    if (!dc) facts(pane, ['Not recorded'])
    else if (dc.kind === 'none' || dc.maxValue === null) facts(pane, ['No pixels clipped at the detector in this image.'])
    else {
      var kindWords = { stated: 'the detector maximum stated by the instrument', 'file-max': 'the file\'s maximum value', plateau: 'a flat top, likely clipped by the detector (no maximum stated)' }
      facts(pane, [
        dc.pixelsInCrop > 0 ? 'Panel ' + (p.label || '?') + ': ' + fmt(dc.pixelsInCrop, 0) + ' pixels clipped at the detector.' : 'No pixels clipped at the detector in this crop.',
        'At ' + fmt(dc.maxValue, 0) + ': ' + (kindWords[dc.kind] || dc.kind) + '; ' + fmt(dc.pixelsInImage, 0) + ' pixels in the whole image' + (typeof dc.fractionInCrop === 'number' ? ', ' + fmt(dc.fractionInCrop * 100, 3) + ' % of the crop' : '') + '.'
      ])
    }
    pane.appendChild(el('h3', null, 'Duplicate'))
    var du = p.duplicateOf
    facts(pane, [du ? 'Copy of "' + du.name + '"' + (du.sameOriginal ? ' (the same original file)' : '') : 'Not a copy of another image.'])
    pane.appendChild(el('h3', null, 'Methods'))
    pane.appendChild(el('p', null, (state.openblot.figure && state.openblot.figure.methods) || 'Not given.'))
    pane.appendChild(el('h3', null, 'Crop'))
    facts(pane, [p.cropName ? 'Crop ' + p.cropName : null, p.entryName ? 'Entry ' + p.entryName : null, p.cell ? 'Figure cell row ' + (p.cell.row + 1) + ', column ' + (p.cell.col + 1) : null])
  }

  // Rebuild: region.bin + recipe.json beside the published panel.png
  async function renderRebuild(pane, p, src) {
    var region = src ? await regionOf(p.sourceId) : null
    var recipe = await jsonOf(p.recipe)
    var published = p.panelImage ? await picture(p.panelImage) : null
    if (!region || !recipe) { rawMissing(pane); return }
    if (!published) { pane.appendChild(el('p', 'load-error', 'The published panel.png is not in the package.')); return }
    var built = RB.rebuildPanel(region, recipe, { width: published.width, height: published.height })
    var cmp = RB.comparePanels(built.rgba, published.rgba, built.width, built.height)
    var v = el('p', 'verdict', cmp.matches ? 'Rebuilt from the raw data: matches the published panel' : 'Rebuilt panel differs from the published panel')
    v.id = 'rebuild-verdict'
    v.setAttribute('data-match', String(cmp.matches))
    pane.appendChild(v)
    pane.appendChild(el('p', 'numbers', 'Mean difference ' + fmt(cmp.meanAbs, 2) + ' levels; ' + fmt(cmp.withinFraction * 100, 2) + ' % of pixels within 4 levels; largest ' + fmt(cmp.maxAbs, 0) + ' levels.'))
    if (built.note) pane.appendChild(el('p', 'muted', built.note))
    if (recipe.note) pane.appendChild(el('p', 'muted', recipe.note))
    pic(pane, 'Rebuilt from region.bin and recipe.json', rgbaCanvas(built.width, built.height, built.rgba), true)
    pic(pane, 'Published panel.png', rgbaCanvas(published.width, published.height, published.rgba), true)
    pic(pane, 'Difference x 8 (black = the same)', rgbaCanvas(built.width, built.height, cmp.diff), true)
    pane.appendChild(el('h3', null, 'The recipe'))
    ;(recipe.steps || []).forEach(function (s) { pane.appendChild(el('p', 'mono', JSON.stringify(s))) })
  }

  // ---------------------------------------------------------------- loading a package (embedded or dropped)
  function showError(text) {
    $('empty').hidden = false
    var e = $('load-error')
    e.hidden = false
    e.textContent = text
    document.body.setAttribute('data-state', 'error')
  }
  async function loadPackage(pkg, opts) {
    var openblot = await OB.readJson(pkg, 'openblot.json')
    if (!openblot || openblot.format !== 'openblot') { showError(openblot === null ? 'This file is not an Open Blot package: it has no openblot.json.' : 'This file is not an Open Blot package this page can read: openblot.json is damaged or of another format.'); return }
    state.pkg = pkg
    state.openblot = openblot
    state.rawOmitted = !!(opts && opts.rawOmitted)
    state.panels = Array.isArray(openblot.panels) ? openblot.panels : []
    state.sources = {}
    ;(openblot.sources || []).forEach(function (s) { state.sources[s.sourceId] = s })
    state.images = {}
    state.regions = {}
    state.selected = null
    var name = (openblot.figure && openblot.figure.name) || 'Open Blot figure'
    $('figure-name').textContent = name
    document.title = name + ' - Open Blot interactive figure'
    if (openblot.createdWith && openblot.createdWith.version) $('made-with').textContent = openblot.createdWith.version
    $('legend').textContent = (openblot.figure && openblot.figure.legend) || ''
    $('raw-note').hidden = !state.rawOmitted
    $('empty').hidden = true
    $('load-error').hidden = true
    $('layout').hidden = false
    $('layout').classList.add('no-sheet')
    $('sheet').hidden = true
    $('open-other').hidden = false
    TABS.forEach(function (t) { $('pane-' + t).textContent = ''; $('pane-' + t).setAttribute('data-panel', '') })
    await renderFigure()
    var rows = await OB.checkPackageFiles(openblot, pkg)
    var sig = await OB.checkPackageSignature(pkg)
    state.signature = sig
    state.rows = rows
    renderSignature(sig, rows)
    document.body.setAttribute('data-state', 'ready')
  }
  async function loadFile(file) {
    if (!OB.canReadZip()) { showError('This browser cannot read the package; use a current Chrome, Edge, Firefox or Safari.'); return }
    document.body.setAttribute('data-state', 'loading')
    var pkg
    try { pkg = await OB.openZipPackage(file) } catch { showError('This file is not an Open Blot package this page can read: it is not a zip file, or it is damaged or cut short.'); return }
    await track(loadPackage(pkg, { rawOmitted: false }))
  }
  function decodeEmbedded(text) {
    var data
    try { data = JSON.parse(text) } catch { return null }
    if (!data || data.format !== 'openblot-viewer-data' || !data.files) return null
    var files = {}
    Object.keys(data.files).forEach(function (p) { files[p] = OB.b64decode(data.files[p]) })
    return { pkg: OB.memoryPackage(files, true), rawOmitted: !!data.rawOmitted }
  }

  // ---------------------------------------------------------------- input: drop anywhere, the file button
  $('choose').addEventListener('click', function () { $('file-input').click() })
  $('open-other').addEventListener('click', function () { $('file-input').click() })
  $('file-input').addEventListener('change', function (e) { var f = e.target.files && e.target.files[0]; e.target.value = ''; if (f) loadFile(f) })
  ;['dragenter', 'dragover'].forEach(function (t) { document.addEventListener(t, function (e) { e.preventDefault(); document.body.classList.add('dragging') }) })
  ;['dragleave', 'dragend'].forEach(function (t) { document.addEventListener(t, function () { document.body.classList.remove('dragging') }) })
  document.addEventListener('drop', function (e) {
    e.preventDefault()
    document.body.classList.remove('dragging')
    var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]
    if (f) loadFile(f)
  })

  var ready = (async function () {
    var block = $('openblot-data')
    var embedded = block ? decodeEmbedded(block.textContent || '') : null
    if (!embedded) {
      $('empty').hidden = false
      document.body.setAttribute('data-state', 'empty')
      return
    }
    await track(loadPackage(embedded.pkg, { rawOmitted: embedded.rawOmitted }))
  })()

  window.OpenBlotViewer = {
    ready: ready,
    loadFile: loadFile,
    selectPanel: selectPanel,
    showTab: showTab,
    state: state,
    idle: async function () { while (state.busy > 0) await new Promise(function (r) { setTimeout(r, 30) }) }
  }
})()
