<script setup lang="ts">
import { ref, reactive, computed, onMounted, watch } from 'vue'
import { useAIStore, type ProviderId } from '@/stores/ai'
import { Setting, ArrowDown, ArrowUp, Connection, Loading } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'

const aiStore = useAIStore()
const expanded = ref(false)
const showApiKey = ref(false)
const testing = ref(false)
const saving = ref(false)

/** 表单数据（本地编辑态，保存后才同步到 store） */
const form = reactive({
  provider: aiStore.currentProvider as ProviderId,
  apiEndpoint: aiStore.apiEndpoint,
  apiKey: aiStore.apiKey,
  model: aiStore.currentModel,
  enableThinking: aiStore.modelParams.enableThinking !== false,
  temperature: aiStore.modelParams.temperature,
  maxTokens: aiStore.modelParams.maxTokens
})

/** 当前厂商元信息 */
const currentProviderMeta = computed(() =>
  aiStore.providers.find(p => p.id === form.provider)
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
  return [{ label: 'Agnes AI', value: 'agnes' as ProviderId }]
})

watch(() => aiStore.currentProvider, (val) => {
  form.provider = val
})

watch(() => aiStore.apiEndpoint, (val) => {
  form.apiEndpoint = val
})

watch(() => aiStore.apiKey, (val) => {
  form.apiKey = val
})

watch(() => aiStore.currentModel, (val) => {
  form.model = val
})

function togglePanel() {
  expanded.value = !expanded.value
  if (expanded.value && aiStore.providers.length === 0) {
    aiStore.loadProviderConfig()
  }
}

/** 切换厂商时同步默认端点和模型 */
function handleProviderChange() {
  const meta = aiStore.providers.find(p => p.id === form.provider)
  if (meta) {
    form.apiEndpoint = meta.defaultEndpoint
    form.model = meta.defaultModel
    // 如果有持久化配置，使用配置中的值
    const keyCfg = aiStore.providerConfig?.providers?.[form.provider]
    if (keyCfg) {
      if (keyCfg.apiEndpoint) form.apiEndpoint = keyCfg.apiEndpoint
      if (keyCfg.model) form.model = keyCfg.model
      // 如果有保存的 apiKey，回填
      if (keyCfg.apiKey && keyCfg.apiKey !== '****') {
        form.apiKey = ''
      }
    }
  }
}

