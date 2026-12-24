// §10.6.2 - "Send chart to figure" from the Quantify results strip: a one-shot request the App-level dialog (SendChartDialog) answers.
// Same shape as navigateToFigure's chooser: nothing is lifted into App state.
export interface SendChartRequest {
  imageId: string
  // The Value the Quantify bar graph is showing (omitted = the source's default).
  value?: 'raw' | 'bs' | 'normalised' | 'scaled'
}

type Listener = (request: SendChartRequest | null) => void
const listeners = new Set<Listener>()

export function subscribeSendChart(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function requestSendChart(request: SendChartRequest): void {
  for (const listener of listeners) listener(request)
}
