import { Component, type ErrorInfo, type ReactNode } from 'react'

interface FigureGridErrorBoundaryProps {
  // a new value (the figure's contents after an Undo or any edit, another figure opened) clears the message and tries to draw again
  resetKey: unknown
  children: ReactNode
}

interface FigureGridErrorBoundaryState {
  error: Error | null
  resetKey: unknown
}

export const FIGURE_GRID_ERROR_MESSAGE = 'This part of the figure could not be drawn. Undo, or delete the row.'

// Prompt 222 (MG-1) - the safety net around the figure grid. A render error in the grid (before this, a click on a cell that the stored data had
// left without a drawn cell blanked the WHOLE window: React unmounts the entire tree on an uncaught error) now shows a short message in the grid
// area; the rest of the app (the figure list, the top bar's Undo) keeps working. The error goes to the main log (a renderer console error is
// forwarded to the main process's log, src/main/index.ts).
export class FigureGridErrorBoundary extends Component<FigureGridErrorBoundaryProps, FigureGridErrorBoundaryState> {
  state: FigureGridErrorBoundaryState = { error: null, resetKey: this.props.resetKey }

  static getDerivedStateFromError(error: Error): Partial<FigureGridErrorBoundaryState> {
    return { error }
  }

  static getDerivedStateFromProps(props: FigureGridErrorBoundaryProps, state: FigureGridErrorBoundaryState): Partial<FigureGridErrorBoundaryState> | null {
    if (props.resetKey !== state.resetKey) return { error: null, resetKey: props.resetKey }
    return null
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[figure grid] could not be drawn: ${error.stack ?? error.message}${info.componentStack ? `\ncomponent stack:${info.componentStack}` : ''}`)
  }

  render(): ReactNode {
    if (this.state.error) {
      return (
        <div className="bs-figure-grid-error" role="alert">
          {FIGURE_GRID_ERROR_MESSAGE}
        </div>
      )
    }
    return this.props.children
  }
}