/** 测试连接 */
async function handleTestConnection() {
  if (!form.apiKey.trim()) {
    ElMessage.warning('请先填写 API Key')
    return
  }
  testing.value = true
  try {
    const result = await aiStore.testProviderConnection(
      form.provider,
      form.apiKey.trim(),
      form.apiEndpoint.trim(),
      form.model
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

/** 保存配置 */
async function handleSave() {
  if (!form.apiKey.trim()) {
    ElMessage.warning('API Key 不能为空')
    return
  }
  saving.value = true
  try {
    // 1. 同步到 store 状态（向后兼容）
    aiStore.setApiEndpoint(form.apiEndpoint.trim())
    aiStore.setApiKey(form.apiKey.trim())
    aiStore.setModel(form.model)

    // 2. 切换厂商（会通知后端设置默认厂商）
    if (form.provider !== aiStore.currentProvider) {
      await aiStore.setProvider(form.provider)
    }

    // 3. 保存厂商 Key 配置到后端持久化
    await aiStore.saveProviderKeyConfig(form.provider, {
      apiKey: form.apiKey.trim(),
      apiEndpoint: form.apiEndpoint.trim(),
      model: form.model,
      enabled: true
    })

    // 4. 保存模型参数
    await aiStore.updateModelParams({
      enableThinking: form.enableThinking,
      temperature: form.temperature,
      maxTokens: form.maxTokens
    })

    ElMessage.success('AI 配置已保存')
    expanded.value = false
  } catch (err) {
    ElMessage.error(`保存失败: ${(err as Error).message}`)
  } finally {
    saving.value = false
  }
}

onMounted(() => {
  // 确保厂商列表已加载
  if (aiStore.providers.length === 0) {
    aiStore.loadProviderConfig()
  }
})
</script>

<template>
  <div class="ai-config-panel">
    <div class="config-toggle" @click="togglePanel">
      <el-icon><Setting /></el-icon>
      <span>AI 配置</span>
      <span class="current-provider-tag" v-if="currentProviderMeta">
        {{ currentProviderMeta.name }}
      </span>
      <el-icon class="toggle-arrow">
        <ArrowDown v-if="!expanded" />
        <ArrowUp v-else />
      </el-icon>
    </div>
    <transition name="slide">
      <div v-if="expanded" class="config-body">
        <el-form label-position="top" size="small">
          <!-- 厂商选择 -->
          <el-form-item label="AI 厂商">
            <el-select
              v-model="form.provider"
              placeholder="选择厂商"
              style="width: 100%"
              @change="handleProviderChange"
            >
              <el-option
                v-for="p in providerOptions"
                :key="p.value"
                :label="p.label"
                :value="p.value"
              />
            </el-select>
          </el-form-item>

          <!-- API 端点 -->
          <el-form-item label="API 端点">
            <el-input
              v-model="form.apiEndpoint"
              placeholder="https://api.example.com/v1"
              clearable
            />
          </el-form-item>

          <!-- API Key -->
          <el-form-item label="API Key">
            <el-input
              v-model="form.apiKey"
              :type="showApiKey ? 'text' : 'password'"
              placeholder="sk-..."
              clearable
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
          </el-form-item>

          <!-- 模型选择 -->
          <el-form-item label="模型">
            <el-select v-model="form.model" placeholder="选择模型" style="width: 100%" filterable>
              <el-option
                v-for="m in availableModels"
                :key="m.value"
                :label="m.label"
                :value="m.value"
              />
            </el-select>
          </el-form-item>

          <!-- 思考链开关 -->
          <el-form-item v-if="supportsThinking">
            <div class="switch-row">
              <div class="switch-label">
                <span>思考链输出</span>
                <span class="switch-desc">启用后 AI 会输出推理过程</span>
              </div>
              <el-switch v-model="form.enableThinking" />
            </div>
          </el-form-item>

          <!-- 高级参数 -->
          <el-collapse class="advanced-collapse">
            <el-collapse-item title="高级参数" name="advanced">
              <el-form-item label="Temperature">
                <el-input-number
                  v-model="form.temperature"
                  :min="0"
                  :max="2"
                  :step="0.1"
                  :precision="1"
                  size="small"
                  style="width: 100%"
                  controls-position="right"
                />
              </el-form-item>
              <el-form-item label="最大输出 Tokens">
                <el-input-number
                  v-model="form.maxTokens"
                  :min="1"
                  :max="32768"
                  :step="256"
                  size="small"
                  style="width: 100%"
                  controls-position="right"
                />
              </el-form-item>
            </el-collapse-item>
          </el-collapse>

          <!-- 操作按钮 -->
          <div class="config-actions">
            <el-button
              size="small"
              :icon="testing ? Loading : Connection"
              :loading="testing"
              @click="handleTestConnection"
            >
              测试连接
            </el-button>
            <el-button size="small" @click="expanded = false">取消</el-button>
            <el-button
              size="small"
              type="primary"
              :loading="saving"
              @click="handleSave"
            >
              保存
            </el-button>
          </div>

          <!-- 厂商文档链接 -->
          <div v-if="currentProviderMeta?.docsUrl" class="docs-link">
            <a :href="currentProviderMeta.docsUrl" target="_blank" rel="noopener">
              查看厂商文档 →
            </a>
          </div>
        </el-form>
      </div>
    </transition>
  </div>
</template>

<style scoped>
.ai-config-panel {
  border-bottom: 1px solid var(--border-color);
}

.config-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 16px;
  cursor: pointer;
  color: var(--text-secondary);
  font-size: 13px;
  user-select: none;
  transition: color 0.2s, background-color 0.2s;
}

.config-toggle:hover {
  color: var(--primary-color);
  background-color: var(--hover-bg);
}

.current-provider-tag {
  margin-left: 4px;
  padding: 1px 6px;
  font-size: 11px;
  background-color: var(--hover-bg);
  border-radius: 3px;
  color: var(--text-secondary);
}

.toggle-arrow {
  margin-left: auto;
}

.config-body {
  padding: 12px 16px 16px;
  background-color: var(--card-bg);
  border-top: 1px solid var(--border-color);
  max-height: 70vh;
  overflow-y: auto;
}

.config-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 4px;
}

.toggle-visibility {
  cursor: pointer;
}

.switch-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  width: 100%;
}

.switch-label {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.switch-desc {
  font-size: 11px;
  color: var(--text-secondary);
}

.advanced-collapse {
  margin: 4px 0 8px;
  border: none;
}

.advanced-collapse :deep(.el-collapse-item__header) {
  font-size: 12px;
  color: var(--text-secondary);
  height: 32px;
  line-height: 32px;
  background-color: transparent;
  border-bottom: 1px dashed var(--border-color);
}

.advanced-collapse :deep(.el-collapse-item__wrap) {
  background-color: transparent;
  border-bottom: none;
}

.advanced-collapse :deep(.el-collapse-item__content) {
  padding: 8px 0 0;
}

.docs-link {
  margin-top: 8px;
  text-align: right;
  font-size: 11px;
}

.docs-link a {
  color: var(--primary-color);
  text-decoration: none;
}

.docs-link a:hover {
  text-decoration: underline;
}

.slide-enter-active,
.slide-leave-active {
  transition: all 0.25s ease;
  overflow: hidden;
}

.slide-enter-from,
.slide-leave-to {
  opacity: 0;
  max-height: 0;
  padding-top: 0;
  padding-bottom: 0;
}

.slide-enter-to,
.slide-leave-from {
  opacity: 1;
  max-height: 600px;
}

:deep(.el-form-item__label) {
  font-size: 12px;
  color: var(--text-secondary);
  padding-bottom: 2px;
}
</style>
