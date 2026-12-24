// Prompt 299 (spec Rev 337 OB-4, OB-5, OB-V2) - the viewer's rebuild and measurement glue. Plain ES2020, no DOM, so plain Node can run it.
// Prompt 300: `rebuildPanel(region, recipe)` and `recomputeRegion(region, geometry, rule)` now run THE Node reference (src/shared/openblot/rebuildPanel.ts and
// recomputeQuant.ts by Prompt 297, compiled into openblotReference.js = globalThis.OpenBlotReference, inlined before this file), so the viewer, the reference and the
// app give the same numbers. P299's own crop sampler stays for the Contrast tab (native samples through other display numbers) and the clipping mask.
// What the reference does (recipe.json states it): the steps in their listed order - display (the app's displayTransfer on every native sample, 8-bit), then crop
// (bilinear, or trilinear mipmapping when the panel is drawn smaller than its source; pixel centres at i + 0.5; edges clamped), rounded to whole levels.
;(function (root) {
  'use strict'

  // ---------------------------------------------------------------- region.bin -> typed array (OB-3a: row-major, interleaved when 3 channels, little-endian)
  function regionFromBytes(bytes, info) {
    var copy = bytes.slice() // aligned, own buffer
    var little = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1
    var data
    if (info.sampleType === 'uint16') {
      data = new Uint16Array(copy.buffer, 0, Math.floor(copy.length / 2))
      if (!little) { var dv = new DataView(copy.buffer); for (var i = 0; i < data.length; i++) data[i] = dv.getUint16(i * 2, true) }
    } else if (info.sampleType === 'float32') {
      data = new Float32Array(copy.buffer, 0, Math.floor(copy.length / 4))
      if (!little) { var dv2 = new DataView(copy.buffer); for (var j = 0; j < data.length; j++) data[j] = dv2.getFloat32(j * 4, true) }
    } else data = copy
    return { data: data, width: info.width, height: info.height, channels: info.channels === 3 ? 3 : 1, sampleType: info.sampleType, x: info.x || 0, y: info.y || 0 }
  }
  function regionStats(region) {
    var d = region.data
    var lo = Infinity, hi = -Infinity
    for (var i = 0; i < d.length; i++) { var v = d[i]; if (v === v && isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v } }
    return { min: lo, max: hi }
  }
  // the 0.1 % and 99.9 % points of the finite samples (the app's Auto, src/shared/displayModel.ts autoDisplay 'standard'), by sorting a copy
  function percentiles(region, lowPct, highPct) {
    var d = region.data
    var vals = new Float64Array(d.length)
    var n = 0
    for (var i = 0; i < d.length; i++) { var v = d[i]; if (v === v && isFinite(v)) vals[n++] = v }
    var s = vals.subarray(0, n).sort()
    if (n === 0) return { min: 0, max: 1 }
    var at = function (p) { return s[Math.min(n - 1, Math.max(0, Math.round((p / 100) * (n - 1))))] }
    return { min: at(lowPct), max: at(highPct) }
  }

  // ---------------------------------------------------------------- the crop step
  function sampleAt(region, x, y, c, bilinear) {
    var w = region.width, h = region.height, ch = region.channels, d = region.data
    if (!bilinear) {
      var ix = Math.min(w - 1, Math.max(0, Math.floor(x)))
      var iy = Math.min(h - 1, Math.max(0, Math.floor(y)))
      return d[(iy * w + ix) * ch + c]
    }
    var fx = x - 0.5, fy = y - 0.5
    var x0 = Math.floor(fx), y0 = Math.floor(fy)
    var tx = fx - x0, ty = fy - y0
    var cx0 = Math.min(w - 1, Math.max(0, x0)), cx1 = Math.min(w - 1, Math.max(0, x0 + 1))
    var cy0 = Math.min(h - 1, Math.max(0, y0)), cy1 = Math.min(h - 1, Math.max(0, y0 + 1))
    var a = d[(cy0 * w + cx0) * ch + c], b = d[(cy0 * w + cx1) * ch + c]
    var e = d[(cy1 * w + cx0) * ch + c], f = d[(cy1 * w + cx1) * ch + c]
    if (tx === 0 && ty === 0) return a
    return (a * (1 - tx) + b * tx) * (1 - ty) + (e * (1 - tx) + f * tx) * ty
  }
  // corners [[x, y] x 4] clockwise from top-left, in region pixels -> Float32Array of outW x outH x channels native samples
  function cropSamples(region, corners, outW, outH, sampling) {
    var tl = corners[0], tr = corners[1], bl = corners[3]
    var ux = (tr[0] - tl[0]) / outW, uy = (tr[1] - tl[1]) / outW
    var vx = (bl[0] - tl[0]) / outH, vy = (bl[1] - tl[1]) / outH
    var ch = region.channels
    var out = new Float32Array(outW * outH * ch)
    var bilinear = sampling !== 'nearest'
    for (var v = 0; v < outH; v++) {
      for (var u = 0; u < outW; u++) {
        var x = tl[0] + (u + 0.5) * ux + (v + 0.5) * vx
        var y = tl[1] + (u + 0.5) * uy + (v + 0.5) * vy
        for (var c = 0; c < ch; c++) out[(v * outW + u) * ch + c] = sampleAt(region, x, y, c, bilinear)
      }
    }
    return out
  }

  // ---------------------------------------------------------------- the display step (the app's displayTransfer) and tint
  function displayTransfer(x, min, max, gamma, inverted) {
    if (!isFinite(x)) return 0
    var t = (x - min) / (max - min)
    t = Math.max(0, Math.min(1, t))
    if (gamma !== 1) t = Math.pow(t, 1 / gamma)
    if (inverted) t = 1 - t
    return Math.round(t * 255)
  }
  function displayToRgba(samples, channels, w, h, display) {
    var rgba = new Uint8ClampedArray(w * h * 4)
    var g = typeof display.gamma === 'number' && display.gamma > 0 ? display.gamma : 1
    for (var p = 0; p < w * h; p++) {
      var o = p * 4
      if (channels === 1) {
        var level = displayTransfer(samples[p], display.min, display.max, g, !!display.inverted)
        rgba[o] = level; rgba[o + 1] = level; rgba[o + 2] = level
      } else {
        for (var c = 0; c < 3; c++) rgba[o + c] = displayTransfer(samples[p * 3 + c], display.min, display.max, g, !!display.inverted)
      }
      rgba[o + 3] = 255
    }
    return rgba
  }
  function parseColour(text) {
    var m = /^#?([0-9a-f]{6})$/i.exec(String(text || ''))
    if (!m) return null
    var n = parseInt(m[1], 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  }
  function applyTint(rgba, step) {
    var colour = parseColour(step.color || step.colour || step.colorHex)
    if (!colour) return rgba
    for (var o = 0; o < rgba.length; o += 4) {
      var g = rgba[o]
      rgba[o] = Math.round((g * colour[0]) / 255); rgba[o + 1] = Math.round((g * colour[1]) / 255); rgba[o + 2] = Math.round((g * colour[2]) / 255)
    }
    return rgba
  }
  function stepOf(recipe, op) {
    var steps = (recipe && recipe.steps) || []
    for (var i = 0; i < steps.length; i++) if (steps[i] && steps[i].op === op) return steps[i]
    return null
  }

  // ---------------------------------------------------------------- rebuildPanel(region, recipe): region.bin + recipe.json -> the panel's RGBA, by the Node reference
  // size (optional) {width, height}: the published panel's size; displayOverride (optional) {min, max, gamma, inverted} replaces the recipe's display numbers
  function REF() {
    var r = root.OpenBlotReference
    if (!r) throw new Error('the Open Blot reference code is missing from this page')
    return r
  }
  function refRegion(region) { return { width: region.width, height: region.height, channels: region.channels, samples: region.data } }
  function rebuildPanel(region, recipe, size, displayOverride) {
    var crop = stepOf(recipe, 'crop')
    var display = stepOf(recipe, 'display')
    if (!crop || !display) throw new Error('recipe: a crop and a display step are needed')
    var w = size && size.width ? size.width : crop.outputWidth
    var h = size && size.height ? size.height : crop.outputHeight
    var steps = (recipe.steps || []).map(function (s) {
      if (s && s.op === 'crop' && (w !== s.outputWidth || h !== s.outputHeight)) return Object.assign({}, s, { outputWidth: w, outputHeight: h })
      if (s && s.op === 'display' && displayOverride) return Object.assign({}, s, { min: displayOverride.min, max: displayOverride.max, gamma: displayOverride.gamma, inverted: !!displayOverride.inverted })
      return s
    })
    var built = REF().rebuildPanel(refRegion(region), Object.assign({}, recipe, { steps: steps }))
    var rgba = new Uint8ClampedArray(w * h * 4)
    for (var p = 0; p < w * h; p++) {
      var o = p * 4
      if (built.channels === 1) { var g = built.pixels[p]; rgba[o] = g; rgba[o + 1] = g; rgba[o + 2] = g } else { rgba[o] = built.pixels[p * 3]; rgba[o + 1] = built.pixels[p * 3 + 1]; rgba[o + 2] = built.pixels[p * 3 + 2] }
      rgba[o + 3] = 255
    }
    var tint = stepOf(recipe, 'tint')
    if (tint && !displayOverride) applyTint(rgba, tint)
    var note = w !== crop.outputWidth || h !== crop.outputHeight ? 'Rebuilt at the published size ' + w + ' x ' + h + ' px (the recipe states ' + crop.outputWidth + ' x ' + crop.outputHeight + ').' : null
    return { width: w, height: h, rgba: rgba, channels: region.channels, note: note }
  }

  // ---------------------------------------------------------------- the Rebuild comparison (OB-V2): mean |rebuilt - published| <= 2 levels and 99 % of pixels within 4 levels
  function comparePanels(rebuilt, published, w, h) {
    var n = w * h
    var sum = 0, within = 0, maxAbs = 0
    var diff = new Uint8ClampedArray(n * 4)
    for (var p = 0; p < n; p++) {
      var o = p * 4
      var worst = 0
      for (var c = 0; c < 3; c++) { var d = Math.abs(rebuilt[o + c] - published[o + c]); sum += d; if (d > worst) worst = d }
      if (worst <= 4) within++
      if (worst > maxAbs) maxAbs = worst
      var g = Math.min(255, worst * 8) // DEFAULT: |rebuilt - published| x 8, grey
      diff[o] = g; diff[o + 1] = g; diff[o + 2] = g; diff[o + 3] = 255
    }
    var meanAbs = n ? sum / (n * 3) : 0
    var withinFraction = n ? within / n : 1
    return { meanAbs: meanAbs, withinFraction: withinFraction, maxAbs: maxAbs, diff: diff, matches: meanAbs <= 2 && withinFraction >= 0.99 }
  }

  // ---------------------------------------------------------------- the clipping overlay (spec 8.6B.6; displayHistogram.ts applyClippingOverlay)
  var CLIP = { low: [0, 80, 255], high: [255, 30, 30], saturated: [255, 0, 255] }
  // samples: the crop's native samples (nearest sampling), brightest channel for colour; returns the counts
  function clippingOverlay(rgba, samples, channels, w, h, min, max, saturationValue) {
    var counts = { low: 0, high: 0, saturated: 0 }
    for (var p = 0; p < w * h; p++) {
      var v = channels === 1 ? samples[p] : Math.max(samples[p * 3], samples[p * 3 + 1], samples[p * 3 + 2])
      if (!isFinite(v)) continue
      var colour = null
      if (saturationValue !== null && saturationValue !== undefined && v >= saturationValue) {
        counts.saturated++
        var x = p % w, y = Math.floor(p / w)
        if (((x + y) & 3) >= 2) continue // the gaps of the hatching keep the picture
        colour = CLIP.saturated
      } else if (v <= min) { counts.low++; colour = CLIP.low } else if (v >= max) { counts.high++; colour = CLIP.high }
      if (!colour) continue
      var o = p * 4
      rgba[o] = colour[0]; rgba[o + 1] = colour[1]; rgba[o + 2] = colour[2]
    }
    return counts
  }

  // ---------------------------------------------------------------- recomputeRegion(region, geometry, rule) (OB-5)
  // geometry in region pixels: {corners: [[x, y] x 4]} | {x, y, width, height, rotationDeg} (rectangle) | {leftPoint, rightPoint, halfWidth} (lineCrop / twoLineRect)
  function rotate(p, rad) { return [p[0] * Math.cos(rad) - p[1] * Math.sin(rad), p[0] * Math.sin(rad) + p[1] * Math.cos(rad)] }
  function rectCorners(g) {
    var cx = g.x + g.width / 2, cy = g.y + g.height / 2
    var rad = ((g.rotationDeg || 0) * Math.PI) / 180
    return [[-g.width / 2, -g.height / 2], [g.width / 2, -g.height / 2], [g.width / 2, g.height / 2], [-g.width / 2, g.height / 2]].map(function (p) {
      var r = rotate(p, rad)
      return [cx + r[0], cy + r[1]]
    })
  }
  function cornersOf(geometry) {
    if (!geometry) return null
    if (Array.isArray(geometry.corners)) return geometry.corners.map(function (c) { return Array.isArray(c) ? c : [c.x, c.y] })
    if (typeof geometry.width === 'number') return rectCorners(geometry)
    if (geometry.leftPoint && geometry.rightPoint) {
      var a = geometry.leftPoint, b = geometry.rightPoint
      var angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI
      if (angle <= -90 || angle > 90) { var t = a; a = b; b = t; angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI }
      var len = Math.hypot(b.x - a.x, b.y - a.y)
      var mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2
      return rectCorners({ x: mx - len / 2, y: my - geometry.halfWidth, width: len, height: geometry.halfWidth * 2, rotationDeg: angle })
    }
    return null
  }
  function pointInPolygon(x, y, corners) {
    var inside = false
    for (var i = 0; i < corners.length; i++) {
      var j = (i + corners.length - 1) % corners.length
      var a = corners[i], b = corners[j]
      if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside
    }
    return inside
  }
  // rule: {inverted / quantInverted (Dark bands: white - v), white, collapseRgb / collapseColour (default true), minimumPixels (default 0), imageSize {width, height} (the
  // oriented full size; default the region's own extent)}. Runs the Node reference recomputeQuantRegion on the region's corners (region pixels).
  function recomputeRegion(region, geometry, rule) {
    var corners = cornersOf(geometry)
    if (!corners) return null
    var r = rule || {}
    var white = typeof r.white === 'number' ? r.white : region.sampleType === 'uint16' ? 65535 : region.sampleType === 'uint8' ? 255 : 1
    var origin = { x: region.x || 0, y: region.y || 0 }
    var imageSize = r.imageSize && r.imageSize.width ? r.imageSize : { width: origin.x + region.width, height: origin.y + region.height }
    var rules = {
      quantInverted: r.inverted === true || r.quantInverted === true,
      white: white,
      collapseColour: r.collapseRgb !== false && r.collapseColour !== false,
      minimumPixels: typeof r.minimumPixels === 'number' ? r.minimumPixels : 0
    }
    var out
    try { out = REF().recomputeQuantRegion(refRegion(region), origin, imageSize, { geometry: { corners: corners } }, rules) } catch { return null }
    return { pixelCount: out.pixelCount, rawIntegratedDensity: out.rawIntegratedDensity, meanPerPixel: out.meanPerPixel, nonFiniteCount: out.nonFiniteCount }
  }
  // `Matches` or `Differs by <x> %` (relative to the stored value; within 1e-6 relative or 1e-9 absolute is a match)
  // Prompt 300: the match itself is the reference's measurementVerdict (relative difference below 1e-9, as the Node test), so the viewer and the reference agree
  function compareValue(stored, recomputed) {
    if (stored === null && recomputed === null) return { matches: true, text: 'Matches' }
    if (typeof stored !== 'number' || typeof recomputed !== 'number') return { matches: false, text: 'Not comparable' }
    var diff = Math.abs(recomputed - stored)
    if (REF().measurementVerdict(stored, recomputed).matches) return { matches: true, text: 'Matches' }
    var pct = stored === 0 ? 100 : (diff / Math.abs(stored)) * 100
    return { matches: false, text: 'Differs by ' + (pct >= 0.01 ? Number(pct.toPrecision(3)) : pct.toExponential(1)) + ' %' }
  }

  root.OpenBlotRebuild = {
    regionFromBytes: regionFromBytes,
    regionStats: regionStats,
    percentiles: percentiles,
    cropSamples: cropSamples,
    displayTransfer: displayTransfer,
    displayToRgba: displayToRgba,
    applyTint: applyTint,
    stepOf: stepOf,
    rebuildPanel: rebuildPanel,
    comparePanels: comparePanels,
    clippingOverlay: clippingOverlay,
    CLIP_COLOURS: CLIP,
    cornersOf: cornersOf,
    pointInPolygon: pointInPolygon,
    recomputeRegion: recomputeRegion,
    compareValue: compareValue
  }
})(typeof globalThis !== 'undefined' ? globalThis : this)
