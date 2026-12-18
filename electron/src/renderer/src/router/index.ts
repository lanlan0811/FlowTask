import { createRouter, createWebHashHistory } from 'vue-router'
import TaskView from '@/views/TaskView.vue'
import TaskDetailView from '@/views/TaskDetailView.vue'
import AIChatView from '@/views/AIChatView.vue'
import BrainstormView from '@/views/BrainstormView.vue'
import McpView from '@/views/McpView.vue'
import LogView from '@/views/LogView.vue'
import SettingsView from '@/views/SettingsView.vue'
import NotFoundView from '@/views/NotFoundView.vue'

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    {
      path: '/',
      name: 'task',
      component: TaskView
    },
    {
      path: '/tasks/:id',
      name: 'task-detail',
      component: TaskDetailView,
      props: true
    },
    {
      path: '/ai-chat',
      name: 'ai-chat',
      component: AIChatView
    },
    {
      path: '/brainstorm',
      name: 'brainstorm',
      component: BrainstormView
    },
    {
      path: '/mcp',
      name: 'mcp',
      component: McpView
    },
    {
      path: '/logs',
      name: 'logs',
      component: LogView
    },
    {
      path: '/ai-logs',
      redirect: '/logs'
    },
    {
      path: '/request-logs',
      redirect: '/logs'
    },
    {
      path: '/settings',
      name: 'settings',
      component: SettingsView
    },
    {
      path: '/:catchAll(.*)*',
      name: 'not-found',
      component: NotFoundView
    }
  ]
})

export default router
