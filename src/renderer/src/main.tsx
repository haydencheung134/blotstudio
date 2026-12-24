import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './styles/tokens.css'
import './styles/buttons.css'
import './styles/motion-in-place.css'
import { applyMirroredTheme, loadSavedTheme } from './state/theme'
import { applyMirroredMotion, loadSavedMotion } from './state/motion'
import { installMotionInPlace } from './state/motionInPlace'
import { applyMirroredFigureEditorBackground, loadSavedFigureEditorBackground } from './state/figureEditorBackground'

// TH-2: the mirrored theme before the first render, then the saved setting
applyMirroredTheme()
loadSavedTheme()
// MOT-3 (Prompt 276): the mirrored Motion setting before the first render, then the saved one
applyMirroredMotion()
loadSavedMotion()
// K-4 (Prompt 285): the figure editor's background (White, classic by default), mirrored before the first render, then the saved one
applyMirroredFigureEditorBackground()
loadSavedFigureEditorBackground()
// MOT-4, MOT-7, MOT-8 (Prompt 280): menu origins, closing fades, drag lift and thumbnail fades for every component
installMotionInPlace()

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
