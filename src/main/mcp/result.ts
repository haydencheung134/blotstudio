// Prompt 229 (spec 10D AI-4, AI-5, AI-11) - the ONE result builder every tool uses:
//  - every result names its library (`library.name`);
//  - text written by people (names, notes, tags, file and folder names, cell text) is wrapped as `{ userText }` (AI-5);
//  - lists come in pages of 50 with an opaque cursor (AI-11);
//  - no absolute path, no private column, no pixels: the tools select named columns only, and nothing here adds a path.
import { MSG_BAD_CURSOR, Refusal, USER_TEXT_SENTENCE } from './messages'

export const PAGE_SIZE = 50

export interface UserText {
  userText: string
}

export function userText(value: string): UserText
export function userText(value: string | null | undefined): UserText | null
export function userText(value: string | null | undefined): UserText | null {
  return value === null || value === undefined ? null : { userText: String(value) }
}

export function describeTool(text: string): string {
  return `${text} ${USER_TEXT_SENTENCE}`
}

// Prompt 232 (AI-17): a picture tool's result also holds PNG pictures, each right after its own caption text
export type ResultContent = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: 'image/png' }

export interface ToolResult {
  [key: string]: unknown
  content: ResultContent[]
  isError?: boolean
}

export function okResult(libraryName: string, body: Record<string, unknown>): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify({ library: { name: userText(libraryName) }, ...body }) }] }
}

export function errorResult(message: string): ToolResult {
  return { content: [{ type: 'text', text: message }], isError: true }
}

// ---- the opaque cursor: which tool and which request it belongs to, and where the next page starts ----
interface CursorBody {
  v: 1
  t: string
  k: string
  o: number
}

export function encodeCursor(tool: string, key: string, offset: number): string {
  const body: CursorBody = { v: 1, t: tool, k: key, o: offset }
  return Buffer.from(JSON.stringify(body), 'utf8').toString('base64url')
}

export function decodeCursor(tool: string, key: string, cursor: unknown): number {
  if (cursor === undefined || cursor === null || cursor === '') return 0
  if (typeof cursor !== 'string' || cursor.length > 2000) throw new Refusal('bad-cursor', MSG_BAD_CURSOR)
  try {
    const body = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as Partial<CursorBody>
    if (body.v === 1 && body.t === tool && body.k === key && Number.isInteger(body.o) && (body.o as number) >= 0) return body.o as number
  } catch {
    // falls through to the refusal
  }
  throw new Refusal('bad-cursor', MSG_BAD_CURSOR)
}

export interface Page<T> {
  items: T[]
  total: number
  nextCursor: string | null
}

export function pageOf<T>(all: readonly T[], tool: string, key: string, offset: number): Page<T> {
  const items = all.slice(offset, offset + PAGE_SIZE)
  const next = offset + PAGE_SIZE < all.length ? encodeCursor(tool, key, offset + PAGE_SIZE) : null
  return { items, total: all.length, nextCursor: next }
}

// ---- Prompt 232 (spec 10D AI-17): pictures. The JSON body comes first (with every caption, its names as userText); then, per picture, a plain caption line
// (no user text in it) and the PNG. At most MAX_PICTURES pictures per result: any more are left out and the body says so (a structural cap).
export const PICTURE_CAP = 4

export interface ResultPicture {
  png: Buffer
  caption: string
}

export function pictureResult(libraryName: string, body: Record<string, unknown>, pictures: readonly ResultPicture[]): ToolResult {
  const shown = pictures.slice(0, PICTURE_CAP)
  const full = pictures.length > PICTURE_CAP ? { ...body, picturesLeftOut: pictures.length - PICTURE_CAP, note: `At most ${PICTURE_CAP} pictures per answer; ask again for the rest.` } : body
  const content: ResultContent[] = [{ type: 'text', text: JSON.stringify({ library: { name: userText(libraryName) }, ...full }) }]
  for (const p of shown) {
    content.push({ type: 'text', text: p.caption })
    content.push({ type: 'image', data: p.png.toString('base64'), mimeType: 'image/png' })
  }
  return { content }
}

// the AI-9 log size of a result: its text and the PNG bytes (base64 length), never its contents
export function resultBytes(result: ToolResult): number {
  let n = 0
  for (const c of result.content) n += c.type === 'text' ? Buffer.byteLength(c.text, 'utf8') : c.data.length
  return n
}
