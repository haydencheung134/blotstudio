// Prompt 217 (spec Rev 301 TU-45) - the menus the tutorial opens without a real press. Nothing here sends an event or runs a menu entry:
//   - `Finish ▾` (FigureGridCanvas listens): opened by a demo (UI-only: the list takes no press while the demo owns it, and closes when the demo or the step ends), or
//     opened pinned for the user when a step takes the press on `Finish` for itself (an expect entry with `opens`);
//   - a right-click menu at a point: the parts of the app that own a right-click menu register a provider that returns the entries for a viewport point (the same
//     entries their own right-click shows, built without changing any selection); the demo shows them through the shared context menu as a demo-owned menu.
//   - a row's hover look (`hoverRow`): the row carries `data-demo-hover` while the demo rests on it; the row's CSS gives it the :hover look.
import type { DemoMenu } from '../../../shared/tutorialDemo'
import { hideDemoContextMenu, showDemoContextMenu, type ContextMenuEntry } from './contextMenu'

export interface TutorialMenuRequest {
  menu: DemoMenu
  open: boolean
  demo: boolean // true: opened by the demo (UI-only, takes no press); false: opened for the user (an ordinary pinned menu)
}
const menuListeners = new Set<(request: TutorialMenuRequest) => void>()
const openMenus = new Map<DemoMenu, boolean>() // the menus the tutorial has open now (value: demo-owned)
export function requestTutorialMenu(request: TutorialMenuRequest): void {
  if (!request.open && request.demo && openMenus.get(request.menu) === false) return // the demo never closes a menu the user has (it was reopened for them)
  if (request.open) openMenus.set(request.menu, request.demo)
  else openMenus.delete(request.menu)
  for (const listener of menuListeners) listener(request)
}
export function subscribeTutorialMenu(listener: (request: TutorialMenuRequest) => void): () => void {
  menuListeners.add(listener)
  return () => menuListeners.delete(listener)
}
// every menu the tutorial opened is closed (the step changed, or the demo ended); `demoOnly` closes only the demo's own
export function closeTutorialMenus(demoOnly = false): void {
  for (const [menu, demo] of [...openMenus]) if (!demoOnly || demo) requestTutorialMenu({ menu, open: false, demo })
}

// ----- right-click menus at a point -----
export type DemoContextProvider = (x: number, y: number) => ContextMenuEntry[] | null
const providers = new Set<DemoContextProvider>()
export function registerDemoContextMenu(provider: DemoContextProvider): () => void {
  providers.add(provider)
  return () => providers.delete(provider)
}
// opens (demo-owned) the right-click menu of whatever is at (x, y); false when nothing there has one
export function openDemoContextMenu(x: number, y: number): boolean {
  for (const provider of providers) {
    const entries = provider(x, y)
    if (entries && entries.length > 0) {
      showDemoContextMenu(x, y, entries)
      return true
    }
  }
  return false
}
export function closeDemoContextMenu(): void {
  hideDemoContextMenu()
}

// ----- a row's hover look -----
let hovered: Element | null = null
export function setDemoHover(el: Element | null): void {
  if (el === hovered) return
  hovered?.removeAttribute('data-demo-hover')
  hovered = el
  hovered?.setAttribute('data-demo-hover', 'true')
}
