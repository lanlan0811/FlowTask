<script setup lang="ts">
import { useThemeStore } from '@/stores/theme'
import { useAppStore } from '@/stores/app'
import { useAIStore } from '@/stores/ai'
import { useOnboardingStore } from '@/stores/onboarding'
import { useNotificationStore } from '@/stores/notification'
import { ElMessage } from 'element-plus'
import { Sunny, Moon } from '@element-plus/icons-vue'
import { ref, reactive, computed, onMounted, onUnmounted, watch } from 'vue'
import { useRoute } from 'vue-router'
import UpdatePromptDialog from '@/components/UpdatePromptDialog.vue'

const themeStore = useThemeStore()
const appStore = useAppStore()
const aiStore = useAIStore()
const onboardingStore = useOnboardingStore()
const notificationStore = useNotificationStore()
const route = useRoute()

// 设置选项卡激活状态：支持通过路由 query 参数 ?tab=ai 激活指定选项卡
const activeTab = ref<string>((route.query.tab as string) || 'general')
watch(
  () => route.query.tab,
  (tab) => {
    if (typeof tab === 'string' && ['general', 'ai', 'notification', 'about'].includes(tab)) {
      activeTab.value = tab
    }
  }
)

function handleOpenDevTools() {
  window.api.openDevTools()
}

// ===== AI 配置 =====
const showApiKey = ref(false)
const testing = ref(false)
const savingProvider = ref(false)
const aiForm = reactive({
  apiKey: aiStore.apiKey,
  provider: aiStore.currentProvider as import('@/stores/ai').ProviderId,
  apiEndpoint: aiStore.apiEndpoint,
  model: aiStore.currentModel,
  enableThinking: aiStore.modelParams.enableThinking !== false,
  temperature: aiStore.modelParams.temperature,
  maxTokens: aiStore.modelParams.maxTokens
})

const maxClarifyRounds = ref(aiStore.maxClarifyRounds)

/** 当前厂商元信息 */
const currentProviderMeta = computed(() =>
  aiStore.providers.find(p => p.id === aiForm.provider)
)

/** 当前可用模型列表 */
const availableModels = computed(() => {
  const meta = currentProviderMeta.value
  if (meta && meta.availableModels.length > 0) return meta.availableModels
  return [{ label: 'Agnes 2.0 Flash', value: 'agnes-2.0-flash' }]
})

/** 是否支持思考链 */
const supportsThinking = computed(() => currentProviderMeta.value?.supportsThinking ?? true)

/** 厂商选项列表 */
const providerOptions = computed(() => {
  if (aiStore.providers.length > 0) {
    return aiStore.providers.map(p => ({ label: p.name, value: p.id }))
  }
  return [{ label: 'Agnes AI', value: 'agnes' as import('@/stores/ai').ProviderId }]
})

/** 切换厂商时同步默认端点和模型 */
function handleProviderChange() {
  const meta = aiStore.providers.find(p => p.id === aiForm.provider)
  if (meta) {
    aiForm.apiEndpoint = meta.defaultEndpoint
    aiForm.model = meta.defaultModel
    const keyCfg = aiStore.providerConfig?.providers?.[aiForm.provider]
    if (keyCfg) {
      if (keyCfg.apiEndpoint) aiForm.apiEndpoint = keyCfg.apiEndpoint
      if (keyCfg.model) aiForm.model = keyCfg.model
    }
  }
}

/** 测试连接 */
async function handleTestConnection() {
  if (!aiForm.apiKey.trim()) {
    ElMessage.warning('请先填写 API Key')
    return
  }
  testing.value = true
  try {
    const result = await aiStore.testProviderConnection(
      aiForm.provider,
      aiForm.apiKey.trim(),
      aiForm.apiEndpoint.trim(),
      aiForm.model
    )
    if (result.success) {
      ElMessage.success(result.message || '连接成功')
    } else {
      ElMessage.error(result.message || '连接失败')
    }
  } catch (err) {
    ElMessage.error(`测试失败: ${(err as Error).message}`)
  } finally {
    testing.value = false
  }
}

