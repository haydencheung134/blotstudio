import { forwardRef, useState } from 'react'
import type { SuggestionKind } from '../../../../shared/suggestionTypes'
import SuggestInput from './SuggestInput'

// The inline rename field the two library trees share (Upload-and-Label's TreeRow and My Figures'
// PanelList). Both previously used an uncontrolled <input defaultValue> that committed on Enter/blur
// and cancelled on Escape; this keeps exactly that, but holds the draft itself so it can host
// SuggestInput. `kind` null (folders, images) renders the plain input as before — only figure
// titles and image-set titles get suggestions (§8.3.10).
interface RenameInputProps {
  kind: SuggestionKind | null
  initialValue: string
  className: string
  onCommit: (value: string) => void
  onCancel: () => void
}

const RenameInput = forwardRef<HTMLInputElement, RenameInputProps>(function RenameInput({ kind, initialValue, className, onCommit, onCancel }, ref) {
  const [draft, setDraft] = useState(initialValue)
  const handlers = {
    onClick: (event: React.MouseEvent<HTMLInputElement>) => event.stopPropagation(),
    onBlur: (event: React.FocusEvent<HTMLInputElement>) => onCommit(event.currentTarget.value),
    onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'Enter') onCommit(event.currentTarget.value)
      if (event.key === 'Escape') onCancel()
    }
  }
  if (kind === null) {
    return <input ref={ref} className={className} value={draft} onChange={(event) => setDraft(event.currentTarget.value)} {...handlers} />
  }
  return <SuggestInput ref={ref} kind={kind} wrapperClassName="bs-suggest--fill" className={className} value={draft} onValueChange={setDraft} {...handlers} />
})

export default RenameInput
