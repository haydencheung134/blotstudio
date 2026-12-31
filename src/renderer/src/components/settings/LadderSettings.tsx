import { useLayoutEffect, useRef, useState } from 'react'
import { LADDERS, type LadderDefinition } from '../../data/ladderDefinitions'
import { LADDER_GROUPS, ladderMaker, ladderRange, ladderShortName } from '../../data/ladderText'
import { DEFAULT_LADDER_IDS, LADDER_SEARCH_ID, resetShownLadders, showLadder, shownLadders, useShownLadders } from '../../state/shownLadders'
import LadderColumn, { LadderLanePicture } from '../canvas/LadderColumn'
import { LADDER_HEIGHT, SIZE_LABEL_PITCH } from '../canvas/ladderLayout'
import { SegmentedChoice, SettingsGroup, SettingsRow } from './settingsControls'
import './LadderSettings.css'

// LC-1 (Prompt 337, spec Rev 354, mock-up 4): Settings > Ladders. A table of every ladder, ticked = in the ladder list, with a preview of one of them beside it.
type SortKey = 'show' | 'name' | 'maker' | 'code' | 'type' | 'sizes'
type TypeFilter = 'all' | LadderDefinition['category']
type Compare = (a: LadderDefinition, b: LadderDefinition) => number

const UNIT_HEADING = 36 // `.bs-ladder-column__unit`, above the lane
const TYPES: ReadonlyArray<{ value: TypeFilter; label: string }> = [{ value: 'all', label: 'All' }, ...LADDER_GROUPS.map(({ category, label }) => ({ value: category, label }))]

const byText = (text: (ladder: LadderDefinition) => string): Compare => (a, b) => text(a).localeCompare(text(b), undefined, { numeric: true })
const groupOf = (ladder: LadderDefinition): number => LADDER_GROUPS.findIndex(({ category }) => category === ladder.category)
const byGroup: Compare = (a, b) => groupOf(a) - groupOf(b)
const byMaker = byText(ladderMaker)
const byName = byText(ladderShortName)
const largest = (ladder: LadderDefinition): number => Math.max(...ladder.values.map((entry) => entry.value))
const COLUMNS: ReadonlyArray<{ key: SortKey; label: string; compare: (ticked: ReadonlySet<string>) => Compare }> = [
  { key: 'show', label: 'Show', compare: (ticked) => (a, b) => Number(ticked.has(b.id)) - Number(ticked.has(a.id)) },
  { key: 'name', label: 'Ladder', compare: () => byName },
  { key: 'maker', label: 'Maker', compare: () => byMaker },
  { key: 'code', label: 'Code', compare: () => byText((ladder) => ladder.code) },
  { key: 'type', label: 'Type', compare: () => (a, b) => byGroup(a, b) || byText((ladder) => ladder.type)(a, b) },
  { key: 'sizes', label: 'Sizes', compare: () => (a, b) => largest(a) - largest(b) }
]

// every typed word is in the name, maker, code or type; spaces and hyphens do not count (`100bp` finds `100 bp`)
const plain = (text: string): string => text.toLowerCase().replace(/[\s-]/g, '')
function matches(ladder: LadderDefinition, query: string): boolean {
  const text = [ladder.name, ladderMaker(ladder), ladder.code, ladder.type].map(plain).join('|')
  return query.split(/\s+/).every((word) => text.includes(plain(word)))
}

function LadderPreview({ ladder }: { ladder: LadderDefinition }): JSX.Element {
  const roomRef = useRef<HTMLDivElement>(null)
  const [room, setRoom] = useState(0)
  useLayoutEffect(() => {
    const el = roomRef.current
    if (!el) return
    const observer = new ResizeObserver(() => setRoom(el.clientHeight))
    observer.observe(el)
    setRoom(el.clientHeight)
    return () => observer.disconnect()
  }, [])
  const height = Math.max(ladder.values.length * SIZE_LABEL_PITCH, Math.min(LADDER_HEIGHT, room - UNIT_HEADING))
  return (
    <div className="bs-ladder-preview" role="group" aria-label={`Preview of ${ladder.name}`}>
      <b className="bs-ladder-preview__name">{ladderShortName(ladder)}</b>
      <small className="bs-ladder-preview__about">
        {ladderMaker(ladder)} {ladder.code}
        <br />
        {ladder.values.length} sizes
      </small>
      <div ref={roomRef} className="bs-ladder-preview__column">{room > 0 && <LadderColumn key={ladder.id} ladder={ladder} height={height} />}</div>
    </div>
  )
}

