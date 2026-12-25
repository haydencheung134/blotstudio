import type { JSX } from 'react'
import { Mascot } from '../welcome/Mascot'

// Prompt 318 (AL-1): the winking membrane mascot. Prompt 317 made the one shared mascot component (components/welcome/Mascot.tsx); this is its `wink` variant.
function AssembleMascot({ size = 72 }: { size?: number }): JSX.Element {
  return <Mascot size={size} variant="wink" className="bs-al-mascot" />
}

export default AssembleMascot
