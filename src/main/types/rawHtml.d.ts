// Prompt 243 (IR-11): Vite's `?raw` import - the file's text as a string, bundled into the main process build (the offline verifier page).
declare module '*.html?raw' {
  const content: string
  export default content
}

// Wave 296 P304 (LG): electron-vite's `?asset` import - the path of a file copied next to the main bundle.
declare module '*?asset' {
  const path: string
  export default path
}
