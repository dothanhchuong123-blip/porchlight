import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { buildServiceWorkerSource } from './src/lib/pwaSw.ts'

function collectDistFiles(dir: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true })
  const out: string[] = []
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...collectDistFiles(full))
    } else if (entry.isFile()) {
      out.push(full)
    }
  }
  return out
}

function porchlightServiceWorkerPlugin(): Plugin {
  let outDir = resolve('dist')
  return {
    name: 'porchlight-service-worker',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir)
    },
    closeBundle() {
      const files = collectDistFiles(outDir)
        .filter((file) => {
          const rel = relative(outDir, file).replace(/\\/g, '/')
          return rel !== 'sw.js' && !rel.endsWith('.map') && !rel.endsWith('.txt')
        })
        .sort()

      const hash = createHash('sha256')
      const precacheUrls: string[] = []
      for (const file of files) {
        const rel = `/${relative(outDir, file).replace(/\\/g, '/')}`
        precacheUrls.push(rel)
        hash.update(rel)
        hash.update(readFileSync(file))
      }

      const version = hash.digest('hex').slice(0, 8)
      const swSource = buildServiceWorkerSource(precacheUrls, version)
      writeFileSync(join(outDir, 'sw.js'), swSource, 'utf8')
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), porchlightServiceWorkerPlugin()],
  build: {
    chunkSizeWarningLimit: 600,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'react-vendor',
              test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/,
            },
            {
              name: 'firebase-firestore',
              test: /[\\/]node_modules[\\/](@firebase[\\/]firestore|firebase[\\/]firestore)[\\/]/,
            },
            {
              name: 'firebase-core',
              test: /[\\/]node_modules[\\/](@firebase|firebase)[\\/]/,
            },
          ],
        },
      },
    },
  },
})
