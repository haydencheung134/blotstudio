// Prompt 150 (DP-12) - the PAGE side of scripts/bench-display-preview.ts: runs inside a hidden Electron window (a real Chromium canvas), bundled by esbuild. It mirrors, step by
// step, what ImageCanvas / useChannelComposite do per frame - the OLD path (allocate, per-pixel function, new ImageData, resize + redraw) and the NEW path (kept buffer, packed
// table, no resize, a drag-sized picture) - so the cost of every step is a number. Nothing here is imported by the app.
import { applyDisplayLUT, buildDisplayLUT, type DisplayParams } from '../../src/shared/displayModel'
import { buildFineLut, downsampleNative, packTable, previewSize, renderDisplay, renderDisplayFine } from '../../src/shared/displayRender'
import { compositeChannelLayers, type ChannelLayer } from '../../src/shared/channelBlend'
import type { PixelFormat } from '../../src/shared/floatWindow'

type Samples = Uint8Array | Uint16Array | Float32Array
const now = (): number => performance.now()
function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b)
  return Math.round(s[Math.floor(s.length / 2)] * 100) / 100
}
function time(fn: () => void, runs = 5): number {
  fn()
  const t: number[] = []
  for (let i = 0; i < runs; i++) {
    const a = now()
    fn()
    t.push(now() - a)
  }
  return median(t)
}
function makeSamples(format: PixelFormat, n: number): { data: Samples; params: DisplayParams } {
  let seed = 12345
  const rnd = (): number => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296)
  if (format === 'uchar') {
    const d = new Uint8Array(n)
    for (let i = 0; i < n; i++) d[i] = Math.floor(rnd() * 90 + (i % 97 === 0 ? 160 : 0))
    return { data: d, params: { min: 20, max: 160, gamma: 1.2, inverted: false } }
  }
  if (format === 'ushort') {
    const d = new Uint16Array(n)
    for (let i = 0; i < n; i++) d[i] = Math.floor(rnd() * 20000 + (i % 97 === 0 ? 30000 : 0))
    return { data: d, params: { min: 3000, max: 30000, gamma: 1.2, inverted: false } }
  }
  const d = new Float32Array(n)
  for (let i = 0; i < n; i++) d[i] = rnd() * 3000 + (i % 97 === 0 ? 1000 : 0)
  return { data: d, params: { min: 300, max: 3000, gamma: 1.2, inverted: false } }
}
function dims(mp: number): { w: number; h: number } {
  const h = Math.round(Math.sqrt((mp * 1e6) / 1.4))
  return { w: Math.round(h * 1.4), h }
}

