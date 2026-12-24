import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { antibodySummary, isEmptyAntibody, normaliseAntibody, type AntibodyField, type AntibodyRecord, type AntibodySuggestion } from '../../../../shared/antibodyTypes'
import { useViewOnly } from '../../state/viewOnly'
import type { AnnotationWithTags } from '../../../../shared/annotationTypes'
import InspectorSection from './InspectorSection'
import '../common/SuggestInput.css'
import './AntibodySection.css'

// Prompt 191 (AB-2, AB-3): the `Antibody` group of a crop's inspector. Four text fields; the antibody, product code and dilution fields offer up to 5 suggestions (this library's earlier
// entries, then the user's catalogue). Reuses SuggestInput's list look (`bs-suggest-list`) and its key rules (arrows move, Enter picks the highlighted row and otherwise commits, Escape
// closes the list); SuggestInput itself cannot be used because a pick here must fill the OTHER fields too, and its ranking is per word of one free-text value, not per record.
const SUGGEST_DELAY_MS = 120
const LIST_MARGIN_PX = 8 // the suggestion list keeps this much room from the window's edges (Prompt 194)

interface FieldProps {
  field: AntibodyField | 'supplier'
  label: string
  value: string
  antibody: string // the antibody field's current text (a dilution suggestion prefers the dilutions used with it)
  onValueChange: (value: string) => void
  onPick: (s: AntibodySuggestion) => void
  onCommit: () => void
  placeholder?: string
}

function SuggestionField({ field, label, value, antibody, onValueChange, onPick, onCommit, placeholder }: FieldProps): JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const [focused, setFocused] = useState(false)
  const [rows, setRows] = useState<AntibodySuggestion[]>([])
  const [highlight, setHighlight] = useState(-1)
  const [dismissed, setDismissed] = useState(false)
  const [anchor, setAnchor] = useState<{ left: number; top: number; width: number } | null>(null)
  const requestId = useRef(0)
  const suggestible = field !== 'supplier'

  // a new answer for the typed text; a late answer for older text is dropped
  useEffect(() => {
    if (!suggestible || !focused) return
    const mine = ++requestId.current
    const timer = window.setTimeout(() => {
      void window.api.annotations
        .antibodySuggest(field as AntibodyField, value, antibody)
        .then((found) => {
          if (requestId.current !== mine) return
          setRows(found)
          setHighlight(-1)
        })
        .catch(() => undefined)
    }, SUGGEST_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [suggestible, focused, field, value, antibody])
  useEffect(() => setDismissed(false), [value])

  const open = suggestible && focused && !dismissed && rows.length > 0 && value.trim() !== ''
  // Measures the DOM after every render while the list is open; the setState is guarded by an equality check, so it settles at once (the pattern SuggestInput uses).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    if (!open) return
    const rect = inputRef.current?.getBoundingClientRect()
    if (!rect) return
    // the list is as wide as its longest row (its width does not depend on where it sits), so it is moved left when it would run past the window's right edge (Prompt 194)
    const listWidth = listRef.current?.getBoundingClientRect().width ?? 0
    const left = Math.max(LIST_MARGIN_PX, Math.min(rect.left, window.innerWidth - listWidth - LIST_MARGIN_PX))
    if (!anchor || anchor.left !== left || anchor.top !== rect.bottom || anchor.width !== rect.width) setAnchor({ left, top: rect.bottom, width: rect.width })
  })

  const pick = useCallback(
    (s: AntibodySuggestion): void => {
      setRows([])
      setHighlight(-1)
      onPick(s)
    },
    [onPick]
  )

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (open && event.key === 'ArrowDown') {
      event.preventDefault()
      event.stopPropagation()
      setHighlight((h) => Math.min(rows.length - 1, h + 1))
    } else if (open && event.key === 'ArrowUp' && highlight >= 0) {
      event.preventDefault()
      event.stopPropagation()
      setHighlight((h) => h - 1)
    } else if (open && event.key === 'Enter' && highlight >= 0) {
      event.preventDefault()
      event.stopPropagation()
      pick(rows[highlight])
    } else if (open && event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      setDismissed(true)
      setHighlight(-1)
    } else if (event.key === 'Enter') {
      event.currentTarget.blur()
    }
  }

  return (
    <label className="bs-crop-field">
      <span className="bs-crop-field-label">{label}</span>
      <input
        ref={inputRef}
        className="bs-crop-field-input"
        value={value}
        placeholder={placeholder}
        autoComplete="off"
        role={suggestible ? 'combobox' : undefined}
        aria-expanded={suggestible ? open : undefined}
        aria-autocomplete={suggestible ? 'list' : undefined}
        onChange={(event) => onValueChange(event.currentTarget.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false)
          setHighlight(-1)
          onCommit()
        }}
        onKeyDown={onKeyDown}
      />
      {open &&
        anchor &&
        createPortal(
          <ul ref={listRef} className="bs-suggest-list bs-antibody-suggest-list" role="listbox" aria-label={`${label} suggestions`} style={{ left: anchor.left, top: anchor.top + 2, minWidth: anchor.width }}>
            {rows.map((s, index) => (
              <li
                key={`${s.source}|${s.antibody}|${s.productCode}|${s.supplier}|${s.dilution}`}
                role="option"
                aria-selected={index === highlight}
                className={`bs-suggest-option${index === highlight ? ' bs-suggest-option--active' : ''}`}
                // mousedown + preventDefault: the field keeps its focus, so its blur-commit never runs before the pick
                onMouseDown={(event) => {
                  event.preventDefault()
                  pick(s)
                }}
                onMouseEnter={() => setHighlight(index)}
              >
                {field === 'dilution' ? (
                  s.dilution
                ) : (
                  <>
                    <span>{s.antibody}</span>
                    {s.productCode && <span className="bs-antibody-suggest-meta"> · {s.productCode}</span>}
                    {s.supplier && <span className="bs-antibody-suggest-meta"> · {s.supplier}</span>}
                    {s.source === 'catalogue' && <span className="bs-antibody-suggest-tag"> catalogue</span>}
                  </>
                )}
              </li>
            ))}
          </ul>,
          document.body
        )}
    </label>
  )
}

