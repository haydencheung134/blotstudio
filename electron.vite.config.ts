import { resolve } from 'path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    // Prompt 229 (spec 10D AI-13): a second main entry, the read-only MCP server (out/main/mcp.js), run by the app's own executable with ELECTRON_RUN_AS_NODE=1
    build: {
      rollupOptions: {
        input: {
          index: resolve('src/main/index.ts'),
          mcp: resolve('src/main/mcp/server.ts')
        },
        // two inputs would move chunks into chunks/; keep the one-entry layout (out/main/<name>-<hash>.js) so the app's own build is unchanged
        output: { chunkFileNames: '[name]-[hash].js' }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()]
  },
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src')
      }
    },
    plugins: [react()]
  }
})
