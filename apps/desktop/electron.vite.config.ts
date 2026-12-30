import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const PRODUCTION_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: flowtask-wallpaper:",
  "media-src 'self' flowtask-wallpaper:",
  "font-src 'self' data:",
  "connect-src 'self' flowtask-wallpaper:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'"
].join('; ')

const DEVELOPMENT_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: flowtask-wallpaper:",
  "media-src 'self' flowtask-wallpaper:",
  "font-src 'self' data:",
  "connect-src 'self' flowtask-wallpaper: ws: http://localhost:* http://127.0.0.1:*",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'"
].join('; ')

function cspPlugin(): Plugin {
  let isDev = false
  return {
    name: 'flowtask-csp',
    configResolved(config) {
      isDev = config.command === 'serve'
    },
    transformIndexHtml(html) {
      const meta = `<meta http-equiv="Content-Security-Policy" content="${isDev ? DEVELOPMENT_CSP : PRODUCTION_CSP}" />`
      return html.replace('</head>', `${meta}\n</head>`)
    }
  }
}

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          backend: resolve(__dirname, 'src/main/backend-entry.ts'),
          'wallpaper-decode-worker': resolve(
            __dirname,
            'src/main/appearance/decode-worker.ts'
          )
        },
        external: ['better-sqlite3', '@napi-rs/image', 'gifuct-js', 'heic-decode']
      }
    }
  },
  preload: {
    build: {
      rollupOptions: {
        output: {
          format: 'cjs',
          entryFileNames: '[name].js'
        }
      }
    }
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    resolve: {
      alias: {
        '@': resolve(__dirname, 'src/renderer/src')
      }
    },
    plugins: [react(), tailwindcss(), cspPlugin()],
    build: {
      outDir: resolve(__dirname, 'out/renderer'),
      emptyOutDir: true
    }
  }
})
