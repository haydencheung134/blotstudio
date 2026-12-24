import { normalizeFigureEditorBackground, type FigureEditorBackground } from '../../../shared/appSettingsTypes'

// K-4 (Prompt 285, spec Rev 330): Settings > Appearance `Figure editor background`. Written as `data-figure-editor-bg` on <html> (`classic` / `themed`);
// FigureGridCanvas.css paints the editor's surround from it (classic: the panel colour, white in the light themes, as before Prompt 277; themed: the theme's
// page grey, `canvas-surround`). A localStorage mirror applies it before the first paint, as the theme and Motion do. Figures and exports never read it.
const MIRROR_KEY = 'bs-figure-editor-bg'

export function applyFigureEditorBackground(raw: unknown): FigureEditorBackground {
  const value = normalizeFigureEditorBackground(raw)
  document.documentElement.dataset.figureEditorBg = value
  try {
    localStorage.setItem(MIRROR_KEY, value)
  } catch {
    // storage unavailable: the next start paints the default first, then the saved setting
  }
  return value
}

// before React renders: the mirrored setting, synchronously
export function applyMirroredFigureEditorBackground(): void {
  let raw: unknown
  try {
    raw = localStorage.getItem(MIRROR_KEY)
  } catch {
    raw = null
  }
  applyFigureEditorBackground(raw)
}

// after the window opens: the saved setting is the truth
export function loadSavedFigureEditorBackground(): void {
  void window.api.fileNav
    .readSettings()
    .then((settings) => applyFigureEditorBackground(settings.figureEditorBackground))
    .catch(() => undefined)
}
