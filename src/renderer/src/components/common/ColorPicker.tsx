import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { COMMON_COLORS, MONO_SCALE, hexToHue, hexToRgb, hslToHex, normaliseHex, rgbToHex } from '../../../../shared/colorPalette'
import { recordRecentColor, useRecentColors } from '../../state/recentColors'
import './ColorPicker.css'

// §3.3.1 (rev 203) — THE colour picker: every colour-selection control in the app (text, border, shape/fill, trend
// shape colours) opens this one popover. Rows: (a) common colours (a pastel rainbow, 12), (b) a monochrome scale (10),
// (c) recent colours (the last 12 COMMITTED, shared by every picker and persisted app-wide), (d) a compact custom
// editor: one row with a hex field and three small R/G/B inputs, over a thin hue strip.
//
// Choosing a colour calls `onCommit` exactly like the native pickers it replaces did (same callers, same undo step, same
// lock rules): the caller decides what the colour applies to. The recent list is recorded on commit, never on hover.
export interface ColorPickerTriggerProps {
  // A callback ref (the picker tracks its trigger element in state, so it can anchor the popover to it).
  ref: (element: HTMLButtonElement | null) => void
  onClick: () => void
  disabled: boolean
  color: string
  open: boolean
}

interface ColorPickerProps {
  // null = no single current colour (a mixed selection, or `No fill`): any chosen colour is then applied, even black.
  value: string | null
  onCommit: (color: string) => void
  // §10.7.10 — an optional first entry that clears the colour (the cell Fill colour's `No fill`). `noneLabel` is its text.
  onCommitNone?: () => void
  noneLabel?: string
  ariaLabel: string
  disabled?: boolean
  className?: string
  // Replaces the default swatch button (e.g. the toolbar's `A` with a colour bar).
  renderTrigger?: (props: ColorPickerTriggerProps) => ReactNode
}

const POPOVER_WIDTH = 214