/** 保存厂商配置 */
async function handleSaveProviderConfig() {
  if (!aiForm.apiKey.trim()) {
    ElMessage.warning('API Key 不能为空')
    return
  }
  savingProvider.value = true
  try {
    aiStore.setApiEndpoint(aiForm.apiEndpoint.trim())
    aiStore.setApiKey(aiForm.apiKey.trim())
    aiStore.setModel(aiForm.model)

    if (aiForm.provider !== aiStore.currentProvider) {
      await aiStore.setProvider(aiForm.provider)
    }

    await aiStore.saveProviderKeyConfig(aiForm.provider, {
      apiKey: aiForm.apiKey.trim(),
      apiEndpoint: aiForm.apiEndpoint.trim(),
      model: aiForm.model,
      enabled: true
    })

    await aiStore.updateModelParams({
      enableThinking: aiForm.enableThinking,
      temperature: aiForm.temperature,
      maxTokens: aiForm.maxTokens
    })

    ElMessage.success('AI 配置已保存')
  } catch (err) {
    ElMessage.error(`保存失败: ${(err as Error).message}`)
  } finally {
    savingProvider.value = false
  }
}

function handleMaxClarifyRoundsChange(value: number) {
  aiStore.setMaxClarifyRounds(value)
  maxClarifyRounds.value = aiStore.maxClarifyRounds
  ElMessage.success(`最大澄清次数已设为 ${maxClarifyRounds.value} 轮`)
}

// ===== 深色模式 =====
function handleThemeChange() {
  themeStore.toggleTheme()
  ElMessage.success(themeStore.isDark ? '已切换为深色模式' : '已切换为浅色模式')
}

// ===== 开放本地服务 API =====
const localIpAddresses = ref<string[]>([])

async function loadLocalIpAddresses(): Promise<void> {
  try {
    localIpAddresses.value = await window.api.getLocalIpAddresses()
  } catch {
    localIpAddresses.value = []
  }
}

async function handleExposeApiChange(value: boolean): Promise<void> {
  const success = await appStore.setExposeApi(value)
  if (success) {
    ElMessage.success(value ? '已开放本地服务 API，局域网设备可访问' : '已关闭本地服务 API，仅本机可访问')
    if (value) {
      await loadLocalIpAddresses()
    }
  } else {
    ElMessage.error('切换服务配置失败，请重试')
  }
}

// ===== 自启动 =====
const autoLaunchEnabled = ref(false)

onMounted(async () => {
  autoLaunchEnabled.value = await window.api.getAutoLaunch()
  // 若已开放本地服务 API，加载局域网 IP 用于展示外部访问地址
  if (appStore.exposeApi) {
    await loadLocalIpAddresses()
  }
})

async function handleAutoLaunchChange(enabled: boolean): Promise<void> {
  await window.api.setAutoLaunch(enabled)
  autoLaunchEnabled.value = await window.api.getAutoLaunch()
  ElMessage.success(enabled ? '已开启开机自启' : '已关闭开机自启')
}

// ===== 通知设置 =====
/**
 * 通知设置变更处理：实时持久化到后端
 */
async function handleNotificationSettingChange(field: 'taskCreate' | 'taskUpdate' | 'taskVerify' | 'system' | 'silentEnabled', value: boolean): Promise<void> {
  await notificationStore.updateSettings({ [field]: value })
  ElMessage.success('通知设置已保存')
}

/**
 * 静默时段变更处理
 */
let silentTimer: ReturnType<typeof setTimeout> | null = null
async function handleSilentPeriodChange(): Promise<void> {
  if (silentTimer) clearTimeout(silentTimer)
  silentTimer = setTimeout(async () => {
    await notificationStore.updateSettings({
      silentStart: notificationStore.settings.silentStart,
      silentEnd: notificationStore.settings.silentEnd
    })
    ElMessage.success('静默时段已保存')
  }, 300)
}

// ===== 自动更新 =====
const appVersion = window.api.getVersion()
const checkingUpdate = ref(false)
const updateAvailable = ref(false)
const updateDownloading = ref(false)
const updateDownloaded = ref(false)
const updateProgress = ref(0)
const updateVersion = ref('')
const updateError = ref('')
const updateResultVisible = ref(false)
const updateResultType = ref<'success' | 'error' | ''>('')
const updateResultMessage = ref('')

/** 手动检查结果缓存（用于下载时获取 URL/SHA256） */
const pendingCheckResult = ref<{
  url: string
  sha256: string
  latestVersion: string
} | null>(null)
let lastCheckTime = 0
const CHECK_RATE_LIMIT = 30000

const showUpdatePrompt = ref(false)
const pendingUpdateVersion = ref('')
const pendingUpdateNotes = ref('')
const pendingUpdateCritical = ref(false)

// 更新配置（A4.3）
const updateConfig = ref({
  enableAutoCheck: true,
  checkIntervalHours: 24,
  lastCheckTime: null as string | null,
  skippedVersions: [] as string[]
})
const loadingUpdateConfig = ref(false)

