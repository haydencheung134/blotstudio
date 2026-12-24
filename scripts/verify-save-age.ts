// Prompt 195 (UI-42) - the save indicator's wording, pure (no browser): `Saved just now` under 10 s, `Saved 10 s ago` .. `Saved 50 s ago` (10 s steps) under a minute, `Saved N min ago` under an hour,
// then `Saved at HH:MM` (local time); the redraw cadence; the tooltip; and the store stamps a save only when its write succeeds.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-save-age.js
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { saveAgeText, saveAgeTickMs, saveTooltip } from '../src/shared/saveAge'

let failures = 0
function check(cond: boolean, label: string): void {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const T = new Date(2026, 11, 9, 14, 5, 0).getTime() // local 14:05:00
const at = (ms: number): string => saveAgeText(T, T + ms)
check(at(0) === 'Saved just now', 'at 0 s: Saved just now')
check(at(9900) === 'Saved just now', 'at 9.9 s: Saved just now')
check(at(10000) === 'Saved 10 s ago', 'at 10 s: Saved 10 s ago')
check(at(19999) === 'Saved 10 s ago', 'at 19.999 s: still Saved 10 s ago')
check(at(20000) === 'Saved 20 s ago', 'at 20 s: Saved 20 s ago')
check(at(25000) === 'Saved 20 s ago', 'at 25 s: rounded down to Saved 20 s ago')
check(at(30000) === 'Saved 30 s ago', 'at 30 s: Saved 30 s ago')
check(at(49999) === 'Saved 40 s ago', 'at 49.999 s: Saved 40 s ago')
check(at(50000) === 'Saved 50 s ago', 'at 50 s: Saved 50 s ago')
check(at(59000) === 'Saved 50 s ago', 'at 59 s: Saved 50 s ago')
check(at(59999) === 'Saved 50 s ago', 'at 59.999 s: still Saved 50 s ago')
check(at(60000) === 'Saved 1 min ago', 'at 60 s: Saved 1 min ago')
check(at(3 * 60000) === 'Saved 3 min ago', 'at 3 min: Saved 3 min ago')
check(at(59 * 60000) === 'Saved 59 min ago', 'at 59 min: Saved 59 min ago')
check(at(59 * 60000 + 59999) === 'Saved 59 min ago', 'at 59 min 59.9 s: Saved 59 min ago')
check(at(3600000) === 'Saved at 14:05', 'at 60 min: Saved at 14:05 (local clock of the save)')
check(at(5 * 3600000) === `Saved at ${String(new Date(T).getHours()).padStart(2, '0')}:05`, 'hours later: still the clock time of the save')
check(saveAgeText(T, T - 5000) === 'Saved just now', 'a clock that runs back never shows a negative time')

check(saveAgeTickMs(T, T + 5000) === 1000, 'redraw every second under a minute')
check(saveAgeTickMs(T, T + 59999) === 1000, 'redraw every second up to 59.9 s')
check(saveAgeTickMs(T, T + 60000) === 15000, 'redraw every 15 s from a minute')
check(saveAgeTickMs(T, T + 3599999) === 15000, 'redraw every 15 s up to 59 min 59 s')
check(saveAgeTickMs(T, T + 3600000) === null, 'no redraw once it shows the clock time')

const tip = saveTooltip(T)
check(tip.startsWith('Every change is saved the moment you make it. Last save: '), 'tooltip starts with the agreed sentence')
check(tip.includes(new Date(T).toLocaleString()), 'tooltip gives the local date and time of the save')

// the store: a save is stamped only when its write succeeds, and `Saving…` is still the in-flight count
const store = readFileSync(join('src', 'renderer', 'src', 'state', 'saveStatus.ts'), 'utf8')
check(/if \(succeeded\) lastSaveAt = Date\.now\(\)/.test(store), 'saveStatus stamps the last save only on success')
check(/export function useLastSaveAt/.test(store), 'saveStatus exposes the last save time')

console.log(failures === 0 ? 'verify-save-age: all checks passed' : `verify-save-age: ${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
