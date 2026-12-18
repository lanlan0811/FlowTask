import { createApp } from 'vue'
import { createPinia } from 'pinia'
import router from './router'
import App from './App.vue'
import './styles/global.css'
import 'element-plus/dist/index.css'
import 'element-plus/theme-chalk/dark/css-vars.css'
import { initDemoApi } from './utils/demo-api'

// demo 模式下手动初始化 window.api（浏览器无 preload）
initDemoApi()

const app = createApp(App)
app.use(createPinia())
app.use(router)
app.mount('#app')
