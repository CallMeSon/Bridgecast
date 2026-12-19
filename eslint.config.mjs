import { defineConfig } from 'eslint/config'
import tseslint from '@electron-toolkit/eslint-config-ts'
import eslintConfigPrettier from '@electron-toolkit/eslint-config-prettier'
import eslintPluginReact from 'eslint-plugin-react'
import eslintPluginReactHooks from 'eslint-plugin-react-hooks'
import eslintPluginReactRefresh from 'eslint-plugin-react-refresh'

export default defineConfig(
  { ignores: ['**/node_modules', '**/dist', '**/out', 'site/release', 'tauri/**'] },
  tseslint.configs.recommended,
  eslintPluginReact.configs.flat.recommended,
  eslintPluginReact.configs.flat['jsx-runtime'],
  {
    settings: {
      react: {
        version: 'detect'
      }
    }
  },
  {
    files: ['**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': eslintPluginReactHooks,
      'react-refresh': eslintPluginReactRefresh
    },
    rules: {
      ...eslintPluginReactHooks.configs.recommended.rules,
      ...eslintPluginReactRefresh.configs.vite.rules
    }
  },
  {
    // Plain JS is not TypeScript: Node helpers (scripts, e2e, native), the landing site's
    // browser scripts, and the gitignored .superpowers/ scratch workspace.
    files: [
      'e2e/**/*.mjs',
      'scripts/**/*.mjs',
      'native/**/*.mjs',
      'site/**/*.js',
      '.superpowers/**'
    ],
    rules: { '@typescript-eslint/explicit-function-return-type': 'off' }
  },
  {
    // Verbatim Untitled UI CLI output: kept unmodified per owner rule (no stylistic edits).
    files: [
      'src/renderer/src/components/ui-v2/application/**/*.{ts,tsx}',
      'src/renderer/src/components/ui-v2/base/**/*.{ts,tsx}',
      'src/renderer/src/components/ui-v2/foundations/**/*.{ts,tsx}',
      'src/renderer/src/components/ui-v2/shared-assets/**/*.{ts,tsx}'
    ],
    rules: {
      '@typescript-eslint/explicit-function-return-type': 'off',
      // CLI files keep unused upstream props (e.g. `_isRequired`) on purpose.
      '@typescript-eslint/no-unused-vars': 'off',
      'react-refresh/only-export-components': 'off',
      'react/prop-types': 'off'
    }
  },
  eslintConfigPrettier
)
