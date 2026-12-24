// Prompt 243 (IR-11): Vite's `?raw` import - the file's text as a string, bundled into the main process build (the offline verifier page).
declare module '*.html?raw' {
  const content: string
  export default content
}
