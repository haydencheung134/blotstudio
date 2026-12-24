// Auto-fit-name-column measurement: a single reused canvas 2D context, the standard technique
// for measuring a string's TRUE natural width regardless of the element it'd render in — unlike
// reading an element's own clientWidth/scrollWidth, this works whether the box is currently
// wider OR narrower than the text needs (scrollWidth only exceeds clientWidth once content
// actually overflows, so it can't tell you a stretched box's content is narrower than its box).
let measureCtx: CanvasRenderingContext2D | null = null

export function measureTextWidth(text: string, font: string): number {
  if (!measureCtx) {
    const canvas = document.createElement('canvas')
    measureCtx = canvas.getContext('2d')
  }
  if (!measureCtx) return 0
  measureCtx.font = font
  return measureCtx.measureText(text).width
}
