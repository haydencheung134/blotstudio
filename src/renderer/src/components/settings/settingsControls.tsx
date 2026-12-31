// ST-1, ST-4, ST-5 (Prompt 343, spec Rev 358, settings mock-up 2) - what every page of the Settings window is made of: a page, its titled groups, a row (label, one line of
// description, control at the right), the switch and the segmented choice. `Find a setting` filters here: a row reads its own text, so no page keeps a list of search words.
import { createContext, useContext, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { settingsPage, type SettingsPageId } from '../../../../shared/settingsPages'

export interface SettingsView {
  page: SettingsPageId
  query: string // what `Find a setting` holds, trimmed; '' = one page is shown
  hits: ReadonlySet<SettingsPageId> // the pages with a result
  open: (page: SettingsPageId) => void
}
export const SettingsViewContext = createContext<SettingsView>({ page: 'general', query: '', hits: new Set(), open: () => undefined })
const PageTitleContext = createContext('')
const GroupTitleContext = createContext('')

// One page (Prompt 250, SP-1): drawn when it is the selected one; while something is searched for every page is drawn, under a link to it, and each row decides for itself.
export function SettingsSection({ page, children }: { page: SettingsPageId; children: ReactNode }): JSX.Element | null {
  const view = useContext(SettingsViewContext)
  const { title, elementId } = settingsPage(page)
  const searching = view.query !== ''
  if (!searching && view.page !== page) return null
  return (
    <PageTitleContext.Provider value={title}>
      <section
        className="bs-settings-section"
        id={elementId}
        data-settings-section={page}
        role={searching ? undefined : 'tabpanel'}
        aria-labelledby={searching ? undefined : `${elementId}-tab`}
        aria-label={searching ? title : undefined}
        hidden={searching && !view.hits.has(page)}
      >
        {searching && (
          <button type="button" className="bs-btn-bare bs-settings-link bs-settings-crumb" onClick={() => view.open(page)}>
            {title}
          </button>
        )}
        {children}
      </section>
    </PageTitleContext.Provider>
  )
}

export function SettingsGroup({ title = '', name, children }: { title?: string; name?: string; children: ReactNode }): JSX.Element {
  return (
    <GroupTitleContext.Provider value={title}>
      <div className="bs-settings-group" data-settings-row={name}>
        {title && <h3 className="bs-settings-group-title">{title}</h3>}
        {children}
      </div>
    </GroupTitleContext.Provider>
  )
}

const plain = (text: string): string => text.toLowerCase().replace(/[’‘]/g, "'")

// Every typed word stands in the page's title, the group's title or the element's own text (labels, descriptions, the words in its controls). Asked when the search changes, not
// when the element does: a control used from the results does not vanish as its own text changes (`Show log` -> `Hide log`).
function useHidden(element: RefObject<HTMLElement>, words: string): boolean {
  const { query } = useContext(SettingsViewContext)
  const page = useContext(PageTitleContext)
  const group = useContext(GroupTitleContext)
  const [hidden, setHidden] = useState(false)
  useLayoutEffect(() => {
    const text = plain([page, group, words, element.current?.textContent ?? ''].join(' '))
    setHidden(query !== '' && !plain(query).split(/\s+/).every((word) => text.includes(word)))
  }, [element, query, page, group, words])
  return hidden
}

// something on a page that is not a row (the storage bar, one keyboard shortcut) and can be found as a whole
export function Findable({ words = '', className, children }: { words?: string; className?: string; children: ReactNode }): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const hidden = useHidden(ref, words)
  return (
    <div ref={ref} hidden={hidden} data-find="" className={className}>
      {children}
    </div>
  )
}

interface RowProps {
  label?: ReactNode
  note?: ReactNode
  name?: string // data-settings-row
  sub?: boolean // belongs to the row above it
  off?: boolean // cannot be used now
  wide?: boolean // the control stands under the text
  words?: string // more words to find it by
  title?: string
  below?: ReactNode // under the text and the control, over the row's whole width
  children?: ReactNode
}

export function SettingsRow({ label, note, name, sub, off, wide, words = '', title, below, children }: RowProps): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const hidden = useHidden(ref, words)
  return (
    <div ref={ref} hidden={hidden} data-find="" data-settings-row={name} title={title} className={rowClass(sub, wide)}>
      <RowText label={label} note={note} off={off} />
      {children !== undefined && <div className="bs-settings-row-control">{children}</div>}
      {below !== undefined && <div className="bs-settings-row-below">{below}</div>}
    </div>
  )
}

const rowClass = (sub?: boolean, wide?: boolean): string => `bs-settings-row${sub ? ' bs-settings-row--sub' : ''}${wide ? ' bs-settings-row--wide' : ''}`

function RowText({ label, note, off, noteId }: Pick<RowProps, 'label' | 'note' | 'off'> & { noteId?: string }): JSX.Element {
  return (
    <span className="bs-settings-row-text">
      {label && (
        <span className={`bs-settings-row-label${off ? ' bs-settings-row-label--off' : ''}`} aria-disabled={off || undefined}>
          {label}
        </span>
      )}
      {note && (
        <span className="bs-settings-row-note" id={noteId}>
          {note}
        </span>
      )}
    </span>
  )
}

// an on / off setting: the whole row is the switch's label, so a click on its text changes it too
export function SwitchRow({ label, note, name, sub, disabled = false, title, checked, onChange }: { label: string; note?: ReactNode; name?: string; sub?: boolean; disabled?: boolean; title?: string; checked: boolean; onChange: (on: boolean) => void }): JSX.Element {
  const ref = useRef<HTMLLabelElement>(null)
  const hidden = useHidden(ref, '')
  const noteId = useId()
  return (
    <label ref={ref} hidden={hidden} data-find="" data-settings-row={name} title={title} className={`${rowClass(sub)} bs-settings-row--switch${disabled ? ' bs-settings-row--disabled' : ''}`}>
      <RowText label={label} note={note} off={disabled} noteId={noteId} />
      <span className="bs-settings-row-control">
        <input type="checkbox" role="switch" className="bs-settings-switch" aria-label={label} aria-describedby={note ? noteId : undefined} checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      </span>
    </label>
  )
}

// a few choices: radio buttons drawn as one segmented control
export function SegmentedChoice<T extends string>({ label, name, value, options, disabled = false, onChange }: { label: string; name: string; value: T; options: ReadonlyArray<{ value: T; label: string }>; disabled?: boolean; onChange: (value: T) => void }): JSX.Element {
  return (
    <span className="bs-settings-segments" role="radiogroup" aria-label={label} aria-disabled={disabled}>
      {options.map((option) => (
        <label key={option.value}>
          <input type="radio" name={name} checked={value === option.value} disabled={disabled} onChange={() => onChange(option.value)} />
          <span>{option.label}</span>
        </label>
      ))}
    </span>
  )
}

export function SettingsNote({ children, ...rest }: { children: ReactNode; role?: string; id?: string } & { [data: `data-${string}`]: string | undefined }): JSX.Element {
  return (
    <p className="bs-settings-note" {...rest}>
      {children}
    </p>
  )
}
