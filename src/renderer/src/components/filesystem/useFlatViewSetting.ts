// §7.1.11 (rev 227) - the remembered Spill switch of one browser. Read once from app settings (invalid / missing = off); a change is applied at once and
// written back merged with the OTHER browser's current value (the two switches are independent).
import { useCallback, useEffect, useState } from 'react'
import { normalizeFlatViews, withFlatView, type FlatViewBrowser } from '../../../../shared/flatViewSettings'

export function useFlatViewSetting(browser: FlatViewBrowser): [boolean, (on: boolean) => void] {
  const [flat, setFlatState] = useState(false)
  useEffect(() => {
    let cancelled = false
    void window.api.fileNav
      .readSettings()
      .then((settings) => {
        if (!cancelled) setFlatState(normalizeFlatViews(settings.flatViews)[browser])
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [browser])
  const setFlat = useCallback(
    (on: boolean) => {
      setFlatState(on)
      void window.api.fileNav
        .readSettings()
        .then((settings) => window.api.fileNav.writeSettings({ flatViews: withFlatView(normalizeFlatViews(settings.flatViews), browser, on) }))
        .catch(() => undefined)
    },
    [browser]
  )
  return [flat, setFlat]
}