const keyOf = (r: AntibodyRecord | null): string => JSON.stringify(r ?? null)

// one crop (one channel's row of a region): the group with its four fields. The draft lives here so the collapsed summary shows what was just typed.
export default function AntibodySection({ annotation, channelLabel }: { annotation: AnnotationWithTags; channelLabel: string | null }): JSX.Element {
  const viewOnly = useViewOnly()
  const stored = annotation.antibody ?? null
  const [draft, setDraft] = useState<AntibodyRecord>(() => normaliseAntibody(stored ?? {}))
  const draftRef = useRef(draft)
  useLayoutEffect(() => {
    draftRef.current = draft
  }, [draft])
  const storedKey = keyOf(stored)
  // a stored change (an undo, a redo, another crop) replaces the draft
  useEffect(() => {
    setDraft(normaliseAntibody(stored ?? {}))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [annotation.id, storedKey])

  const save = useCallback(
    (next: AntibodyRecord): void => {
      const clean = normaliseAntibody(next)
      if (keyOf(isEmptyAntibody(clean) ? null : clean) === keyOf(isEmptyAntibody(stored) ? null : stored)) return
      void window.api.annotations.setAntibody(annotation.id, clean)
    },
    [annotation.id, stored]
  )
  const change = (field: keyof AntibodyRecord) => (value: string) => setDraft((d) => ({ ...d, [field]: value }))
  // a picked suggestion fills the antibody, product code and supplier together; the dilution only when it is still empty (what was typed there stays)
  const pick = (s: AntibodySuggestion, field: AntibodyField): void => {
    const d = draftRef.current
    const next: AntibodyRecord =
      field === 'dilution' ? { ...d, dilution: s.dilution } : { antibody: s.antibody, productCode: s.productCode, supplier: s.supplier, dilution: d.dilution.trim() !== '' ? d.dilution : s.dilution }
    setDraft(next)
    save(next)
  }
  const commit = (): void => save(draftRef.current)
  const summary = antibodySummary(draft)
  const title = channelLabel ? `Antibody · ${channelLabel}` : 'Antibody'
  const common = { antibody: draft.antibody, onCommit: commit }
  return (
    <InspectorSection title={title} greyInPackage summary={summary} initialOpen={viewOnly && !isEmptyAntibody(stored)}>
      <div className="bs-crop-card bs-antibody-fields" aria-label={title}>
        <SuggestionField field="antibody" label="Antibody" value={draft.antibody} onValueChange={change('antibody')} onPick={(s) => pick(s, 'antibody')} placeholder="e.g. anti-GAPDH" {...common} />
        <div className="bs-crop-field-row">
          <SuggestionField field="productCode" label="Product code" value={draft.productCode} onValueChange={change('productCode')} onPick={(s) => pick(s, 'productCode')} {...common} />
          <SuggestionField field="dilution" label="Dilution" value={draft.dilution} onValueChange={change('dilution')} onPick={(s) => pick(s, 'dilution')} placeholder="e.g. 1:5000" {...common} />
        </div>
        <SuggestionField field="supplier" label="Supplier" value={draft.supplier} onValueChange={change('supplier')} onPick={() => undefined} {...common} />
      </div>
    </InspectorSection>
  )
}
