import { createApp } from 'vue'
import { createPinia } from 'pinia'
import FloatBall from './components/FloatBall.vue'
import 'element-plus/dist/index.css'
import 'element-plus/theme-chalk/dark/css-vars.css'

const app = createApp(FloatBall)
app.use(createPinia())
app.mount('#app')
