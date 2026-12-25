// Prompt 322 (spec Rev 343 WN-3, WN-4): the two requests behind Home and the page 1 / page 2 pager. View state only: nothing in the library changes, Undo is untouched.
//   requestHome()            - Home and page 1: App switches to Prepare and clears the image selection (the welcome page is what Prepare shows with nothing selected)
//   requestAssembleLanding() - page 2: App switches to Assemble and MyFiguresView closes the open figure / form, so the Assemble landing page shows
// Both are refused during a tutorial (Home is disabled there as before); the callers check, this module only carries the request.
type Listener = () => void

const homeListeners = new Set<Listener>()
const landingListeners = new Set<Listener>()

export function requestHome(): void {
  homeListeners.forEach((l) => l())
}

export function subscribeHome(listener: Listener): () => void {
  homeListeners.add(listener)
  return () => homeListeners.delete(listener)
}

export function requestAssembleLanding(): void {
  landingListeners.forEach((l) => l())
}

export function subscribeAssembleLanding(listener: Listener): () => void {
  landingListeners.add(listener)
  return () => landingListeners.delete(listener)
}

// the pager's two pages (WN-4): the accessible names are the contract's
export const WELCOME_PAGES = [
  { page: 1, label: 'Page 1: Welcome' },
  { page: 2, label: 'Page 2: Assemble' }
] as const
export type WelcomePageNumber = (typeof WELCOME_PAGES)[number]['page']