async function loadUpdateConfig(): Promise<void> {
  loadingUpdateConfig.value = true
  try {
    const cfg = await window.api.getUpdateConfig()
    updateConfig.value = {
      enableAutoCheck: (cfg as any).enableAutoCheck ?? true,
      checkIntervalHours: (cfg as any).checkIntervalHours ?? 24,
      lastCheckTime: (cfg as any).lastCheckTime ?? null,
      skippedVersions: Array.isArray((cfg as any).skippedVersions) ? (cfg as any).skippedVersions : []
    }
  } catch {
    // 使用默认值
  } finally {
    loadingUpdateConfig.value = false
  }
}

async function handleEnableAutoCheckChange(val: boolean): Promise<void> {
  try {
    await window.api.setUpdateConfig({ enableAutoCheck: val })
    updateConfig.value.enableAutoCheck = val
  } catch {
    ElMessage.error('保存自动检查设置失败')
  }
}

async function handleCheckIntervalChange(val: number): Promise<void> {
  try {
    const intervalMs = val * 60 * 60 * 1000
    await window.api.setUpdateConfig({ checkInterval: intervalMs, checkIntervalHours: val })
    updateConfig.value.checkIntervalHours = val
    ElMessage.success(`检查间隔已设为每 ${val} 小时`)
  } catch {
    ElMessage.error('保存检查间隔失败')
  }
}

const formattedLastCheckTime = computed(() => {
  const t = updateConfig.value.lastCheckTime
  if (!t) return '从未检查'
  const diff = Date.now() - new Date(t).getTime()
  if (diff < 60000) return '刚刚'
  if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前`
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前`
  return `${Math.floor(diff / 86400000)} 天前`
})

async function handleRemoveSkippedVersion(version: string): Promise<void> {
  try {
    await window.api.removeSkippedVersion(version)
    updateConfig.value.skippedVersions = updateConfig.value.skippedVersions.filter(v => v !== version)
    ElMessage.success(`已取消跳过版本 v${version}`)
  } catch {
    ElMessage.error('取消跳过失败')
  }
}

async function handleCheckUpdate(): Promise<void> {
  const now = Date.now()
  if (now - lastCheckTime < CHECK_RATE_LIMIT) {
    const remaining = Math.ceil((CHECK_RATE_LIMIT - (now - lastCheckTime)) / 1000)
    ElMessage.warning(`请 ${remaining} 秒后再检查`)
    return
  }
  lastCheckTime = now

  checkingUpdate.value = true
  updateAvailable.value = false
  updateError.value = ''
  updateResultVisible.value = false

  try {
    const result = await window.api.checkForUpdates()
    if ('error' in result) {
      if (result.error === 'RATE_LIMITED') {
        ElMessage.warning(result.message)
      } else {
        updateError.value = result.message || '检查更新失败'
      }
      return
    }

    const manualResult = result as { hasUpdate: boolean; latestVersion: string; releaseNotes: string; isCritical: boolean; url: string; sha256: string }
    if (manualResult.hasUpdate) {
      updateAvailable.value = true
      updateVersion.value = manualResult.latestVersion
      pendingCheckResult.value = {
        url: manualResult.url,
        sha256: manualResult.sha256,
        latestVersion: manualResult.latestVersion
      }
      // 触发更新提示弹窗
      pendingUpdateVersion.value = manualResult.latestVersion
      pendingUpdateNotes.value = manualResult.releaseNotes
      pendingUpdateCritical.value = manualResult.isCritical
      showUpdatePrompt.value = true
    } else {
      updateResultVisible.value = true
      updateResultType.value = 'success'
      updateResultMessage.value = '当前已是最新版本'
      setTimeout(() => { updateResultVisible.value = false }, 3000)
    }
  } catch {
    updateError.value = '检查更新失败，请稍后重试'
  } finally {
    checkingUpdate.value = false
  }
}

function handleUpdatePromptAction(action: 'download' | 'later' | 'skip'): void {
  if (action === 'download') {
    handleDownloadUpdate()
  }
}

async function handleDownloadUpdate(): Promise<void> {
  updateDownloading.value = true
  updateError.value = ''

  if (pendingCheckResult.value) {
    const result = await window.api.startDownload({
      url: pendingCheckResult.value.url,
      version: pendingCheckResult.value.latestVersion,
      expectedSha256: pendingCheckResult.value.sha256
    })
    if (!result.success) {
      updateError.value = result.error || '下载更新失败'
      updateDownloading.value = false
    }
  } else {
    const result = await window.api.downloadUpdate()
    if (!result) {
      updateError.value = '下载更新失败'
      updateDownloading.value = false
    }
  }
}

