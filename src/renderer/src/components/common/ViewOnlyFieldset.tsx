import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { useViewOnly, VIEW_ONLY_TIP } from '../../state/viewOnly'
import './ViewOnlyFieldset.css'

// Prompt 184 (RP-16): a group of controls that cannot act in a review package. Inside a package every native control in it is disabled - a dropdown keeps showing
// its value and does not open, a field keeps its text and takes no typing - the group is `aria-disabled`, greyed, and EVERY control in it says `View only` on hover
// (the only explanation: no toast). Outside a package it is a plain wrapper and changes nothing. `--contents` makes the group take no box of its own, for a
// toolbar whose children are laid out by the parent.
function ViewOnlyFieldset({ children, className }: { children: ReactNode; className?: string }): JSX.Element {
  const viewOnly = useViewOnly()
  const ref = useRef<HTMLFieldSetElement>(null)
  useLayoutEffect(() => {
    const root = ref.current
    if (!viewOnly || !root) return
    const originals = new Map<Element, string | null>()
    const apply = (): void => {
      for (const el of root.querySelectorAll('button, input, select, textarea, [title]')) {
        if (el.getAttribute('title') === VIEW_ONLY_TIP) continue
        if (!originals.has(el)) originals.set(el, el.getAttribute('title'))
        el.setAttribute('title', VIEW_ONLY_TIP)
      }
    }
    apply()
    const observer = new MutationObserver(apply)
    observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['title'] })
    return () => {
      observer.disconnect()
      for (const [el, title] of originals) {
        if (title === null) el.removeAttribute('title')
        else el.setAttribute('title', title)
      }
    }
  }, [viewOnly])
  return (
    <fieldset
      ref={ref}
      className={`bs-view-only-fieldset${viewOnly ? ' bs-view-only-fieldset--off' : ''}${className ? ` ${className}` : ''}`}
      disabled={viewOnly}
      aria-disabled={viewOnly || undefined}
      title={viewOnly ? VIEW_ONLY_TIP : undefined}
    >
      {children}
    </fieldset>
  )
}

export default ViewOnlyFieldset
