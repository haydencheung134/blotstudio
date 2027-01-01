import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'

export default tseslint.config(
  { ignores: ['out/', 'out-scripts/', 'out-scripts-*/', 'release/', 'node_modules/', 'test-corpus/', 'Raw file examples/', 'floorplan/', '.claude/', 'archive/'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
      // Flags the sanctioned "fetch on mount" effect pattern (an async call that eventually
      // setStates) as if it were synchronous derived-state-in-effect; too strict for IPC-backed
      // data loading used throughout this app (e.g. useFilesystemTree's initial refresh()).
      'react-hooks/set-state-in-effect': 'off'
    }
  }
)