function handleInstallUpdate(): void {
  window.api.installUpdate()
}

// 监听更新事件
const ipcCleanups: Array<() => void> = []

onMounted(() => {
  ipcCleanups.push(window.api.onUpdateAvailable((info: any) => {
    const version = info.version || (info.manifest && info.manifest.version)
    if (version) {
      updateAvailable.value = true
      updateVersion.value = version
      pendingUpdateVersion.value = version
      pendingUpdateNotes.value = (info.manifest && info.manifest.releaseNotes) || ''
      pendingUpdateCritical.value = (info.manifest && info.manifest.isCritical) || false
      showUpdatePrompt.value = true
    }
  }))
  ipcCleanups.push(window.api.onUpdateNotAvailable(() => {
    updateResultVisible.value = true
    updateResultType.value = 'success'
    updateResultMessage.value = '当前已是最新版本'
    setTimeout(() => { updateResultVisible.value = false }, 3000)
  }))
  ipcCleanups.push(window.api.onUpdateError((error: any) => {
    updateError.value = typeof error === 'string' ? error : error.message || '更新出错'
    updateDownloading.value = false
  }))
  ipcCleanups.push(window.api.onUpdateConfigChanged((config: any) => {
    updateConfig.value = {
      enableAutoCheck: config.enableAutoCheck ?? true,
      checkIntervalHours: config.checkIntervalHours ?? 24,
      lastCheckTime: config.lastCheckTime ?? null,
      skippedVersions: Array.isArray(config.skippedVersions) ? config.skippedVersions : []
    }
  }))

  // A5：自定义下载事件监听
  ipcCleanups.push(window.api.onDownloadProgress((progress: any) => {
    if (progress.percent !== undefined) {
      updateProgress.value = Math.round(progress.percent)
    }
  }))
  ipcCleanups.push(window.api.onDownloadComplete(() => {
    updateDownloading.value = false
    updateDownloaded.value = true
  }))
  ipcCleanups.push(window.api.onDownloadError((data: { error?: string }) => {
    updateError.value = data.error || '下载失败'
    updateDownloading.value = false
  }))

  // 加载 AI 配置和多厂商配置
  if (aiStore.providers.length === 0) {
    aiStore.loadProviderConfig()
  }
  notificationStore.loadSettings()
  // 加载更新配置
  loadUpdateConfig()
})

onUnmounted(() => {
  while (ipcCleanups.length > 0) {
    const cleanup = ipcCleanups.pop()
    try {
      cleanup?.()
    } catch {
      // 静默处理
    }
  }
})
</script>

