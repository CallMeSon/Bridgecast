import { defineConfig } from 'eslint/config'
import tseslint from '@electron-toolkit/eslint-config-ts'
import eslintConfigPrettier from '@electron-toolkit/eslint-config-prettier'
import eslintPluginReact from 'eslint-plugin-react'
import eslintPluginReactHooks from 'eslint-plugin-react-hooks'
import eslintPluginReactRefresh from 'eslint-plugin-react-refresh'

export default defineConfig(
  { ignores: ['**/node_modules', '**/dist', '**/out', 'site/release'] },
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
    // Verbatim Untitled CLI output (ui-v2/base, application, foundations, shared-assets):
    // the owner rule forbids editing these files, so rules that only an edit inside the
    // component could satisfy are off for them. Wrappers and the gallery stay fully linted.
    files: [
      'src/renderer/src/components/ui-v2/{base,application,foundations,shared-assets}/**/*.{ts,tsx}'
    ],
    rules: {
      '@typescript-eslint/explicit-function-return-type': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
      'react-refresh/only-export-components': 'off'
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
  eslintConfigPrettier
)
