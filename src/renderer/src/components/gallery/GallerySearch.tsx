// §10A.4 - the Gallery search bar: removable filter chips followed by the free-text field. Typing an operator (`tag:` `protein:` `in:` `before:` `after:`
// `starred:` `has:`) shows a suggestion list of live values from the library; picking one, or finishing the token with a space / Enter, turns it into a chip.
// Chips are the non-text part of the same filter model the facet sidebar edits, so they are always in sync. Backspace in an empty field removes the last chip.
import { useMemo, useState, type KeyboardEvent, type MutableRefObject } from 'react'
import { applySuggestion, chipsOf, extractOperators, removeChip, suggest, unmatchedChipKeys, type SuggestionSource } from '../../../../shared/galleryOperators'
import type { GalleryFigure, GalleryFilters } from '../../../../shared/galleryTypes'

interface Props {
  text: string
  onText: (text: string) => void
  filters: GalleryFilters
  onFilters: (filters: GalleryFilters) => void
  figures: readonly GalleryFigure[]
  inputRef: MutableRefObject<HTMLInputElement | null>
  onNewSearch: () => void // the first word typed into an empty search (the view switches its sort to Relevance)
}

function GallerySearch({ text, onText, filters, onFilters, figures, inputRef, onNewSearch }: Props): JSX.Element {
  const [focused, setFocused] = useState(false)
  const [active, setActive] = useState(0)
  const [dismissed, setDismissed] = useState(false)
  const chips = chipsOf(filters)
  const muted = useMemo(() => unmatchedChipKeys(filters, figures), [filters, figures])

  const source = useMemo<SuggestionSource>(() => {
    const tags = new Set<string>()
    const names = new Set<string>()
    const folders = new Set<string>()
    for (const f of figures) {
      f.tags.forEach((t) => tags.add(t))
      f.proteins.forEach((t) => names.add(t))
      f.entryNames.forEach((t) => names.add(t))
      const parts = f.folderPath === '' ? [] : f.folderPath.split('/')
      for (let i = 1; i <= parts.length; i += 1) folders.add(parts.slice(0, i).join('/'))
    }
    return { tags: [...tags].sort(), proteins: [...names].sort(), folders: [...folders].sort() }
  }, [figures])

  const suggestions = focused && !dismissed ? suggest(text, source) : null
  const items = suggestions?.items ?? []
  const activeIndex = Math.min(active, Math.max(0, items.length - 1))

  const change = (value: string): void => {
    setDismissed(false)
    setActive(0)
    const extracted = extractOperators(value, filters, false)
    if (extracted.added > 0) {
      onFilters(extracted.filters)
      onText(extracted.text === '' ? '' : `${extracted.text} `)
    } else {
      if (text.trim() === '' && value.trim() !== '') onNewSearch()
      onText(value)
    }
  }

  const commit = (value: string): void => {
    const extracted = extractOperators(value, filters, true)
    if (extracted.added > 0) onFilters(extracted.filters)
    onText(extracted.text)
  }

  const pick = (index: number): void => {
    const item = items[index]
    if (!item || !suggestions) return
    const next = applySuggestion(text, suggestions.token, item)
    setActive(0)
    change(next)
    if (!item.complete) inputRef.current?.focus()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (items.length > 0) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        setActive((activeIndex + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length)
        return
      }
      if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey)) {
        event.preventDefault()
        pick(activeIndex)
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation() // closes the list only; a second Esc clears the search
        setDismissed(true)
        return
      }
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      commit(text)
    } else if (event.key === 'Backspace' && text === '' && chips.length > 0) {
      event.preventDefault()
      onFilters(removeChip(filters, chips[chips.length - 1].key))
    }
  }

  return (
    <div className="bs-gallery-searchbar" onClick={() => inputRef.current?.focus()}>
      {chips.map((c) => (
        <span className={`bs-gallery-chip${muted.has(c.key) ? ' is-muted' : ''}`} key={c.key} title={muted.has(c.key) ? 'Nothing in the library matches this any more' : undefined}>
          {c.label}
          <button className="bs-btn-bare" type="button" aria-label={`Remove ${c.label}`} onClick={(e) => { e.stopPropagation(); onFilters(removeChip(filters, c.key)) }}>×</button>
        </span>
      ))}
      <input
        ref={inputRef}
        className="bs-gallery-search"
        type="text"
        role="combobox"
        aria-expanded={items.length > 0}
        aria-autocomplete="list"
        aria-controls="bs-gallery-suggest"
        placeholder={chips.length === 0 ? (focused ? 'Search figures…  ( / )   try tag:  protein:  in:  after:' : 'Search figures…  ( / )') /* Prompt 284 (K-10): the box is narrow until focused, so the operator hint shows then */ : ''}
        aria-label="Search figures"
        value={text}
        onChange={(e) => change(e.target.value)}
        onKeyDown={onKeyDown}
        onFocus={() => setFocused(true)}
        onBlur={() => { setFocused(false); setDismissed(false) }}
      />
      {items.length > 0 && (
        <ul className="bs-gallery-suggest" id="bs-gallery-suggest" role="listbox">
          {items.map((item, i) => (
            <li key={item.insert} role="option" aria-selected={i === activeIndex} className={i === activeIndex ? 'is-active' : ''} onMouseDown={(e) => { e.preventDefault(); pick(i) }}>
              <span>{item.label}</span>
              {item.hint && <small>{item.hint}</small>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export default GallerySearch
