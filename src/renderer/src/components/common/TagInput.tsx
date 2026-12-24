import { forwardRef, useCallback, useEffect, useId, useImperativeHandle, useRef, useState } from 'react'
import {
  hasPasteSeparator,
  normaliseTagName,
  orderTagSuggestions,
  resolveTagSpelling,
  sameTag,
  splitPastedTags,
  TAG_NAME_MAX_LENGTH
} from '../../../../shared/tagInput'
import { showToast } from '../../state/toast'
import './TagInput.css'
import { usePredictionEnabled } from '../../state/predictionSettings'

// §8.3.8.1 — THE tag input: crop card, New Panel form and the figure/library tag editor all render
// this one component. It owns only the input text, the suggestion list, the highlight and the
// duplicate-chip flash; each host supplies persistence through onAdd/onRemove (the crop card writes
// straight to the database, the other two edit a local list committed on Create/Save).

export interface TagChip {
  // Stable key and what onRemove receives (a tag id for the crop card, the name itself for local lists).
  id: string
  name: string
}

export interface TagInputHandle {
  // Commits whatever is typed but not yet confirmed (Create Panel / Save call this first). Resolves
  // to the tag names it committed — empty when nothing was pending, or when persistence failed.
  commitPending: () => Promise<string[]>
}

interface TagInputProps {
  tags: readonly TagChip[]
  // Persist one tag. May reject: the failure is shown as a toast and the typed text is kept.
  onAdd: (name: string) => void | Promise<void>
  onRemove: (tag: TagChip) => void | Promise<void>
  // Host-supplied id so a sibling <label htmlFor> (never a wrapping label) names the field.
  inputId?: string
  autoFocus?: boolean
}

interface Row {
  key: string
  name: string
  create: boolean
}

