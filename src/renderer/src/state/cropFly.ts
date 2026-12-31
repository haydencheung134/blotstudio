import { rectangleCorners, toRectangleShape } from '../../../shared/cropGeometry'
import type { AnnotationGeometry, AnnotationTool, RectangleGeometry, RectilinearCropGeometry } from '../../../shared/annotationTypes'
import { durationMs, effectiveMotion } from './motion'

// AS-3 (Prompt 338, spec Rev 354): a crop the user has just drawn and saved lifts off the image and lands in the Inspector's `Crop` section, where that crop now is. It runs
// after the save, is a picture only (fixed, no input) and is removed at the end or by the next one. Nothing flies when the section is not on show (the pane or the section is
// closed, or another tab is open), or with Motion Reduced or Off.
const CARD_WAIT_MS = 1500 // the section is drawn when the saved crop has been read back
const MAX_PICTURE_PX = 1200
let flying: { el: HTMLElement; timer: number } | null = null
let asked = 0

function land(): void {
  if (!flying) return
  window.clearTimeout(flying.timer)
  flying.el.remove()
  flying = null
}

// the part of the section the user can see, or null
function landingPlace(cropId: string): DOMRect | null {
  const section = document.querySelector(`[data-crop-section="${CSS.escape(cropId)}"]`)?.closest('.bs-crop-card-section')
  const pane = section?.closest('.bs-inspector-stack')
  if (!section || !pane) return null
  const box = section.getBoundingClientRect()
  const view = pane.getBoundingClientRect()
  const top = Math.max(box.top, view.top)
  const bottom = Math.min(box.bottom, view.bottom)
  return box.width > 0 && bottom - top >= 20 ? new DOMRect(box.left, top, box.width, bottom - top) : null
}

function fly(image: HTMLCanvasElement, imageWidth: number, crop: RectangleGeometry, target: DOMRect): void {
  const on = image.getBoundingClientRect()
  const scale = on.width / imageWidth // CSS px per image px
  const width = crop.width * scale
  const height = crop.height * scale
  if (!(width >= 1 && height >= 1)) return
  const corners = rectangleCorners(crop)
  const centre = { x: on.left + (scale * (corners[0].x + corners[2].x)) / 2, y: on.top + (scale * (corners[0].y + corners[2].y)) / 2 }
  // the crop as saved (straight), cut from the picture on the screen
  const cut = Math.min(1, MAX_PICTURE_PX / Math.max(width, height))
  const picture = document.createElement('canvas')
  picture.width = Math.max(1, Math.round(width * cut))
  picture.height = Math.max(1, Math.round(height * cut))
  const ctx = picture.getContext('2d')
  if (!ctx) return
  ctx.scale(picture.width / width, picture.height / height)
  ctx.translate(width / 2, height / 2)
  ctx.rotate((-crop.rotationDeg * Math.PI) / 180)
  ctx.drawImage(image, on.left - centre.x, on.top - centre.y, on.width, on.height)
  land()
  const el = document.createElement('div')
  el.className = 'bs-crop-fly'
  el.setAttribute('aria-hidden', 'true')
  el.append(picture)
  // the picture keeps its shape and fits the top of the section
  const fit = Math.min((target.width - 16) / width, Math.min(72, target.height) / height, 1)
  const end = { x: target.left + target.width / 2, y: target.top + (height * fit) / 2 }
  const at = (x: number, y: number, turn: number, size: number): string => `translate(${x - width / 2}px, ${y - height / 2}px) rotate(${turn}deg) scale(${size})`
  const turn = ((((crop.rotationDeg + 180) % 360) + 360) % 360) - 180
  el.style.width = `${width}px`
  el.style.height = `${height}px`
  el.style.setProperty('--bs-fly-from', at(centre.x, centre.y, turn, 1))
  el.style.setProperty('--bs-fly-lift', at(centre.x, centre.y - 6, turn, 1.02))
  el.style.setProperty('--bs-fly-to', at(end.x, end.y, 0, fit))
  document.body.append(el)
  flying = { el, timer: window.setTimeout(land, durationMs('--bs-dur-crop') + 40) }
}

export function flySavedCrop(cropId: string, tool: AnnotationTool, geometry: AnnotationGeometry, image: HTMLCanvasElement | null, imageWidth: number): void {
  if (!image || effectiveMotion() !== 'full') return
  const crop = tool === 'rectangle' ? (geometry as RectangleGeometry) : toRectangleShape(geometry as RectilinearCropGeometry)
  const mine = ++asked
  const until = performance.now() + CARD_WAIT_MS
  const look = (): void => {
    if (mine !== asked || !image.isConnected || image.offsetParent === null || image.closest('[inert]')) return
    const target = landingPlace(cropId)
    if (target) fly(image, imageWidth, crop, target)
    else if (performance.now() < until) requestAnimationFrame(look)
  }
  look()
}
