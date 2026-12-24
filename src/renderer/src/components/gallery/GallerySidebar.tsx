// §10A.2 - the facet sidebar: Tags, Proteins (multi-select with an All / Any toggle), Date (year > month, edited | created) and Folder, each value
// with a LIVE count. Clicking a value narrows, clicking it again clears. Collapsible per section and as a whole (the state is remembered).
import { useState } from 'react'
import type { ReactNode } from 'react'
import type { Facets, QuickCounts } from '../../../../shared/galleryQuery'
import type { GalleryDateField, GalleryFilters } from '../../../../shared/galleryTypes'

interface Props {
  facets: Facets
  quick: QuickCounts
  albums: ReactNode
  info: ReactNode // rev 232: the read-only Info section for the focused figure
  filters: GalleryFilters
  dateField: GalleryDateField
  collapsedFacets: string[]
  onChange: (filters: GalleryFilters) => void
  onDateField: (field: GalleryDateField) => void
  onToggleSection: (name: string) => void
  collapsed: boolean
  onCollapsed: (collapsed: boolean) => void
  active: boolean // a filter or search chip is on: the thin bar shows a dot
  // rev 238: 'Save as album' lives on the Albums heading. `canSaveSearch` = a search or filter is active; `saveForm` is the inline name field (null when closed).
  canSaveSearch: boolean
  onSaveSearch: () => void
  saveForm: ReactNode
}

// `extra` shows only while the section is open; `trailing` is always shown on the heading row (rev 238: the Albums '+' and the sidebar's collapse chevron).
function Section({ name, title, collapsed, onToggle, extra, trailing, children }: { name: string; title: string; collapsed: boolean; onToggle: (n: string) => void; extra?: JSX.Element; trailing?: JSX.Element; children: ReactNode }): JSX.Element {
  return (
    <section className="bs-gallery-facet">
      <header>
        <button type="button" className="bs-btn-bare bs-gallery-facet-toggle" aria-expanded={!collapsed} onClick={() => onToggle(name)}>
          <span aria-hidden="true">{collapsed ? '▸' : '▾'}</span> {title}
        </button>
        {!collapsed && extra}
        {trailing}
      </header>
      {!collapsed && children}
    </section>
  )
}

function ModeToggle({ mode, onChange }: { mode: 'all' | 'any'; onChange: (m: 'all' | 'any') => void }): JSX.Element {
  return (
    <span className="bs-gallery-mode" role="group" aria-label="Match">
      {(['all', 'any'] as const).map((m) => (
        <button key={m} type="button" className={`bs-btn-bare${mode === m ? ' is-on' : ''}`} aria-pressed={mode === m} onClick={() => onChange(m)}>
          {m === 'all' ? 'All' : 'Any'}
        </button>
      ))}
    </span>
  )
}

const MAX_SHOWN = 12

function ValueList({ values, selected, onToggle }: { values: Array<{ value: string; count: number }>; selected: string[]; onToggle: (v: string) => void }): JSX.Element {
  const [all, setAll] = useState(false)
  const sel = new Set(selected.map((s) => s.toLowerCase()))
  // A selected value whose count fell to 0 (hidden by the other filters) stays listed so it can be cleared.
  const listed = [...values]
  for (const s of selected) if (!listed.some((v) => v.value.toLowerCase() === s.toLowerCase())) listed.push({ value: s, count: 0 })
  const shown = all ? listed : listed.slice(0, MAX_SHOWN)
  if (listed.length === 0) return <div className="bs-gallery-facet-empty">None</div>
  return (
    <ul>
      {shown.map((v) => (
        <li key={v.value}>
          <button type="button" className={`bs-btn-bare${sel.has(v.value.toLowerCase()) ? ' is-on' : ''}`} aria-pressed={sel.has(v.value.toLowerCase())} onClick={() => onToggle(v.value)} title={v.value}>
            <span className="bs-gallery-facet-name">{v.value}</span>
            <span className="bs-gallery-facet-count">{v.count}</span>
          </button>
        </li>
      ))}
      {listed.length > MAX_SHOWN && (
        <li>
          <button type="button" className="bs-btn-bare bs-gallery-facet-more" onClick={() => setAll(!all)}>
            {all ? 'Show fewer' : `Show all ${listed.length}`}
          </button>
        </li>
      )}
    </ul>
  )
}

function toggleIn(list: string[], value: string): string[] {
  return list.some((v) => v.toLowerCase() === value.toLowerCase()) ? list.filter((v) => v.toLowerCase() !== value.toLowerCase()) : [...list, value]
}