<template>
  <div class="settings-view">
    <div class="settings-content">
      <el-tabs v-model="activeTab">
        <el-tab-pane label="通用" name="general">
          <div class="settings-section">
            <h3 class="section-title">外观</h3>
            <div class="setting-item">
              <div class="setting-label">
                <span>深色模式</span>
                <span class="setting-desc">切换深色/浅色主题</span>
              </div>
              <el-switch
                :model-value="themeStore.isDark"
                :active-action-icon="Moon"
                :inactive-action-icon="Sunny"
                inline-prompt
                @change="handleThemeChange()"
              />
            </div>
          </div>
          <div class="settings-section">
            <h3 class="section-title">服务</h3>
            <!-- 本地模式：开放本地服务 API -->
            <div class="setting-item vertical-item">
              <div class="setting-label">
                <span>开放本地服务 API</span>
                <span class="setting-desc">开启后允许局域网内其他设备通过本机 IP 访问内嵌后端服务（监听地址切换为 0.0.0.0），关闭后仅本机可访问</span>
              </div>
              <el-switch
                :model-value="appStore.exposeApi"
                :loading="appStore.isSwitchingServerConfig"
                @change="(v: boolean) => handleExposeApiChange(v)"
              />
              <!-- 开启后展示外部访问地址 -->
              <div v-if="appStore.exposeApi" class="expose-api-info">
                <div class="expose-api-hint">局域网设备可通过以下地址访问：</div>
                <div v-if="localIpAddresses.length > 0" class="expose-api-list">
                  <div v-for="ip in localIpAddresses" :key="ip" class="expose-api-item">
                    <el-link :href="`http://${ip}:${appStore.serverPort}`" target="_blank" type="primary">
                      http://{{ ip }}:{{ appStore.serverPort }}
                    </el-link>
                  </div>
                </div>
                <div v-else class="expose-api-empty">
                  未检测到可用的局域网 IP 地址
                </div>
              </div>
            </div>
          </div>
          <div class="settings-section">
            <h3 class="section-title">系统</h3>
            <div class="setting-item">
              <div class="setting-label">
                <span>开机自启</span>
                <span class="setting-desc">系统启动时自动运行简程 FlowTask</span>
              </div>
              <el-switch v-model="autoLaunchEnabled" @change="handleAutoLaunchChange" />
            </div>
            <div class="setting-item">
              <div class="setting-label">
                <span>打开控制台</span>
                <span class="setting-desc">打开开发者工具，查看应用调试信息</span>
              </div>
              <el-button type="primary" size="small" @click="handleOpenDevTools()">打开</el-button>
            </div>
          </div>
        </el-tab-pane>

        <el-tab-pane label="AI 设置" name="ai">
          <div class="settings-section">
            <h3 class="section-title">AI 配置</h3>
            <div class="setting-item vertical-item">
              <div class="setting-label">
                <span>AI 厂商</span>
                <span class="setting-desc">选择大语言模型服务商，支持 OpenAI / Claude / Gemini / DeepSeek / 通义千问 / 文心一言 / 智谱 GLM / Kimi / Agnes AI</span>
              </div>
              <el-select
                v-model="aiForm.provider"
                placeholder="选择厂商"
                style="max-width: 400px"
                @change="handleProviderChange"
              >
                <el-option
                  v-for="p in providerOptions"
                  :key="p.value"
                  :label="p.label"
                  :value="p.value"
                />
              </el-select>
            </div>
            <div class="setting-item vertical-item">
              <div class="setting-label">
                <span>API 端点</span>
                <span class="setting-desc">厂商 API 地址，通常无需修改</span>
              </div>
              <el-input
                v-model="aiForm.apiEndpoint"
                placeholder="https://api.example.com/v1"
                clearable
                style="max-width: 400px"
              />
            </div>
            <div class="setting-item vertical-item">
              <div class="setting-label">
                <span>API Key</span>
                <span class="setting-desc">用于访问 AI 服务的密钥{{ currentProviderMeta ? `（当前厂商：${currentProviderMeta.name}）` : '' }}</span>
              </div>
              <el-input
                v-model="aiForm.apiKey"
                :type="showApiKey ? 'text' : 'password'"
                placeholder="sk-..."
                clearable
                style="max-width: 400px"
              >
                <template #suffix>
                  <el-icon
                    class="toggle-visibility"
                    @click="showApiKey = !showApiKey"
                  >
                    <svg v-if="!showApiKey" viewBox="0 0 1024 1024" width="16" height="16">
                      <path fill="currentColor" d="M512 288c-123.4 0-224 100.6-224 224s100.6 224 224 224 224-100.6 224-224-100.6-224-224-224zm0 384c-88.2 0-160-71.8-160-160s71.8-160 160-160 160 71.8 160 160-71.8 160-160 160zM942.2 486.2C883.6 346.8 757.4 256 612 256c-45.2 0-88.4 9.2-128 26.2-39.6-17-82.8-26.2-128-26.2-145.4 0-271.6 90.8-330.2 230.2-7.8 18.6-7.8 39.2 0 57.8C84.4 673.2 210.6 764 356 764c45.2 0 88.4-9.2 128-26.2 39.6 17 82.8 26.2 128 26.2 145.4 0 271.6-90.8 330.2-230.2 7.8-18.6 7.8-39.2 0-57.8zM612 700c-36.6 0-71-8.6-102-24 29.2-17.4 54.6-40.6 74.6-68.6 28.2-39.4 43.4-86 43.4-135.4s-15.2-96-43.4-135.4c-20-28-45.4-51.2-74.6-68.6 31-15.4 65.4-24 102-24 124 0 224 100 224 224s-100 224-224 224z"/>
                    </svg>
                    <svg v-else viewBox="0 0 1024 1024" width="16" height="16">
                      <path fill="currentColor" d="M942.2 486.2Q889.47 375.11 816.7 305M582.6 325.26Q548.13 312.09 512 312c-123.4 0-224 100.6-224 224 0 35.8 8.4 69.6 23.4 99.6M174.8 609.8Q227.53 720.89 300.3 791M441.4 738.74Q475.87 751.91 512 752c123.4 0 224-100.6 224-224 0-35.8-8.4-69.6-23.4-99.6M849.2 454.2Q796.47 343.11 723.7 273M512 368a144 144 0 0 1 0 288M942.2 486.2C883.6 346.8 757.4 256 612 256c-45.2 0-88.4 9.2-128 26.2-39.6-17-82.8-26.2-128-26.2-145.4 0-271.6 90.8-330.2 230.2-7.8 18.6-7.8 39.2 0 57.8C84.4 673.2 210.6 764 356 764c45.2 0 88.4-9.2 128-26.2 39.6 17 82.8 26.2 128 26.2 145.4 0 271.6-90.8 330.2-230.2 7.8-18.6 7.8-39.2 0-57.8z"/>
                    </svg>
                  </el-icon>
                </template>
              </el-input>
            </div>
            <div class="setting-item vertical-item">
              <div class="setting-label">
                <span>模型</span>
                <span class="setting-desc">选择具体模型，不同厂商支持不同模型</span>
              </div>
              <el-select
                v-model="aiForm.model"
                placeholder="选择或输入模型名称"
                style="max-width: 400px"
                filterable
                allow-create
                default-first-option
              >
                <el-option
                  v-for="m in availableModels"
                  :key="m.value"
                  :label="m.label"
                  :value="m.value"
                />
              </el-select>
            </div>
            <div v-if="supportsThinking" class="setting-item">
              <div class="setting-label">
                <span>思考链输出</span>
                <span class="setting-desc">启用后 AI 会输出推理过程（部分模型支持）</span>
              </div>
              <el-switch v-model="aiForm.enableThinking" />
            </div>
            <div class="setting-item">
              <div class="setting-label">
                <span>连接测试与保存</span>
                <span class="setting-desc">测试 API Key 是否有效，并保存当前配置</span>
              </div>
              <div class="action-buttons">
                <el-button
                  size="small"
                  :loading="testing"
                  @click="handleTestConnection"
                >
                  测试连接
                </el-button>
                <el-button
                  size="small"
                  type="primary"
                  :loading="savingProvider"
                  @click="handleSaveProviderConfig"
                >
                  保存配置
                </el-button>
              </div>
            </div>
          </div>
          <div class="settings-section">
            <h3 class="section-title">AI 对话设置</h3>
            <div class="setting-item">
              <div class="setting-label">
                <span>最大澄清次数</span>
                <span class="setting-desc">AI 在创建任务前最多可向你提问澄清的轮数（1-50）</span>
              </div>
              <el-input-number
                v-model="maxClarifyRounds"
                :min="1"
                :max="50"
                size="small"
                style="width: 130px"
                @change="handleMaxClarifyRoundsChange"
              />
            </div>
          </div>
        </el-tab-pane>

        <el-tab-pane label="通知" name="notification">
          <div class="settings-section">
            <h3 class="section-title">消息通知</h3>
            <div class="setting-item">
              <div class="setting-label">
                <span>创建任务通知</span>
                <span class="setting-desc">创建新任务时发送消息通知</span>
              </div>
              <el-switch
                :model-value="notificationStore.settings.taskCreate"
                @change="(v: boolean) => handleNotificationSettingChange('taskCreate', v)"
              />
            </div>
            <div class="setting-item">
              <div class="setting-label">
                <span>修改任务通知</span>
                <span class="setting-desc">任务状态变更或修改任务时发送消息通知</span>
              </div>
              <el-switch
                :model-value="notificationStore.settings.taskUpdate"
                @change="(v: boolean) => handleNotificationSettingChange('taskUpdate', v)"
              />
            </div>
            <div class="setting-item">
              <div class="setting-label">
                <span>验证任务通知</span>
                <span class="setting-desc">任务验收通过或不通过时发送消息通知</span>
              </div>
              <el-switch
                :model-value="notificationStore.settings.taskVerify"
                @change="(v: boolean) => handleNotificationSettingChange('taskVerify', v)"
              />
            </div>
            <div class="setting-item">
              <div class="setting-label">
                <span>系统通知</span>
                <span class="setting-desc">系统事件通知</span>
              </div>
              <el-switch
                :model-value="notificationStore.settings.system"
                @change="(v: boolean) => handleNotificationSettingChange('system', v)"
              />
            </div>
          </div>
          <div class="settings-section">
            <div class="section-title-row">
              <h3 class="section-title">静默时段</h3>
              <el-switch
                :model-value="notificationStore.settings.silentEnabled"
                @change="(v: boolean) => handleNotificationSettingChange('silentEnabled', v)"
              />
            </div>
            <div class="setting-item vertical-item">
              <div class="setting-label">
                <span>静默时间</span>
                <span class="setting-desc">
                  指定时段内不触发系统原生通知弹窗，应用内 Toast 与通知中心记录仍正常保留
                  <span v-if="notificationStore.isCurrentlySilent" class="silent-active">· 当前处于静默时段</span>
                </span>
              </div>
              <div class="silent-period-row" :class="{ 'silent-disabled': !notificationStore.settings.silentEnabled }">
                <el-time-picker
                  v-model="notificationStore.settings.silentStart"
                  format="HH:mm"
                  value-format="HH:mm"
                  placeholder="开始时间"
                  :clearable="false"
                  :disabled="!notificationStore.settings.silentEnabled"
                  style="width: 130px"
                  @change="handleSilentPeriodChange"
                />
                <span class="silent-separator">至</span>
                <el-time-picker
                  v-model="notificationStore.settings.silentEnd"
                  format="HH:mm"
                  value-format="HH:mm"
                  placeholder="结束时间"
                  :clearable="false"
                  :disabled="!notificationStore.settings.silentEnabled"
                  style="width: 130px"
                  @change="handleSilentPeriodChange"
                />
              </div>
            </div>
          </div>
        </el-tab-pane>

        <el-tab-pane label="关于" name="about">
          <div class="settings-section">
            <h3 class="section-title">简程 FlowTask</h3>
            <div class="about-info">
              <div class="about-row">
                <span class="about-label">版本号</span>
                <span class="about-value">v{{ appVersion }}</span>
                <el-button
                  size="small"
                  type="primary"
                  :loading="checkingUpdate"
                  @click="handleCheckUpdate"
                >
                  {{ checkingUpdate ? '检查中...' : '检查更新' }}
                </el-button>
              </div>
              <div v-if="updateResultVisible" class="about-row">
                <span
                  :class="['update-result-hint', updateResultType === 'success' ? 'update-result-success' : 'update-result-error']"
                >
                  {{ updateResultMessage }}
                </span>
              </div>
              <div v-if="updateError" class="about-row">
                <span class="update-result-error">{{ updateError }}</span>
              </div>
            </div>
          </div>

          <!-- A4.3: 更新配置区域 -->
          <div class="settings-section">
            <h3 class="section-title">更新配置</h3>
            <div class="setting-item">
              <div class="setting-label">
                <span>自动检查更新</span>
                <span class="setting-desc">启用后应用将定时检查是否有新版本</span>
              </div>
              <el-switch
                :model-value="updateConfig.enableAutoCheck"
                :loading="loadingUpdateConfig"
                @change="handleEnableAutoCheckChange"
              />
            </div>
            <div class="setting-item">
              <div class="setting-label">
                <span>检查间隔</span>
                <span class="setting-desc">自动检查更新的时间间隔</span>
              </div>
              <el-select
                :model-value="updateConfig.checkIntervalHours"
                :disabled="!updateConfig.enableAutoCheck"
                style="width: 140px"
                @change="handleCheckIntervalChange"
              >
                <el-option :value="12" label="每 12 小时" />
                <el-option :value="24" label="每 24 小时" />
                <el-option :value="48" label="每 48 小时" />
              </el-select>
            </div>
            <div class="setting-item">
              <div class="setting-label">
                <span>上次检查时间</span>
                <span class="setting-desc">{{ formattedLastCheckTime }}</span>
              </div>
              <el-button
                size="small"
                :loading="checkingUpdate"
                :disabled="checkingUpdate"
                @click="handleCheckUpdate"
              >
                立即检查
              </el-button>
            </div>
          </div>

          <!-- A4.3: 跳过版本列表 -->
          <div v-if="updateConfig.skippedVersions.length > 0" class="settings-section">
            <h3 class="section-title">跳过的版本</h3>
            <div class="skipped-versions-list">
              <div
                v-for="ver in updateConfig.skippedVersions"
                :key="ver"
                class="skipped-version-item"
              >
                <el-tag size="small" type="info">v{{ ver }}</el-tag>
                <el-button
                  size="small"
                  text
                  type="primary"
                  @click="handleRemoveSkippedVersion(ver)"
                >
                  取消跳过
                </el-button>
              </div>
            </div>
          </div>
          <div v-else-if="updateConfig.skippedVersions.length === 0" class="settings-section">
            <h3 class="section-title">跳过的版本</h3>
            <div class="about-info">
              <div class="about-row">
                <span class="about-value no-skipped">无跳过的版本</span>
              </div>
            </div>
          </div>

          <!-- A4.1: 下载/安装进度 -->
          <div v-if="updateDownloading || updateDownloaded" class="settings-section">
            <h3 class="section-title">更新进度</h3>
            <div class="update-section">
              <div v-if="updateDownloading" class="update-status">
                <span>正在下载更新... {{ updateProgress }}%</span>
                <el-progress :percentage="updateProgress" :stroke-width="6" style="max-width: 300px" />
              </div>
              <div v-if="updateDownloaded" class="update-status">
                <span>更新已下载完成，重启后生效</span>
                <el-button type="primary" @click="handleInstallUpdate">立即重启安装</el-button>
              </div>
            </div>
          </div>

          <div class="settings-section">
            <h3 class="section-title">使用引导</h3>
            <div class="about-info">
              <div class="about-row">
                <span class="about-label">查看引导</span>
                <el-button size="small" @click="onboardingStore.reset()">重新查看引导</el-button>
              </div>
            </div>
          </div>
        </el-tab-pane>
      </el-tabs>
    </div>

    <!-- A4.2: 更新提示弹窗 -->
    <UpdatePromptDialog
      v-model:visible="showUpdatePrompt"
      :version="pendingUpdateVersion"
      :release-notes="pendingUpdateNotes"
      :is-critical="pendingUpdateCritical"
      @action="handleUpdatePromptAction"
    />
  </div>
