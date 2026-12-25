import { useEffect, useState } from 'react'

// The app version, read from the main process at run time (never typed in).
export function useAppVersion(): string {
  const [version, setVersion] = useState('')
  useEffect(() => {
    let alive = true
    void window.api.appInfo.version().then((v) => { if (alive) setVersion(v) }).catch(() => undefined)
    return () => { alive = false }
  }, [])
  return version
}
