// BG-1 / BG-2 (Prompt 268): the live `Figure background` setting (Settings > Export), read at the moment a figure PNG is made. TIFF is always white (no alpha).
import { normalizeFigureBackground, type FigureBackground } from '../../../../shared/appSettingsTypes'

export async function readFigureBackground(): Promise<FigureBackground> {
  try {
    return normalizeFigureBackground((await window.api.fileNav.readSettings()).figureBackground)
  } catch {
    return 'transparent'
  }
}