</template>

<style scoped>
.settings-view {
  height: 100%;
}

.settings-content {
  height: 100%;
  background-color: var(--card-bg);
  border-radius: 8px;
  border: 1px solid var(--border-color);
  overflow: hidden;
  transition: background-color 0.3s;
  display: flex;
  flex-direction: column;
}

.settings-content :deep(.el-tabs) {
  height: 100%;
  display: flex;
  flex-direction: column;
}

.settings-content :deep(.el-tabs__header) {
  padding: 0 24px;
  margin-bottom: 0;
  flex-shrink: 0;
}

.settings-content :deep(.el-tabs__content) {
  flex: 1;
  overflow-y: auto;
  padding: 0;
}

.settings-content :deep(.el-tab-pane) {
  padding: 0;
}

.settings-section {
  padding: 20px 24px;
}

.settings-section + .settings-section {
  border-top: 1px solid var(--border-color);
}

.section-title {
  margin: 0 0 16px;
  font-size: 15px;
  font-weight: 600;
  color: var(--text-primary);
}

.setting-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 0;
}

.setting-item + .setting-item {
  margin-top: 8px;
}

.setting-label {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.setting-label > span:first-child {
  font-size: 14px;
  color: var(--text-primary);
}

.setting-desc {
  font-size: 12px;
  color: var(--text-secondary);
}

.about-info {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.about-row {
  display: flex;
  align-items: center;
  gap: 16px;
}

.about-label {
  font-size: 14px;
  color: var(--text-secondary);
  min-width: 60px;
}

.about-value {
  font-size: 14px;
  color: var(--text-primary);
  font-weight: 500;
}

.update-section {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.update-status {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.update-available {
  font-size: 14px;
  color: var(--el-color-primary);
  font-weight: 500;
}

.update-error {
  font-size: 13px;
  color: var(--el-color-danger);
}

.vertical-item {
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
}

.vertical-item .el-input,
.vertical-item .el-select {
  width: 100%;
}

.toggle-visibility {
  cursor: pointer;
}

.action-buttons {
  display: flex;
  gap: 8px;
}

/* ===== 开放本地服务 API ===== */
.expose-api-info {
  margin-top: 8px;
  padding: 10px 12px;
  background: var(--el-fill-color-light);
  border-radius: 6px;
  width: 100%;
}

.expose-api-hint {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  margin-bottom: 6px;
}

.expose-api-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.expose-api-item {
  font-size: 13px;
}

.expose-api-empty {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

@media (max-width: 700px) {
  .setting-item {
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
  }

  .settings-section {
    padding: 16px;
  }

  .silent-period-row {
    flex-wrap: wrap;
  }
}

/* ===== 通知设置 ===== */
.section-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 16px;
}

.section-title-row .section-title {
  margin: 0;
}

.silent-period-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.silent-period-row.silent-disabled {
  opacity: 0.5;
  pointer-events: none;
}

.silent-separator {
  font-size: 13px;
  color: var(--text-secondary);
}

.update-result-hint {
  font-size: 13px;
  padding: 2px 8px;
  border-radius: 4px;
}

.update-result-success {
  color: var(--el-color-success);
  background-color: var(--el-color-success-light-9);
}

.update-result-error {
  color: var(--el-color-danger);
  font-size: 13px;
}

.skipped-versions-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.skipped-version-item {
  display: flex;
  align-items: center;
  gap: 8px;
}

.no-skipped {
  font-size: 13px;
  color: var(--text-secondary);
}

.silent-active {
  color: var(--el-color-warning);
  font-weight: 500;
}

</style>
