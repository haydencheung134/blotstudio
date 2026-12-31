// Prompt 231 (spec 10D AI-12) - Settings > AI assistants: what the renderer and main exchange. Pure types.
export interface AiAssistantInfo {
  packaged: boolean // the installed app (true) or a development run (false)
  configPath: string // Claude Desktop's configuration file the `Add to Claude Desktop` button would change
  addEnabled: boolean // packaged, or the test override file is set
  configurationJson: string // the JSON entry `Copy configuration` copies
  command: string // the `claude mcp add ...` line `Copy command` copies
  targets: AiTargetInfo[] // every app `Add to <app>` can set up, in AI_TARGETS order
  codexCommand: string // the `codex mcp add ...` line `Copy Codex command` copies
}

export interface AiLogLine {
  time: string // as logged: ISO UTC
  tool: string
  outcome: string // `ok` or a refusal code
  bytes: number
  library: string
}

// the apps `Add to <app>` can set up. Codex's config.toml is also read by the ChatGPT desktop app; Claude Desktop's JSON (`Copy configuration`) also suits Windsurf, LM Studio and others
export type AiTarget = 'claude' | 'codex' | 'copilot' | 'cursor' | 'gemini'
export const AI_TARGETS: ReadonlyArray<{ id: AiTarget; label: string; name: string }> = [
  { id: 'claude', label: 'Claude Desktop', name: 'Claude Desktop' },
  { id: 'codex', label: 'Codex and ChatGPT', name: 'Codex (and the ChatGPT desktop app)' },
  { id: 'copilot', label: 'GitHub Copilot', name: 'GitHub Copilot (VS Code and Copilot CLI)' },
  { id: 'cursor', label: 'Cursor', name: 'Cursor' },
  { id: 'gemini', label: 'Gemini CLI', name: 'Gemini CLI' }
]
export interface AiTargetInfo {
  id: AiTarget
  path: string // the settings file `Add to <app>` would change
  addEnabled: boolean // packaged, or that app's test override file is set
}

export type AiCopyWhat = 'configuration' | 'command' | 'codexCommand'

export interface AiAddResult {
  ok: boolean
  message: string
  backupPath?: string
}

export interface AiAssistantApi {
  info(): Promise<AiAssistantInfo>
  copy(what: AiCopyWhat): Promise<string> // the text now on the clipboard
  addTo(target: AiTarget): Promise<AiAddResult> // adds ONLY BlotStudio's entry to that app's settings file (a backup is kept first)
  readLog(): Promise<AiLogLine[]> // the last 200 lines, newest first
  openLogFolder(): Promise<void>
  // Prompt 234 (AI-21) - the figure pictures the app saves for the assistant (in <userData>/ai-figure-pictures, never in the library)
  figurePicturesOn(): Promise<boolean> // access on, `Figures and charts` ticked, a library (not a review package) open
  figureFingerprint(figureId: string): Promise<string | null> // the current fingerprint of the stored rows the figure's drawing depends on; null = no such live figure
  figurePictureCurrent(figureId: string): Promise<boolean> // a saved picture exists and its fingerprint is the current one
  // Prompt 263 (FL-3): `large` is the same drawing at up to 4096 px long edge (region zoom); saved beside the 1568 px one
  saveFigurePicture(figureId: string, fingerprint: string, png: ArrayBuffer, width: number, height: number, scale: number, large?: AiLargeFigurePicture): Promise<AiFigureSaveOutcome>
  figuresForPictures(): Promise<string[]> // every live figure of the open library (Prepare all figures now), in the app's order
  sweepFigurePictures(): Promise<string[]> // removes the files of deleted / binned figures; returns the figures whose saved picture is no longer current
  logFigurePictureFailure(message: string): Promise<void> // to the main log only (never shown to the user)
}

// saved; the figure changed while it was drawn (not saved: drawn again later); pictures are off; the figure is gone
export type AiFigureSaveOutcome = 'saved' | 'changed' | 'off' | 'gone'

// AI-21 DEFAULTS: drawn about 3 s after a figure's last edit, at a long edge of at most 1568 px, a small figure never enlarged past 2 x
export const AI_FIGURE_QUIET_MS = 3000
export const AI_FIGURE_MAX_EDGE = 1568
export const AI_FIGURE_MAX_SCALE = 2
// Prompt 263 (FL-3, DEFAULT 4096 px): the large picture `view_figure` region zooms into; at most 6 output px per figure unit (the crops are drawn from the full source)
export const AI_FIGURE_LARGE_EDGE = 4096
export const AI_FIGURE_LARGE_MAX_SCALE = 6
export interface AiLargeFigurePicture {
  png: ArrayBuffer
  width: number
  height: number
  scale: number
}

// `Prepare all figures now`: the progress line under the button
export interface AiPrepareProgress {
  running: boolean
  done: number
  total: number
  stopped: boolean
}
export function prepareProgressText(p: AiPrepareProgress | null): string | null {
  if (!p) return null
  if (p.running) return `Preparing figures: ${p.done} of ${p.total}`
  if (p.stopped) return `Stopped: ${p.done} of ${p.total} figures prepared.`
  return p.total === 0 ? 'There are no figures to prepare.' : `Figures prepared: ${p.done} of ${p.total}.`
}

// Prompt 233 (AI-20) - Settings > AI assistants > What they can see: the switches, in the order they are shown (the keys are settings.json `aiAllow`'s). Prompt 234 adds the fifth.
export const AI_ALLOW_CHOICES: ReadonlyArray<{ key: 'images' | 'original' | 'overlays' | 'profiles' | 'figures'; label: string; note?: string }> = [
  { key: 'images', label: 'Images, as you see them' },
  { key: 'original', label: 'Original image data', note: 'Without your display settings' },
  { key: 'overlays', label: 'Crops, size marks and regions' },
  { key: 'profiles', label: 'Quantification profiles' },
  { key: 'figures', label: 'Figures and charts', note: 'A picture is saved each time a figure changes' }
]

// Prompt 233 (AI-20), ST-11 (Prompt 343) - the three steps of `Connect`, the example question and the Claude Code line
export const AI_CONNECT_EXAMPLE = 'Summarise the blots in my latest folder.'
export const AI_CONNECT_STEPS: readonly string[] = ['Access is on', 'Add BlotStudio to your AI app', `Quit and reopen that app, then ask it: “${AI_CONNECT_EXAMPLE}”`]
export const AI_CONNECT_CLAUDE_CODE = 'Claude Code: press Copy command and paste it in a terminal.'
// Codex and the ChatGPT desktop app share Codex's config.toml; ChatGPT on the web cannot start a program on this computer
export const AI_CONNECT_CODEX = 'Codex CLI: paste the copied command in a terminal.'
export const AI_CONNECT_CHATGPT_WEB = 'ChatGPT on the web cannot use BlotStudio; the desktop app can.'

// `Last used by an assistant: <this>` from the call log's newest line (ISO UTC time), or `Not used yet`
export function lastUsedText(time: string | null, now: number): string {
  const at = time === null ? NaN : Date.parse(time)
  if (!Number.isFinite(at)) return 'Not used yet'
  const seconds = Math.max(0, Math.round((now - at) / 1000))
  let ago: string
  if (seconds < 10) ago = 'just now'
  else if (seconds < 60) ago = `${seconds} s ago`
  else if (seconds < 3600) ago = `${Math.floor(seconds / 60)} min ago`
  else if (seconds < 86400) ago = `${Math.floor(seconds / 3600)} h ago`
  else ago = `${Math.floor(seconds / 86400)} d ago`
  return `Last used by an assistant: ${ago}`
}
