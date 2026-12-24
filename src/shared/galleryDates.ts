// §10A.4 - date expressions for the before: / after: operators. Pure.

export interface DateExpression {
  // The instant the expression starts at, in local time (start of the day / month / year, or now minus the span for `last N ...`).
  start: Date
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

// Returns null when the text is not a date expression.
export function parseDateExpression(raw: string, now: Date): DateExpression | null {
  const text = raw.trim().toLowerCase()
  let m = /^(\d{4})-(\d{1,2})$/.exec(text)
  if (m) {
    const month = Number(m[2])
    return month >= 1 && month <= 12 ? { start: new Date(Number(m[1]), month - 1, 1) } : null
  }
  m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text)
  if (m) {
    const y = Number(m[1])
    const mo = Number(m[2])
    const d = Number(m[3])
    const date = new Date(y, mo - 1, d)
    return date.getFullYear() === y && date.getMonth() === mo - 1 && date.getDate() === d ? { start: date } : null
  }
  m = /^(\d{4})$/.exec(text)
  if (m) return { start: new Date(Number(m[1]), 0, 1) }
  if (text === 'today') return { start: startOfDay(now) }
  if (text === 'yesterday') return { start: new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1) }
  m = /^last\s+(?:(\d+)\s+)?(day|week|month|year)s?$/.exec(text)
  if (m) {
    const n = m[1] === undefined ? 1 : Number(m[1])
    if (!Number.isFinite(n) || n < 1 || n > 1000) return null
    const unit = m[2]
    if (m[1] === undefined && unit !== 'day') {
      // `last month` / `last year` = the previous calendar month / year; `last week` = the previous 7 days
      if (unit === 'month') return { start: new Date(now.getFullYear(), now.getMonth() - 1, 1) }
      if (unit === 'year') return { start: new Date(now.getFullYear() - 1, 0, 1) }
      return { start: new Date(now.getTime() - 7 * 86400000) }
    }
    if (unit === 'day') return { start: new Date(now.getTime() - n * 86400000) }
    if (unit === 'week') return { start: new Date(now.getTime() - n * 7 * 86400000) }
    if (unit === 'month') return { start: new Date(now.getFullYear(), now.getMonth() - n, now.getDate(), now.getHours(), now.getMinutes()) }
    return { start: new Date(now.getFullYear() - n, now.getMonth(), now.getDate(), now.getHours(), now.getMinutes()) }
  }
  return null
}

// Every date the Gallery shows is yyyy-mm-dd (local time); a bad / empty value gives ''.
export function formatGalleryDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
