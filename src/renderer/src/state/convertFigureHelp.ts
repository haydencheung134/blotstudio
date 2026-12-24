// Prompt 306 (spec Rev 338 AF-3) - opening the help page `Convert an old figure with AI` from anywhere (the `?` window, Settings > AI assistants, an image's right-click
// `Convert to figure with AI…`). With an image, the page shows the request with its name filled in. App.tsx owns the one page.
export interface ConvertFigureHelpRequest {
  imageName?: string
  imageId?: string // the name is looked up when only the id is known (the crop browser's card)
}

const listeners = new Set<(request: ConvertFigureHelpRequest) => void>()

export function requestConvertFigureHelp(request: ConvertFigureHelpRequest = {}): void {
  for (const listener of listeners) listener(request)
}

export function subscribeConvertFigureHelp(listener: (request: ConvertFigureHelpRequest) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