function GallerySidebar({ facets, quick, albums, info, filters, dateField, collapsedFacets, onChange, onDateField, onToggleSection, collapsed, onCollapsed, active, canSaveSearch, onSaveSearch, saveForm }: Props): JSX.Element {
  const is = (n: string): boolean => collapsedFacets.includes(n)
  const date = filters.date
  // rev 230: collapsed = a thin bar (name + triangle, a dot while filters are active); clicking anywhere on it expands.
  if (collapsed)
    return (
      <button type="button" className="bs-btn-bare bs-gallery-sidebar-bar" aria-label={active ? 'Filters (active) - expand' : 'Filters - expand'} aria-expanded={false} title="Show the filters" onClick={() => onCollapsed(false)}>
        <span aria-hidden="true">▸</span>
        {active && <span className="bs-gallery-sidebar-dot" aria-hidden="true" />}
        <span className="bs-gallery-sidebar-bar-name">Filters</span>
      </button>
    )
  return (
    <nav className="bs-gallery-sidebar" aria-label="Filters">
      <Section
        name="filters"
        title="Filters"
        collapsed={is('filters')}
        onToggle={onToggleSection}
        trailing={
          <button type="button" className="bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-gallery-sidebar-chevron" aria-expanded={true} aria-label="Collapse the filters" title="Collapse the filters" onClick={() => onCollapsed(true)}>◂</button>
        }
      >
        <Section name="quick" title="Quick" collapsed={is('quick')} onToggle={onToggleSection}>
          <ul>
            {(
              [
                ['Starred', 'starred', quick.starred],
                ['Recent', 'recent', quick.recent],
                ['Has notes', 'hasNotes', quick.notes]
              ] as const
            ).map(([label, key, count]) => (
              <li key={key}>
                <button type="button" className={`bs-btn-bare${filters[key] ? ' is-on' : ''}`} aria-pressed={filters[key]} onClick={() => onChange({ ...filters, [key]: !filters[key] })}>
                  <span className="bs-gallery-facet-name">{label}</span>
                  <span className="bs-gallery-facet-count">{count}</span>
                </button>
              </li>
            ))}
          </ul>
        </Section>
        <Section
          name="albums"
          title="Albums"
          collapsed={is('albums')}
          onToggle={onToggleSection}
          trailing={
            <button
              type="button"
              className="bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-gallery-sidebar-chevron bs-gallery-albums-add"
              disabled={!canSaveSearch}
              aria-label="Save the current search as an album"
              title="Save the current search as an album"
              onClick={() => {
                if (is('albums')) onToggleSection('albums') // expand so the name field is visible
                onSaveSearch()
              }}
            >
              +
            </button>
          }
        >
          {saveForm}
          <div>{albums}</div>
        </Section>
        <Section name="tags" title="Tags" collapsed={is('tags')} onToggle={onToggleSection} extra={<ModeToggle mode={filters.tagMode} onChange={(tagMode) => onChange({ ...filters, tagMode })} />}>
          <ValueList values={facets.tags} selected={filters.tags} onToggle={(v) => onChange({ ...filters, tags: toggleIn(filters.tags, v) })} />
        </Section>
        <Section name="proteins" title="Proteins" collapsed={is('proteins')} onToggle={onToggleSection} extra={<ModeToggle mode={filters.proteinMode} onChange={(proteinMode) => onChange({ ...filters, proteinMode })} />}>
          <ValueList values={facets.proteins} selected={filters.proteins} onToggle={(v) => onChange({ ...filters, proteins: toggleIn(filters.proteins, v) })} />
        </Section>
        <Section
          name="date"
          title="Date"
          collapsed={is('date')}
          onToggle={onToggleSection}
          extra={
            <span className="bs-gallery-mode" role="group" aria-label="Date field">
              {(['edited', 'created'] as const).map((f) => (
                <button key={f} type="button" className={`bs-btn-bare${dateField === f ? ' is-on' : ''}`} aria-pressed={dateField === f} onClick={() => onDateField(f)}>
                  {f === 'edited' ? 'Edited' : 'Created'}
                </button>
              ))}
            </span>
          }
        >
          {facets.dates.length === 0 ? (
            <div className="bs-gallery-facet-empty">None</div>
          ) : (
            <ul>
              {facets.dates.map((y) => {
                const yearOn = date?.year === y.year
                return (
                  <li key={y.year}>
                    <button type="button" className={`bs-btn-bare${yearOn && date?.month === null ? ' is-on' : ''}`} aria-pressed={yearOn && date?.month === null} onClick={() => onChange({ ...filters, date: yearOn && date?.month === null ? null : { field: dateField, year: y.year, month: null } })}>
                      <span className="bs-gallery-facet-name">{y.year}</span>
                      <span className="bs-gallery-facet-count">{y.count}</span>
                    </button>
                    {yearOn && (
                      <ul className="bs-gallery-facet-sub">
                        {y.months.map((m) => {
                          const on = date?.month === m.month
                          return (
                            <li key={m.month}>
                              <button type="button" className={`bs-btn-bare${on ? ' is-on' : ''}`} aria-pressed={on} onClick={() => onChange({ ...filters, date: on ? { field: dateField, year: y.year, month: null } : { field: dateField, year: y.year, month: m.month } })}>
                                <span className="bs-gallery-facet-name">{String(m.month).padStart(2, '0')}</span>
                                <span className="bs-gallery-facet-count">{m.count}</span>
                              </button>
                            </li>
                          )
                        })}
                      </ul>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </Section>
        <Section name="folder" title="Folder" collapsed={is('folder')} onToggle={onToggleSection}>
          {facets.folders.length === 0 ? (
            <div className="bs-gallery-facet-empty">None</div>
          ) : (
            <ul>
              {facets.folders.map((f) => {
                const on = filters.folder === f.path
                return (
                  <li key={f.path} style={{ paddingLeft: f.depth * 12 }}>
                    <button type="button" className={`bs-btn-bare${on ? ' is-on' : ''}`} aria-pressed={on} onClick={() => onChange({ ...filters, folder: on ? null : f.path })} title={f.path}>
                      <span className="bs-gallery-facet-name">{f.name}</span>
                      <span className="bs-gallery-facet-count">{f.count}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </Section>
      </Section>
      <Section name="info" title="Info" collapsed={is('info')} onToggle={onToggleSection}>
        {info}
      </Section>
    </nav>
  )
}

export default GallerySidebar
