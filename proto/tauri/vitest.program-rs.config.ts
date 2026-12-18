import path from 'node:path'
import { defineConfig } from 'vitest/config'

const shimPath = path.resolve(__dirname, 'scripts/program-rs-shim.ts')
const origPath = path.resolve(__dirname, '../../src/shared/program.ts')

export default defineConfig({
  root: path.resolve(__dirname, '../..'),
  plugins: [
    {
      name: 'redirect-program-to-rust',
      resolveId(source, importer) {
        if (!importer) return null
        if (path.resolve(importer) === shimPath) return null
        if (source === './program' && path.resolve(importer).endsWith('program.test.ts')) {
          return shimPath
        }
        return null
      }
    }
  ],
  test: {
    include: ['src/shared/program.test.ts'],
    environment: 'node'
  },
  resolve: {
    alias: {
      __orig_program__: origPath
    }
  }
})