function LadderSettings(): JSX.Element {
  const ticked = useShownLadders()
  const [query, setQuery] = useState('')
  const [type, setType] = useState<TypeFilter>('all')
  // `ticked`: the ticks when the heading was clicked, so a row does not move away as it is ticked
  const [sort, setSort] = useState<{ key: SortKey; down: boolean; ticked: ReadonlySet<string> } | null>(null)
  const [selectedId, setSelectedId] = useState(LADDERS[0].id)

  const compare = COLUMNS.find((column) => column.key === sort?.key)?.compare(sort?.ticked ?? ticked)
  const found = LADDERS.filter((ladder) => (type === 'all' || ladder.category === type) && matches(ladder, query.trim())).sort(
    (a, b) => (compare ? compare(a, b) * (sort?.down ? -1 : 1) : 0) || byGroup(a, b) || byMaker(a, b) || byName(a, b)
  )
  const selected = found.find((ladder) => ladder.id === selectedId) ?? found[0] // a search that leaves the selected one out previews its first hit

  return (
    <div className="bs-ladder-settings">
      <div className="bs-ladder-settings__bar">
        <input
          id={LADDER_SEARCH_ID}
          className="bs-settings-input bs-ladder-settings__search"
          type="search"
          placeholder="Name, maker or code"
          aria-label="Search ladders"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <SegmentedChoice label="Type" name="bs-ladder-type" value={type} options={TYPES} onChange={setType} />
        <button
          type="button"
          className="bs-btn"
          onClick={() => {
            resetShownLadders()
            setSort((now) => now && { ...now, ticked: shownLadders() })
          }}
        >
          {`Use the default ${DEFAULT_LADDER_IDS.length}`}
        </button>
      </div>
      <p className="bs-ladder-settings__count" role="status">{`Ticked ladders show in the ladder list. ${ticked.size} of ${LADDERS.length} ticked.`}</p>
      <div className="bs-ladder-settings__main">
        <div className="bs-ladder-table">
          <table>
            <thead>
              <tr>
                {COLUMNS.map(({ key, label }) => {
                  const down = sort?.key === key ? sort.down : null
                  return [
                    <th key={key} scope="col" aria-sort={down === null ? undefined : down ? 'descending' : 'ascending'}>
                      <button type="button" className="bs-btn-bare bs-ladder-table__sort" onClick={() => setSort({ key, down: down === false, ticked })}>
                        {label}
                        <span aria-hidden="true">{down === null ? '' : down ? '↓' : '↑'}</span>
                      </button>
                    </th>,
                    key === 'show' && <th key="lane" scope="col" aria-label="Lane" />
                  ]
                })}
              </tr>
            </thead>
            <tbody>
              {found.map((ladder) => {
                const on = ticked.has(ladder.id)
                const isSelected = ladder.id === selected.id
                return (
                  <tr key={ladder.id} className={`${isSelected ? 'bs-ladder-table__row--selected' : ''}${on ? ' bs-ladder-table__row--on' : ''}`} data-ladder={ladder.id} onClick={() => setSelectedId(ladder.id)}>
                    <td className="bs-ladder-table__show" onClick={(event) => event.stopPropagation()}>
                      <label>
                        <input type="checkbox" checked={on} aria-label={`Show ${ladder.name}`} onChange={(event) => showLadder(ladder.id, event.target.checked)} />
                      </label>
                    </td>
                    <td><LadderLanePicture ladder={ladder} /></td>
                    <td>
                      <button type="button" className="bs-btn-bare bs-ladder-table__name" aria-current={isSelected ? 'true' : undefined}>{ladderShortName(ladder)}</button>
                    </td>
                    <td>{ladderMaker(ladder)}</td>
                    <td className="bs-ladder-table__code">{ladder.code}</td>
                    <td>{ladder.type}</td>
                    <td className="bs-ladder-table__sizes">{ladderRange(ladder)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {found.length === 0 && <p className="bs-ladder-table__none" role="status">No ladder matches. Try a maker, a size such as 100 bp, or a product code.</p>}
        </div>
        {selected && <LadderPreview ladder={selected} />}
      </div>
    </div>
  )
}

// ST-5: the table does not fit among search results; one line leads to it, found by any ladder's name, maker or code
const LADDER_WORDS = `ladder marker size unit kDa bp kb nt ${LADDERS.map((ladder) => [ladder.name, ladderMaker(ladder), ladder.code, ladder.type].join(' ')).join(' ')}`
export function LaddersFound(): JSX.Element {
  return (
    <SettingsGroup>
      <SettingsRow label="On this page" note="Which ladders the ladder list offers, with a preview of each." words={LADDER_WORDS} />
    </SettingsGroup>
  )
}

export default LadderSettings
