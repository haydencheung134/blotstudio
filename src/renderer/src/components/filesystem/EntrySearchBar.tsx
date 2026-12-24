import { useRef } from 'react'

interface EntrySearchBarProps {
  value: string
  onChange: (value: string) => void
  onArrowIntoResults: (direction: 'up' | 'down') => void
  onEnter: () => void
  onEsc: () => void
}

function EntrySearchBar({ value, onChange, onArrowIntoResults, onEnter, onEsc }: EntrySearchBarProps): JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null)
  const pointerFocus = useRef(false)

  return (
    <div className="bs-entry-search">
      <input
        ref={inputRef}
        type="text"
        value={value}
        placeholder="🔍 Search…"
        aria-label="Search entries"
        onPointerDown={() => {
          pointerFocus.current = true
          requestAnimationFrame(() => { pointerFocus.current = false })
        }}
        onFocus={(event) => {
          if (!pointerFocus.current) event.currentTarget.setSelectionRange(0, 0)
        }}
        onChange={(event) => onChange(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            onArrowIntoResults(event.key === 'ArrowDown' ? 'down' : 'up')
          } else if (event.key === 'Enter') {
            event.preventDefault()
            onEnter()
          } else if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            onEsc()
          }
        }}
      />
      {value !== '' && (
        <button
          type="button"
          className="bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-btn--glyph bs-entry-search-clear"
          aria-label="Clear search"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            onChange('')
            inputRef.current?.focus()
          }}
        >
          ×
        </button>
      )}
    </div>
  )
}

export default EntrySearchBar
