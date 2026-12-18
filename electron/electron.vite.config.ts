import { resolve } from 'path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import vue from '@vitejs/plugin-vue'
import AutoImport from 'unplugin-auto-import/vite'
import Components from 'unplugin-vue-components/vite'
import { ElementPlusResolver } from 'unplugin-vue-components/resolvers'

// 判断是否为 demo 模式构建
const IS_DEMO = process.env.DEMO_MODE === 'true'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        external: [/^\.\.\/server\/.*/],
        // demo 模式下 main 进程不需要构建（由 out/server/main.js 替代）
        // 指向空占位文件，避免打包依赖 Electron 的主进程代码
        ...(IS_DEMO ? { input: resolve('src/main/demo-stub.ts') } : {})
      }
    }
  },
  preload: {
    // demo 模式下不使用 externalizeDepsPlugin（否则 alias 不会生效）
    // 改用 resolve.alias 将 electron 映射到 stub 模块
    plugins: IS_DEMO ? [] : [externalizeDepsPlugin()],
    resolve: {
      alias: IS_DEMO
        ? {
            electron: resolve('src/main/electron-stub.ts'),
            '@electron-toolkit/preload': resolve('src/main/electron-stub.ts')
          }
        : undefined
    },
    define: {
      // 注入 demo 模式标记到 preload 运行时
      'import.meta.env.VITE_DEMO_MODE': JSON.stringify(IS_DEMO ? 'true' : 'false')
    }
  },
  renderer: {
    resolve: {
      alias: {
        '@': resolve('src/renderer/src')
      }
    },
    define: {
      // 注入 demo 模式标记到渲染进程
      'import.meta.env.VITE_DEMO_MODE': JSON.stringify(IS_DEMO ? 'true' : 'false')
    },
    plugins: [
      vue(),
      AutoImport({
        resolvers: [ElementPlusResolver()],
        imports: ['vue', 'vue-router', 'pinia']
      }),
      Components({
        resolvers: [ElementPlusResolver()]
      })
    ],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/renderer/index.html'),
          widget: resolve(__dirname, 'src/renderer/src/widget.html')
        }
      }
    }
  }
})