export async function runBench(sizes: number[], formats: PixelFormat[], paneW: number, paneH: number, dpr: number): Promise<unknown[]> {
  const results: unknown[] = []
  const visible = document.createElement('canvas')
  for (const mp of sizes) {
    const { w, h } = dims(mp)
    for (const format of formats) {
      const { data, params } = makeSamples(format, w * h)
      const destW = Math.min(w, Math.round(paneW * dpr))
      const destH = Math.round((destW * h) / w)
      // ---------------- OLD path, per frame, step by step
      const old: Record<string, number> = {}
      old.lutBuild = time(() => buildDisplayLUT(format, params))
      const lut = buildDisplayLUT(format, params)
      old.allocation = time(() => void new Uint8ClampedArray(w * h * 4))
      const rgbaOld = new Uint8ClampedArray(w * h * 4)
      old.lutPass = time(() => applyDisplayLUT(data, 1, lut, rgbaOld))
      const offOld = document.createElement('canvas')
      offOld.width = w
      offOld.height = h
      const octxOld = offOld.getContext('2d') as CanvasRenderingContext2D
      old.imageDataAndPut = time(() => octxOld.putImageData(new ImageData(rgbaOld, w, h), 0, 0))
      old.resizeAndRedraw = time(() => {
        visible.width = destW
        visible.height = destH
        const v = visible.getContext('2d') as CanvasRenderingContext2D
        v.drawImage(offOld, 0, 0, w, h, 0, 0, destW, destH)
      })
      const oldTotal = Math.round((old.lutBuild + old.allocation + old.lutPass + old.imageDataAndPut + old.resizeAndRedraw) * 100) / 100
      // ---------------- NEW path, per frame (a drag draws the reduced picture; the final frame is the full one with the same kept buffers)
      const nw: Record<string, number> = {}
      const kept = new Uint8ClampedArray(w * h * 4)
      const keptOff = document.createElement('canvas')
      keptOff.width = w
      keptOff.height = h
      const keptCtx = keptOff.getContext('2d') as CanvasRenderingContext2D
      const keptImage = new ImageData(kept, w, h)
      nw.lutBuild = old.lutBuild
      nw.packTable = lut.kind === 'exact' ? time(() => void packTable(lut.table)) : 0
      const packed = lut.kind === 'exact' ? packTable(lut.table) : null
      nw.fullLutPass = time(() => renderDisplay(data, 1, lut, kept, packed))
      nw.fullPut = time(() => keptCtx.putImageData(keptImage, 0, 0))
      const v2 = visible.getContext('2d') as CanvasRenderingContext2D
      nw.fullRedraw = time(() => {
        v2.clearRect(0, 0, destW, destH)
        v2.drawImage(keptOff, 0, 0, w, h, 0, 0, destW, destH)
      })
      const size = previewSize(w, h, destW, destH)
      const tDown = now()
      const small = downsampleNative(data, 1, w, h, size)
      nw.downsampleOncePerGesture = Math.round((now() - tDown) * 100) / 100
      const pw = size.width
      const ph = size.height
      const keptSmall = new Uint8ClampedArray(pw * ph * 4)
      const smallOff = document.createElement('canvas')
      smallOff.width = pw
      smallOff.height = ph
      const smallCtx = smallOff.getContext('2d') as CanvasRenderingContext2D
      const smallImage = new ImageData(keptSmall, pw, ph)
      const fine = lut.kind === 'thresholds' ? buildFineLut(lut, params.min, params.max) : null
      nw.fineTableBuild = fine ? time(() => void buildFineLut(lut as Extract<typeof lut, { kind: 'thresholds' }>, params.min, params.max)) : 0
      nw.dragLutPass = time(() => (fine ? renderDisplayFine(small, 1, fine, keptSmall) : renderDisplay(small, 1, lut, keptSmall, packed)))
      nw.dragPutAndRedraw = time(() => {
        smallCtx.putImageData(smallImage, 0, 0)
        v2.clearRect(0, 0, destW, destH)
        v2.drawImage(smallOff, 0, 0, pw, ph, 0, 0, destW, destH)
      })
      const dragFrame = Math.round((nw.lutBuild + nw.packTable + nw.fineTableBuild + nw.dragLutPass + nw.dragPutAndRedraw) * 100) / 100
      const fullFrame = Math.round((nw.lutBuild + nw.packTable + nw.fullLutPass + nw.fullPut + nw.fullRedraw) * 100) / 100
      // the final frame is PIXEL-IDENTICAL to the old full pass: the offscreen canvas AND the visible canvas (old path: resize + draw; new path: kept canvas, clear + draw)
      const visibleOld = (() => {
        visible.width = destW
        visible.height = destH
        const v = visible.getContext('2d') as CanvasRenderingContext2D
        v.drawImage(offOld, 0, 0, w, h, 0, 0, destW, destH)
        return v.getImageData(0, 0, destW, destH).data
      })()
      const visibleNew = (() => {
        v2.clearRect(0, 0, destW, destH)
        v2.drawImage(keptOff, 0, 0, w, h, 0, 0, destW, destH)
        return v2.getImageData(0, 0, destW, destH).data
      })()
      const equal = (x: Uint8ClampedArray, y: Uint8ClampedArray): boolean => {
        if (x.length !== y.length) return false
        for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false
        return true
      }
      const identical = equal(octxOld.getImageData(0, 0, w, h).data, keptCtx.getImageData(0, 0, w, h).data) && equal(visibleOld, visibleNew)
      results.push({ kind: 'lone', identical, megapixels: mp, format, old, oldFrameMs: oldTotal, new: nw, newDragFrameMs: dragFrame, newFullFrameMs: fullFrame, previewPixels: `${pw}x${ph}` })
    }
  }
  // ---------------- a 2-channel set composite (uchar members at each size)
  for (const mp of sizes) {
    const { w, h } = dims(mp)
    const a = makeSamples('ushort', w * h)
    const b = makeSamples('ushort', w * h)
    const lutA = buildDisplayLUT('ushort', a.params)
    const lutB = buildDisplayLUT('ushort', b.params)
    const layerOld = (data: Samples, lut: ReturnType<typeof buildDisplayLUT>, hex: string): ChannelLayer => {
      const rgba = new Uint8ClampedArray(w * h * 4)
      applyDisplayLUT(data, 1, lut, rgba)
      const src = document.createElement('canvas')
      src.width = w
      src.height = h
      ;(src.getContext('2d') as CanvasRenderingContext2D).putImageData(new ImageData(rgba, w, h), 0, 0)
      const off = document.createElement('canvas')
      off.width = w
      off.height = h
      const octx = off.getContext('2d') as CanvasRenderingContext2D
      octx.drawImage(src, 0, 0, w, h)
      return { pixels: octx.getImageData(0, 0, w, h).data, colorHex: hex }
    }
    const canvas = document.createElement('canvas')
    const decode = (url: string): Promise<void> =>
      new Promise((resolve) => {
        const img = new Image()
        img.onload = () => resolve()
        img.src = url
      })
    const oldFrame = async (): Promise<number> => {
      const t = now()
      const layers = [layerOld(a.data, lutA, '#ff0000'), layerOld(b.data, lutB, '#00ff00')]
      const composite = compositeChannelLayers(layers, w * h)
      canvas.width = w
      canvas.height = h
      ;(canvas.getContext('2d') as CanvasRenderingContext2D).putImageData(new ImageData(new Uint8ClampedArray(composite), w, h), 0, 0)
      await decode(canvas.toDataURL('image/png'))
      return now() - t
    }
    await oldFrame()
    const times: number[] = []
    for (let i = 0; i < 3; i++) times.push(await oldFrame())
    // new: only the edited layer is rebuilt (kept buffer, packed table), the other layer's pixels are reused, the blend writes into a kept canvas, no PNG
    const reuseB = layerOld(b.data, lutB, '#00ff00')
    const keptA = new Uint8ClampedArray(w * h * 4)
    const packedA = lutA.kind === 'exact' ? packTable(lutA.table) : null
    const keptComposite = canvas
    const newFrame = (): number => {
      const t = now()
      renderDisplay(a.data, 1, lutA, keptA, packedA)
      const composite = compositeChannelLayers([{ pixels: keptA, colorHex: '#ff0000' }, reuseB], w * h)
      keptComposite.width = w
      keptComposite.height = h
      ;(keptComposite.getContext('2d') as CanvasRenderingContext2D).putImageData(new ImageData(composite as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0)
      return now() - t
    }
    newFrame()
    const t2: number[] = []
    for (let i = 0; i < 3; i++) t2.push(newFrame())
    // a drag frame: everything at the reduced grid (the members were reduced once for the gesture; the unedited layer is cached at that size)
    const size = previewSize(w, h, paneW * dpr, Math.round((paneW * dpr * h) / w))
    const sa = downsampleNative(a.data, 1, w, h, size)
    const sb = downsampleNative(b.data, 1, w, h, size)
    const reuseSmall = new Uint8ClampedArray(size.width * size.height * 4)
    renderDisplay(sb, 1, lutB, reuseSmall, lutB.kind === 'exact' ? packTable(lutB.table) : null)
    const keptSmallA = new Uint8ClampedArray(size.width * size.height * 4)
    const dragFrame = (): number => {
      const t = now()
      renderDisplay(sa, 1, lutA, keptSmallA, packedA)
      const composite = compositeChannelLayers([{ pixels: keptSmallA, colorHex: '#ff0000' }, { pixels: reuseSmall, colorHex: '#00ff00' }], size.width * size.height)
      if (keptComposite.width !== size.width) keptComposite.width = size.width
      if (keptComposite.height !== size.height) keptComposite.height = size.height
      ;(keptComposite.getContext('2d') as CanvasRenderingContext2D).putImageData(new ImageData(composite as Uint8ClampedArray<ArrayBuffer>, size.width, size.height), 0, 0)
      return now() - t
    }
    dragFrame()
    const t3: number[] = []
    for (let i = 0; i < 3; i++) t3.push(dragFrame())
    results.push({ kind: 'set2', megapixels: mp, format: 'ushort', oldFrameMs: median(times), newFullFrameMs: median(t2), newDragFrameMs: median(t3) })
  }
  return results
}
;(window as unknown as { runBench: typeof runBench }).runBench = runBench
