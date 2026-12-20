import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..')
const rendererRoot = path.resolve(repoRoot, 'src/renderer/src')
const sharedIpcOrig = path.resolve(repoRoot, 'src/shared/ipc.ts')
const sharedIpcTauri = path.resolve(__dirname, 'src/ipc-tauri.ts')
const streamLayerOrig = path.resolve(rendererRoot, 'components/StreamLayer.tsx')
const streamLayerTauri = path.resolve(__dirname, 'src/TauriStreamLayer.tsx')
const webPrecaptureOrig = path.resolve(rendererRoot, 'components/WebPrecapture.tsx')
const webPrecaptureTauri = path.resolve(__dirname, 'src/TauriWebPrecapture.tsx')

export default defineConfig({
  root: __dirname,
  clearScreen: false,
  plugins: [
    {
      name: 'bridgecast-tauri-overrides',
      enforce: 'pre',
      resolveId(source, importer) {
        if (!importer) return null
        const cleanImporter = path.resolve(importer.split('?')[0])
        if (
          cleanImporter === sharedIpcTauri ||
          cleanImporter === streamLayerTauri ||
          cleanImporter === webPrecaptureTauri
        ) {
          return null
        }
        if (source.endsWith('/shared/ipc') || source.endsWith('/shared/ipc.ts') || source === './ipc') {
          const resolved = path.resolve(path.dirname(cleanImporter), source)
          const withTs = resolved.endsWith('.ts') ? resolved : `${resolved}.ts`
          if (withTs === sharedIpcOrig) return sharedIpcTauri
        }
        if (source === './StreamLayer' || source.endsWith('/StreamLayer') || source.endsWith('/StreamLayer.tsx')) {
          const resolved = path.resolve(path.dirname(cleanImporter), source)
          const withTsx = resolved.endsWith('.tsx') ? resolved : `${resolved}.tsx`
          if (withTsx === streamLayerOrig) return streamLayerTauri
        }
        if (
          source === './WebPrecapture' ||
          source.endsWith('/WebPrecapture') ||
          source.endsWith('/WebPrecapture.tsx')
        ) {
          const resolved = path.resolve(path.dirname(cleanImporter), source)
          const withTsx = resolved.endsWith('.tsx') ? resolved : `${resolved}.tsx`
          if (withTsx === webPrecaptureOrig) return webPrecaptureTauri
        }
        return null
      }
    },
    react(),
    tailwindcss()
  ],
  resolve: {
    alias: {
      '@renderer': rendererRoot
    }
  },
  server: {
    port: 1420,
    strictPort: true,
    fs: {
      allow: [repoRoot]
    }
  },
  build: {
    outDir: path.resolve(__dirname, 'dist'),
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: {
      input: {
        index: path.resolve(__dirname, 'index.html'),
        popout: path.resolve(__dirname, 'popout.html')
      }
    }
  }
})
