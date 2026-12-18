import { createApp } from 'vue'
import { createPinia } from 'pinia'
import router from './router'
import App from './App.vue'
import { invalidateApiTokenCache } from './api/base'
import './styles/global.css'
import 'element-plus/dist/index.css'
import 'element-plus/theme-chalk/dark/css-vars.css'

const app = createApp(App)
app.use(createPinia())
app.use(router)
app.mount('#app')

// 主进程重置访问令牌后刷新渲染端缓存
if (typeof window !== 'undefined' && (window as any).api?.onApiTokenChanged) {
  ;(window as any).api.onApiTokenChanged(() => {
    invalidateApiTokenCache()
  })
}
