import { defineStore } from 'pinia'

export const useThemeStore = defineStore('theme', {
  state: () => ({
    isDark: (() => {
      const stored = localStorage.getItem('theme-isDark')
      if (stored !== null) return stored === 'true'
      return window.matchMedia('(prefers-color-scheme: dark)').matches
    })()
  }),
  getters: {},
  actions: {
    toggleTheme() {
      this.isDark = !this.isDark
      this.applyTheme()
    },
    applyTheme() {
      document.documentElement.classList.toggle('dark', this.isDark)
      localStorage.setItem('theme-isDark', String(this.isDark))
    },
    initTheme() {
      this.applyTheme()
    }
  }
})