function ColorPicker({ value, onCommit, onCommitNone, noneLabel = 'No fill', ariaLabel, disabled = false, className, renderTrigger }: ColorPickerProps): JSX.Element {
  const [triggerEl, setTriggerEl] = useState<HTMLButtonElement | null>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const recent = useRecentColors()
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)
  const currentOrNull = value === null ? null : normaliseHex(value)
  // What the editor shows and the trigger paints when there is no single colour.
  const current = currentOrNull ?? '#000000'
  const [hexText, setHexText] = useState(current)
  const [rgbText, setRgbText] = useState(() => hexToRgb(current))
  const [hue, setHue] = useState(hexToHue(current))

  const syncEditor = (color: string): void => {
    setHexText(color)
    setRgbText(hexToRgb(color))
    setHue(hexToHue(color))
  }

  const toggle = (): void => {
    if (disabled) return
    if (!open) syncEditor(current)
    setOpen((v) => !v)
  }

  // Anchor below the trigger (flipped above, and kept inside the window, when there is no room).
  useLayoutEffect(() => {
    if (!open) return
    const popover = popoverRef.current
    if (!triggerEl || !popover) return
    const rect = triggerEl.getBoundingClientRect()
    const height = popover.offsetHeight
    const left = Math.max(6, Math.min(rect.left, window.innerWidth - POPOVER_WIDTH - 6))
    const below = rect.bottom + 4
    const top = below + height > window.innerHeight - 6 ? Math.max(6, rect.top - height - 4) : below
    setPosition({ left, top })
  }, [open, triggerEl])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as Node
      if (popoverRef.current?.contains(target) || triggerEl?.contains(target)) return
      setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      setOpen(false)
      triggerEl?.focus()
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [open, triggerEl])

  const commit = (color: string, close: boolean): void => {
    const hex = normaliseHex(color)
    if (!hex) return
    if (hex !== currentOrNull) onCommit(hex) // re-choosing the one colour already in effect applies nothing; a mixed selection (null) always applies
    recordRecentColor(hex) // COMMITTED colours only
    syncEditor(hex)
    if (close) setOpen(false)
  }

  const swatch = (color: string): JSX.Element => (
    <button
      key={color}
      type="button"
      className={`bs-btn-bare bs-colour-picker__swatch${color === currentOrNull ? ' bs-colour-picker__swatch--current' : ''}`}
      style={{ background: color }}
      title={color}
      aria-label={color}
      onClick={() => commit(color, true)}
    />
  )

  const trigger = renderTrigger ? (
    renderTrigger({ ref: setTriggerEl, onClick: toggle, disabled, color: current, open })
  ) : (
    <button
      ref={setTriggerEl}
      type="button"
      className="bs-btn-bare bs-colour-picker__trigger"
      disabled={disabled}
      aria-label={ariaLabel}
      title={ariaLabel}
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={toggle}
    >
      <span className="bs-colour-picker__trigger-swatch" style={{ background: current }} />
    </button>
  )

  return (
    <span className={`bs-colour-picker${className ? ` ${className}` : ''}`}>
      {trigger}
      {open &&
        createPortal(
          <div
            ref={popoverRef}
            className="bs-colour-picker__popover"
            role="dialog"
            aria-label={ariaLabel}
            // Pressing a swatch must not move focus out of a text field the colour is being applied to (a highlighted range in a
            // cell's text editor would otherwise be lost to the blur). The hex / RGB / hue inputs keep their normal focus.
            onMouseDown={(event) => {
              if (!(event.target instanceof HTMLInputElement)) event.preventDefault()
            }}
            style={{ left: position?.left ?? -9999, top: position?.top ?? -9999, width: POPOVER_WIDTH }}
          >
            {onCommitNone && (
              <button
                type="button"
                className={`bs-btn-bare bs-colour-picker__none${value === null ? ' bs-colour-picker__none--current' : ''}`}
                onClick={() => {
                  onCommitNone()
                  setOpen(false)
                }}
              >
                <span className="bs-colour-picker__none-swatch" aria-hidden="true" />
                {noneLabel}
              </button>
            )}
            <div className="bs-colour-picker__label">Common</div>
            <div className="bs-colour-picker__grid bs-colour-picker__grid--12">{COMMON_COLORS.map(swatch)}</div>
            <div className="bs-colour-picker__label">Greys</div>
            <div className="bs-colour-picker__grid bs-colour-picker__grid--10">{MONO_SCALE.map(swatch)}</div>
            <div className="bs-colour-picker__label">Recent</div>
            {recent.length > 0 ? (
              <div className="bs-colour-picker__grid bs-colour-picker__grid--12">{recent.map(swatch)}</div>
            ) : (
              <div className="bs-colour-picker__empty">Colours you choose appear here.</div>
            )}
            <div className="bs-colour-picker__label">Custom</div>
            <div className="bs-colour-picker__editor">
              <input
                className="bs-colour-picker__hex"
                value={hexText}
                spellCheck={false}
                aria-label="Hex colour"
                onChange={(event) => setHexText(event.target.value)}
                onBlur={() => {
                  const hex = normaliseHex(hexText)
                  if (hex) commit(hex, false)
                  else setHexText(current)
                }}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter') return
                  const hex = normaliseHex(hexText)
                  if (hex) commit(hex, true)
                }}
              />
              {(['r', 'g', 'b'] as const).map((channel) => (
                <input
                  key={channel}
                  className="bs-colour-picker__rgb"
                  type="number"
                  min={0}
                  max={255}
                  value={rgbText[channel]}
                  aria-label={`${channel.toUpperCase()} (0-255)`}
                  onChange={(event) => setRgbText((previous) => ({ ...previous, [channel]: Number(event.target.value) }))}
                  onBlur={() => commit(rgbToHex(rgbText.r, rgbText.g, rgbText.b), false)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') commit(rgbToHex(rgbText.r, rgbText.g, rgbText.b), true)
                  }}
                />
              ))}
            </div>
            <input
              className="bs-colour-picker__hue"
              type="range"
              min={0}
              max={360}
              value={hue}
              aria-label="Hue"
              onChange={(event) => {
                const next = Number(event.target.value)
                setHue(next)
                const preview = hslToHex(next, 85, 55)
                setHexText(preview)
                setRgbText(hexToRgb(preview))
              }}
              onPointerUp={() => commit(hslToHex(hue, 85, 55), false)}
              onKeyUp={() => commit(hslToHex(hue, 85, 55), false)}
            />
          </div>,
          document.body
        )}
    </span>
  )
}

export default ColorPicker