const TagInput = forwardRef<TagInputHandle, TagInputProps>(function TagInput({ tags, onAdd, onRemove, inputId, autoFocus = false }, ref) {
  // §3.7 — the `Tags` checkbox: off => no suggestion lookup, no dropdown (and no Create row); Enter / comma still add a typed tag.
  const predictionOn = usePredictionEnabled('tags')
  const generatedId = useId()
  const fieldId = inputId ?? `${generatedId}-input`
  const listId = `${generatedId}-list`
  const [text, setText] = useState('')
  const [suggestions, setSuggestions] = useState<Array<{ id: string; name: string }>>([])
  const [open, setOpen] = useState(false)
  const [highlight, setHighlight] = useState(-1)
  const [flashName, setFlashName] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  // Latest request wins, AND only while the text is still what it was asked for (see fetch below).
  const requestSeq = useRef(0)
  const textRef = useRef('')
  const committing = useRef(false)
  // mousedown already committed this gesture: the click that follows must not commit again.
  const mouseCommittedAt = useRef(0)
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const tagsRef = useRef(tags)
  useEffect(() => {
    tagsRef.current = tags
  }, [tags])
  useEffect(
    () => () => {
      if (flashTimer.current) clearTimeout(flashTimer.current)
    },
    []
  )

  const chipNames = tags.map((tag) => tag.name)
  const typed = normaliseTagName(text)
  const exactExists = typed !== '' && (suggestions.some((row) => sameTag(row.name, typed)) || chipNames.some((name) => sameTag(name, typed)))
  const rows: Row[] = [
    ...suggestions.map((row) => ({ key: row.id, name: row.name, create: false })),
    ...(typed !== '' && !exactExists ? [{ key: '__create__', name: typed, create: true }] : [])
  ]
  const showList = predictionOn && open && rows.length > 0

  const closeAndClear = useCallback((): void => {
    requestSeq.current += 1 // invalidates every in-flight suggestion response
    textRef.current = ''
    setText('')
    setSuggestions([])
    setOpen(false)
    setHighlight(-1)
  }, [])

  const flashChip = (name: string): void => {
    const existing = tagsRef.current.find((tag) => sameTag(tag.name, name))
    if (!existing) return
    setFlashName(existing.name)
    if (flashTimer.current) clearTimeout(flashTimer.current)
    flashTimer.current = setTimeout(() => setFlashName(null), 900)
  }

  const fetchSuggestions = (value: string): void => {
    const query = normaliseTagName(value)
    const seq = ++requestSeq.current
    if (query === '' || !predictionOn) {
      setSuggestions([])
      setOpen(false)
      setHighlight(-1)
      return
    }
    void window.api.annotations
      .tags(query)
      .then((found) => {
        // Stale: a newer request exists, or the box no longer holds the text this was asked for.
        if (seq !== requestSeq.current || normaliseTagName(textRef.current) !== query) return
        setSuggestions(orderTagSuggestions(found, query, tagsRef.current.map((tag) => tag.name)))
        setOpen(true)
        setHighlight(-1)
      })
      .catch(() => {
        if (seq === requestSeq.current) setSuggestions([])
      })
  }

  // The existing tag's spelling wins: look in what is already loaded, else ask once.
  const spellingFor = async (name: string): Promise<string> => {
    const known = suggestions.map((row) => row.name)
    if (known.some((candidate) => sameTag(candidate, name))) return resolveTagSpelling(name, known)
    try {
      const found = await window.api.annotations.tags(name)
      return resolveTagSpelling(name, found.map((row) => row.name))
    } catch {
      return name
    }
  }

  // Adds one tag. Returns the name that was added, or null when nothing was (duplicate / failure).
  const commitName = async (raw: string): Promise<string | null> => {
    const name = normaliseTagName(raw)
    if (name === '') return null
    const resolved = await spellingFor(name)
    if (tagsRef.current.some((tag) => sameTag(tag.name, resolved))) {
      flashChip(resolved) // duplicate: no add, the existing chip is highlighted instead
      return null
    }
    try {
      await onAdd(resolved)
    } catch {
      showToast(`Could not add tag "${resolved}".`, 'error')
      return null
    }
    return resolved
  }

  const commitTexts = async (names: string[]): Promise<string[]> => {
    if (committing.current) return []
    committing.current = true
    const added: string[] = []
    try {
      for (const name of names) {
        const done = await commitName(name)
        if (done !== null) added.push(done)
        else if (!tagsRef.current.some((tag) => sameTag(tag.name, name))) {
          // Persistence failed: keep what is typed so nothing is lost.
          return added
        }
      }
      closeAndClear()
      inputRef.current?.focus()
    } finally {
      committing.current = false
    }
    return added
  }

  useImperativeHandle(ref, () => ({
    commitPending: async () => {
      const pending = splitPastedTags(textRef.current)
      if (pending.length === 0) return []
      return commitTexts(pending)
    }
  }))

  const commitRow = (row: Row): void => {
    void commitTexts([row.name])
  }

  const moveHighlight = (delta: number): void => {
    if (rows.length === 0) return
    setOpen(true)
    setHighlight((current) => Math.max(-1, Math.min(rows.length - 1, current + delta)))
  }

  return (
    <div className="bs-tag-input">
      <div className="bs-tag-chip-list">
        {tags.map((tag) => (
          <span key={tag.id} className={`bs-tag-chip${flashName !== null && sameTag(flashName, tag.name) ? ' bs-tag-chip--flash' : ''}`}>
            {tag.name}
            <button className="bs-btn-bare"
              type="button"
              aria-label={`Remove tag ${tag.name}`}
              onClick={() => {
                void Promise.resolve(onRemove(tag)).catch(() => showToast(`Could not remove tag "${tag.name}".`, 'error'))
              }}
            >
              ×
            </button>
          </span>
        ))}
      </div>
      <div className="bs-tag-input-wrap">
        <input
          ref={inputRef}
          id={fieldId}
          className="bs-crop-field-input"
          placeholder="Add a tag…"
          aria-label="Add a tag"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={showList}
          aria-controls={listId}
          aria-activedescendant={showList && highlight >= 0 ? `${listId}-${highlight}` : undefined}
          autoComplete="off"
          maxLength={TAG_NAME_MAX_LENGTH}
          autoFocus={autoFocus}
          value={text}
          onChange={(event) => {
            const value = event.target.value
            textRef.current = value
            setText(value)
            fetchSuggestions(value)
          }}
          onPaste={(event) => {
            const pasted = event.clipboardData.getData('text')
            if (!hasPasteSeparator(pasted)) return // a plain paste is ordinary typing (maxLength truncates it)
            event.preventDefault()
            // Insert at the caret like an ordinary paste, THEN split on commas/newlines.
            const { selectionStart, selectionEnd } = event.currentTarget
            const current = textRef.current
            const merged = `${current.slice(0, selectionStart ?? current.length)}${pasted}${current.slice(selectionEnd ?? current.length)}`
            void commitTexts(splitPastedTags(merged))
          }}
          onBlur={() => {
            // Never commits on blur. The list just closes; row clicks use mousedown+preventDefault, so
            // a click on a suggestion never blurs the input in the first place.
            setOpen(false)
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault()
              moveHighlight(1)
            } else if (event.key === 'ArrowUp') {
              event.preventDefault()
              moveHighlight(-1)
            } else if (event.key === 'Enter') {
              // Always handled here: a host <form> must not submit, a host dialog must not see it.
              event.preventDefault()
              event.stopPropagation()
              if (showList && highlight >= 0) commitRow(rows[highlight])
              else if (typed !== '') void commitTexts(splitPastedTags(textRef.current))
            } else if (event.key === ',') {
              event.preventDefault()
              event.stopPropagation()
              if (typed !== '') void commitTexts(splitPastedTags(textRef.current))
            } else if (event.key === 'Escape') {
              if (showList) {
                event.preventDefault()
                event.stopPropagation()
                setOpen(false)
                setHighlight(-1)
              } else if (text !== '') {
                event.preventDefault()
                event.stopPropagation()
                closeAndClear()
              }
              // Empty box and no list: do nothing here, so the host dialog's own Escape still runs.
            }
          }}
        />
        {showList && (
          <ul className="bs-tag-input-suggestions" id={listId} role="listbox" aria-label="Tag suggestions">
            {rows.map((row, index) => (
              <li
                key={row.key}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={index === highlight}
                className={`bs-tag-input-option${index === highlight ? ' bs-tag-input-option--active' : ''}${row.create ? ' bs-tag-input-option--create' : ''}`}
                // mousedown + preventDefault keeps focus in the input, so the click is never lost to a blur.
                onMouseDown={(event) => {
                  event.preventDefault()
                  mouseCommittedAt.current = Date.now()
                  commitRow(row)
                }}
                onMouseEnter={() => setHighlight(index)}
                onClick={() => {
                  // Keyboard / assistive activation; skipped when mousedown already committed this gesture.
                  if (Date.now() - mouseCommittedAt.current < 750) return
                  
                  commitRow(row)
                }}
              >
                {row.create ? `Create "${row.name}"` : row.name}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
})

export default TagInput
