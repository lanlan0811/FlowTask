<script setup lang="ts">
import { ref, nextTick, watch, computed, onMounted, onUnmounted } from 'vue'
import { useAIStore } from '@/stores/ai'
import type { Attachment, ChatMessage, SubtaskNode, ChatMode, BrainstormMode } from '@/stores/ai'
import { useRoute, useRouter } from 'vue-router'
import { ElMessageBox, ElMessage } from 'element-plus'
import { Delete, Promotion, CopyDocument, RefreshRight, Back, Document, Search, MagicStick, Star, Upload, Close, Loading, WarningFilled, Plus, Edit, List, Microphone, VideoPlay, VideoPause, Aim } from '@element-plus/icons-vue'
import { ensureAIConfig } from '@/utils/aiGuard'
import { useAsr } from '@/composables/useAsr'
import { useTts } from '@/composables/useTts'
import { useStreamingTts } from '@/composables/useStreamingTts'
import { useExpandSuggestions } from '@/composables/useExpandSuggestions'
import type { ExpandScenario } from '@/utils/brainstormExpandPrompt'
import FeatureTipsButton from '@/components/FeatureTipsButton.vue'

const aiStore = useAIStore()
const route = useRoute()
const router = useRouter()
const inputContent = ref('')
const messageListRef = ref<HTMLElement | null>(null)
const textareaRef = ref<InstanceType<typeof import('element-plus')['ElInput']> | null>(null)
const fileInputRef = ref<HTMLInputElement | null>(null)
const isDragging = ref(false)
const previewAttachment = ref<Attachment | null>(null)

// ===== ASR 语音输入集成 =====
const asr = useAsr()
/** 录音前的原始输入内容（用于恢复用户已输入的文本） */
const preRecordingInput = ref('')
/** 是否正在录音 */
const isRecording = computed(() => asr.connectionState.value === 'listening' || asr.connectionState.value === 'connecting')

// ===== TTS 语音播报集成 =====
const tts = useTts()
/** 当前正在播放的消息 ID */
const playingMessageId = ref<string>('')
/** 是否正在播放语音 */
const isSpeaking = computed(() => tts.isPlaying.value || tts.connectionState.value === 'synthesizing' || tts.connectionState.value === 'connecting')

/**
 * 播放/停止 AI 消息语音
 * - 未播放时：合成并播放该消息
 * - 正在播放时：停止播放
 */
async function handleToggleSpeak(msgId: string, text: string) {
  if (isSpeaking.value && playingMessageId.value === msgId) {
    await tts.stopSpeaking()
    playingMessageId.value = ''
    return
  }
  // 停止其他正在播放的消息
  if (isSpeaking.value) {
    await tts.stopSpeaking()
  }
  playingMessageId.value = msgId
  await tts.speak(text, {
    voice: undefined, // 使用默认音色
    rate: 1.0,
    volume: 1.0,
    language: 'zh'
  })
}

// ===== A0.4 流式播报与语音打断（Barge-in）集成 =====
const streamingTts = useStreamingTts()
/** 是否启用语音对话模式（AI 回复自动播报，用户说话自动打断） */
const voiceConversationMode = ref<boolean>(
  localStorage.getItem('voice_conversation_mode') === 'true'
)

// ===== A3.3 拓展建议流式生成与播报联动集成 =====
/**
 * 拓展建议 composable，onChunk 回调联动 streamingTts 实现边生成边播报
 * - 流式返回过程不中断对话（异步流式 + 独立队列）
 * - 文字与语音输出基本同步（onChunk 触发时同时 feedChunk 到 TTS）
 */
const expandSuggestions = useExpandSuggestions({
  onChunk: (chunk: string, _fullContent: string) => {
    // 联动流式 TTS：如果开启语音对话模式，将 chunk 喂给 streamingTts 逐句播报
    if (voiceConversationMode.value) {
      streamingTts.feedChunk(chunk)
    }
  },
  onComplete: (result) => {
    // 生成完成后，将建议列表作为新的 assistant 消息追加到对话
    const suggestionText = formatSuggestionsAsMessage(result.scenario, result.suggestions)
    aiStore.conversations.push({
      id: `expand_${Date.now()}`,
      role: 'assistant',
      content: suggestionText,
      timestamp: Date.now()
    })
    // 结束流式 TTS 会话（flush 剩余文本）
    if (voiceConversationMode.value) {
      streamingTts.endStreamingSession()
    }
    ElMessage.success(`已生成 ${result.suggestions.length} 条拓展建议`)
  },
  onError: (err) => {
    ElMessage.error(`拓展建议生成失败：${err.message}`)
    if (voiceConversationMode.value) {
      streamingTts.interrupt()
    }
  }
})

/** 将拓展建议格式化为对话消息文本 */
function formatSuggestionsAsMessage(scenario: ExpandScenario, suggestions: Array<{ title: string; description: string; rationale: string; priority: string }>): string {
  const scenarioLabel: Record<ExpandScenario, string> = {
    diverge: '发散拓展',
    classify: '分类整理',
    deepdive: '深挖细节'
  }
  const priorityLabel: Record<string, string> = {
    high: '🔴 高',
    medium: '🟡 中',
    low: '🟢 低'
  }
  let text = `## 💡 ${scenarioLabel[scenario] || '拓展建议'}\n\n`
  suggestions.forEach((s, i) => {
    text += `### ${i + 1}. ${s.title} ${priorityLabel[s.priority] || ''}\n`
    text += `**描述**：${s.description}\n`
    if (s.rationale) text += `**理由**：${s.rationale}\n`
    text += '\n'
  })
  return text
}

/**
 * 触发拓展建议生成
 * - 基于指定消息内容作为"当前节点"
 * - 支持三种场景：diverge / classify / deepdive
 */
async function handleGenerateExpandSuggestions(msgId: string, scenario: ExpandScenario = 'diverge') {
  const msg = aiStore.conversations.find(m => m.id === msgId)
  if (!msg || !msg.content) {
    ElMessage.warning('消息内容为空，无法生成拓展建议')
    return
  }

  // 启动流式 TTS 会话（如果开启语音对话模式）
  if (voiceConversationMode.value) {
    await streamingTts.startStreamingSession().catch(err => {
      console.warn('[StreamingTTS] 启动流式播报失败:', err)
    })
  }

  // 构造拓展建议参数：以消息内容为当前节点
  const fakeNode = {
    id: `msg_${msgId}`,
    parentId: null,
    content: msg.content.substring(0, 200), // 截取前 200 字作为节点内容
    status: 'active' as const,
    childrenIds: [],
    createdAt: Date.now(),
    isRoot: true
  }

  try {
    await expandSuggestions.generate({
      currentNode: fakeNode,
      allNodes: [fakeNode],
      mode: 'expand_refine',
      title: 'AI 对话拓展',
      scenario
    })
  } catch (err) {
    console.error('[ExpandSuggestions] 生成失败:', err)
  }
}

/** 切换语音对话模式 */
function toggleVoiceConversationMode() {
  voiceConversationMode.value = !voiceConversationMode.value
  localStorage.setItem('voice_conversation_mode', String(voiceConversationMode.value))
  if (!voiceConversationMode.value) {
    // 关闭时停止流式播报
    streamingTts.interrupt()
  }
  ElMessage.success(voiceConversationMode.value ? '已开启语音对话模式' : '已关闭语音对话模式')
}

/**
 * 切换语音录制状态
 * - 未录音时：保存当前输入 → 启动 ASR → 实时填充识别结果到输入框
 * - 录音中时：停止 ASR → 保留最终识别结果在输入框（追加到已有内容后）
 */
async function toggleVoiceRecording() {
  if (isRecording.value) {
    // 停止录音
    const finalText = await asr.stopListening()
    // 将识别结果追加到原始输入（用空格分隔）
    if (finalText) {
      const base = preRecordingInput.value.trim()
      inputContent.value = base ? `${base} ${finalText}` : finalText
    } else {
      inputContent.value = preRecordingInput.value
    }
    preRecordingInput.value = ''
    nextTick(() => textareaRef.value?.focus())
    return
  }

  // A0.4 语音打断（Barge-in）：启动录音前，如果 TTS 正在播放，立即打断
  // 响应延迟 < 200ms（streamingTts.interrupt 内部同步停止所有音频源）
  if (streamingTts.isSpeaking.value || streamingTts.state.value === 'streaming' || streamingTts.state.value === 'speaking') {
    await streamingTts.interrupt()
  }
  // 同时停止单条消息的 TTS 播放
  if (isSpeaking.value) {
    await tts.stopSpeaking()
    playingMessageId.value = ''
  }

  // 启动录音
  if (aiStore.loading || aiStore.pendingCreateTask || aiStore.pendingClarify) {
    ElMessage.warning('当前对话进行中，请等待完成后再使用语音输入')
    return
  }

  // 先检查后端 ASR 服务是否可用（避免直接启动失败）
  const health = await asr.healthCheck()
  if (!health.available) {
    ElMessage.warning(`语音识别服务不可用：${health.message}。请确认 FunASR 已启动（ws://localhost:10095）`)
    return
  }

  // 保存当前输入内容，录音结束后合并
  preRecordingInput.value = inputContent.value
  inputContent.value = ''

  try {
    await asr.startListening(
      {
        enableVad: true,
        enablePunctuation: true,
        enableItn: true,
        language: 'zh',
        mode: '2pass',
        vadSilenceMs: 800,
        vadSpeechMaxMs: 20000,
        // 根据当前对话模式注入场景化热词
        // - brainstorm: 注入「创建节点、归集、撤销、总结」等指令词 + 风暴业务术语
        // - decompose: 注入「拆解、归集、撤销、总结」等指令词 + 拆解业务术语
        // 显著提升核心指令词识别准确率（目标≥95%），输出带标点文本可直接输入 LLM
        scenario: aiStore.chatMode === 'brainstorm' ? 'brainstorm'
          : aiStore.chatMode === 'decompose' ? 'decompose'
          : 'general'
      },
      (realtimeText) => {
        // 实时识别结果更新输入框
        const base = preRecordingInput.value.trim()
        inputContent.value = base ? `${base} ${realtimeText}` : realtimeText
      }
    )
  } catch (err: any) {
    ElMessage.error(`启动语音识别失败：${err?.message || '未知错误'}`)
    // 恢复原始输入
    inputContent.value = preRecordingInput.value
    preRecordingInput.value = ''
  }
}

// 监听 ASR 错误状态，显示错误提示
watch(asr.errorMessage, (msg) => {
  if (msg && asr.connectionState.value === 'error') {
    ElMessage.error(`语音识别错误：${msg}`)
  }
})

// AI 建议按钮列表
const aiSuggestions = [
  { label: '创建任务', icon: Promotion, prompt: '帮我创建一个新任务' },
  { label: '查询任务', icon: Search, prompt: '帮我查询今天的待办任务' },
  { label: '拆解任务', icon: MagicStick, prompt: '帮我拆解一个复杂任务' },
  { label: '提供建议', icon: Star, prompt: '给我的任务管理提供一些建议' }
]

// AI 对话操作提示
const chatTips = [
  { title: '选择模式', desc: '顶部切换「拆解模式」（任务规划与拆解）或「风暴模式」（头脑风暴创意生成）。' },
  { title: '快捷指令', desc: '点击底部建议按钮（创建/查询/拆解/建议）一键发起对话。' },
  { title: '附件上传', desc: '拖拽或点击输入框右侧按钮上传图片、文档，AI 可读取附件内容。' },
  { title: '历史对话', desc: '点击左侧历史按钮可查看、切换、继续之前的对话。' },
  { title: '对话即任务', desc: 'AI 可直接创建、更新、验收任务，操作日志可追溯。' }
]

function handleSuggestionClick(suggestion: typeof aiSuggestions[0]) {
  if (aiStore.loading) return
  // 未配置 AI 模型时跳转到设置页面并提示
  if (!ensureAIConfig(router)) return
  inputContent.value = suggestion.prompt
  handleSend()
}

const isInputDisabled = computed(() => !!aiStore.pendingCreateTask || !!aiStore.pendingClarify)

async function handleStopConversation() {
  aiStore.stopConversation()
}

function formatTime(timestamp: number): string {
  const d = new Date(timestamp)
  const h = d.getHours().toString().padStart(2, '0')
  const m = d.getMinutes().toString().padStart(2, '0')
  return `${h}:${m}`
}

function renderMarkdown(content: string): string {
  let html = content
  // Escape HTML first
  html = html
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')

  // 移除 task-suggestion 代码块（包含 JSON 任务建议）
  html = html.replace(/```task-suggestion\s*\n?[\s\S]*?```/g, '')

  // 移除 followup-question 代码块（继续追问的 JSON 配置）
  html = html.replace(/```followup-question\s*\n?[\s\S]*?```/g, '')

  // 移除独立的 JSON 块（AI 有时不用代码块包裹直接输出 JSON）
  html = html.replace(/\{[\s\S]*?"tasks"\s*:\s*\[[\s\S]*?\][\s\S]*?\}/g, '')

  // Code blocks (```lang ... ```)
  html = html.replace(/```(\w*)\n?([\s\S]*?)```/g, (_match, _lang, code) => {
    return `<pre class="md-code-block"><code>${code.trim()}</code></pre>`
  })

  // Inline code
  html = html.replace(/`([^`]+)`/g, '<code class="md-inline-code">$1</code>')

  // Bold
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')

  // Italic
  html = html.replace(/\*(.+?)\*/g, '<em>$1</em>')

  // Headers
  html = html.replace(/^### (.+)$/gm, '<h4 class="md-h">$1</h4>')
  html = html.replace(/^## (.+)$/gm, '<h3 class="md-h">$1</h3>')
  html = html.replace(/^# (.+)$/gm, '<h2 class="md-h">$1</h2>')

  // Unordered lists
  html = html.replace(/^- (.+)$/gm, '<li class="md-li">$1</li>')
  html = html.replace(/(<li class="md-li">[\s\S]*?<\/li>)/g, '<ul class="md-ul">$1</ul>')

  // Ordered lists
  html = html.replace(/^\d+\. (.+)$/gm, '<li class="md-oli">$1</li>')

  // Line breaks
  html = html.replace(/\n/g, '<br>')

  return html
}

function scrollToBottom() {
  nextTick(() => {
    if (messageListRef.value) {
      messageListRef.value.scrollTop = messageListRef.value.scrollHeight
    }
  })
}

// 切换到 AI 对话页时自动滚动到底部
let cleanupFocusAiInput: (() => void) | null = null
onMounted(() => {
  scrollToBottom()
  // 监听悬浮球跳转 AI 对话时的聚焦输入框事件
  if (window.api?.onFocusAiInput) {
    cleanupFocusAiInput = window.api.onFocusAiInput(() => {
      nextTick(() => {
        textareaRef.value?.focus()
      })
    })
  }

  // A0.4 注册流式播报回调：LLM 输出 → 按句切分 → TTS 合成 → 播放
  // 仅在语音对话模式开启时生效
  aiStore.setStreamCallbacks({
    onStreamStart: () => {
      if (voiceConversationMode.value) {
        streamingTts.startStreamingSession().catch(err => {
          console.warn('[StreamingTTS] 启动流式播报失败:', err)
        })
      }
    },
    onStreamChunk: (chunk: string) => {
      if (voiceConversationMode.value) {
        streamingTts.feedChunk(chunk)
      }
    },
    onStreamEnd: () => {
      if (voiceConversationMode.value) {
        streamingTts.endStreamingSession()
      }
    }
  })
})

// 组件卸载时清理文件预览的事件监听
onUnmounted(() => {
  document.removeEventListener('keydown', handlePreviewKeydown)
  document.removeEventListener('click', handleOutsideClick)
  if (cleanupFocusAiInput) {
    cleanupFocusAiInput()
  }
  // 清理流式播报回调
  aiStore.setStreamCallbacks(null)
  streamingTts.destroy()
  // 清理拓展建议生成（中断进行中的请求）
  expandSuggestions.stop()
})
watch(() => route.path, (path) => {
  if (path === '/ai-chat') scrollToBottom()
})

watch(
  () => aiStore.conversations.length,
  () => scrollToBottom()
)

watch(
  () => {
    const last = aiStore.conversations[aiStore.conversations.length - 1]
    return (last?.content?.length || 0) + (last?.reasoning?.length || 0)
  },
  () => scrollToBottom()
)

function handleKeydown(e: KeyboardEvent) {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    handleSend()
  }
}

async function handleSend() {
  const content = inputContent.value.trim()
  const hasAttachments = aiStore.currentAttachments.filter(a => a.status === 'ready').length > 0
  if ((!content && !hasAttachments) || aiStore.loading || !!aiStore.pendingCreateTask || !!aiStore.pendingClarify) return
  // 未配置 AI 模型时跳转到设置页面并提示
  if (!ensureAIConfig(router)) return
  inputContent.value = ''
  await aiStore.sendMessage(content)
  scrollToBottom()
}

// ===== 文件拖拽 / 粘贴 / 上传 =====
const SUPPORTED_FILE_TYPES = '.txt,.json,.md,.csv,.xml,.yaml,.yml,.log,.js,.ts,.py,.html,.css,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.png,.jpg,.jpeg,.gif,.bmp,.webp,.svg'

function isSupportedFile(file: File): boolean {
  const ext = '.' + file.name.split('.').pop()?.toLowerCase()
  const supported = SUPPORTED_FILE_TYPES.split(',')
  return supported.includes(ext) || file.type.startsWith('image/')
}

async function processFiles(files: FileList | File[]) {
  if (aiStore.loading) return
  for (const file of Array.from(files)) {
    if (!isSupportedFile(file)) continue
    await aiStore.addAttachment(file)
  }
}

function handleDragOver(e: DragEvent) {
  e.preventDefault()
  e.stopPropagation()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
  isDragging.value = true
}

function handleDragLeave(e: DragEvent) {
  e.preventDefault()
  e.stopPropagation()
  isDragging.value = false
}

function handleDrop(e: DragEvent) {
  e.preventDefault()
  e.stopPropagation()
  isDragging.value = false
  if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
    processFiles(e.dataTransfer.files)
  }
}

function handlePaste(e: ClipboardEvent) {
  if (aiStore.loading) return
  const items = e.clipboardData?.items
  if (!items) return
  const files: File[] = []
  for (const item of Array.from(items)) {
    if (item.kind === 'file') {
      const file = item.getAsFile()
      if (file) files.push(file)
    }
  }
  if (files.length > 0) {
    e.preventDefault()
    processFiles(files)
  }
}

function handleFileSelect() {
  fileInputRef.value?.click()
}

function handleFileInputChange(e: Event) {
  const input = e.target as HTMLInputElement
  if (input.files && input.files.length > 0) {
    processFiles(input.files)
    input.value = ''
  }
}

function handleRemoveAttachment(id: string) {
  aiStore.removeAttachment(id)
}

function getFileTypeLabel(type: string): string {
  const labels: Record<string, string> = {
    text: '文本',
    word: 'Word',
    excel: 'Excel',
    powerpoint: 'PPT',
    image: '图片',
    unknown: '文件'
  }
  return labels[type] || '文件'
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return bytes + 'B'
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + 'KB'
  return (bytes / (1024 * 1024)).toFixed(1) + 'MB'
}

// ===== 文件预览 =====
let _previewOpenTime = 0

function openPreview(att: Attachment) {
  if (att.status !== 'ready') return
  previewAttachment.value = att
  _previewOpenTime = Date.now()
  document.addEventListener('keydown', handlePreviewKeydown)
  document.addEventListener('click', handleOutsideClick)
}

function closePreview() {
  previewAttachment.value = null
  document.removeEventListener('keydown', handlePreviewKeydown)
  document.removeEventListener('click', handleOutsideClick)
}

function handleOutsideClick(e: MouseEvent) {
  if (!previewAttachment.value) return
  // 忽略打开瞬间的点击（防止打开时触发的 click 冒泡误关闭）
  if (Date.now() - _previewOpenTime < 50) return
  const modal = document.querySelector('.preview-modal')
  if (modal && !modal.contains(e.target as Node)) {
    closePreview()
  }
}

function handlePreviewKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    closePreview()
  } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    // 在附件列表中切换预览
    const allAttachments = [
      ...aiStore.currentAttachments,
      ...aiStore.conversations
        .filter(m => m.role === 'user' && m.attachments)
        .flatMap(m => m.attachments!)
    ].filter(a => a.status === 'ready' || a.type === 'image')
    if (allAttachments.length <= 1) return
    const currentIdx = allAttachments.findIndex(a => a.id === previewAttachment.value?.id)
    if (currentIdx < 0) return
    const delta = e.key === 'ArrowLeft' ? -1 : 1
    const nextIdx = (currentIdx + delta + allAttachments.length) % allAttachments.length
    previewAttachment.value = allAttachments[nextIdx]
  }
}

function isTextPreview(att: Attachment): boolean {
  return ['text', 'word', 'excel', 'powerpoint', 'unknown'].includes(att.type)
}

async function handleCopyMessage(msgId: string) {
  const msg = aiStore.conversations.find((m) => m.id === msgId)
  if (msg && msg.content) {
    try {
      await navigator.clipboard.writeText(msg.content)
    } catch {
      // 复制失败忽略
    }
  }
}

function handleRetryMessage(msgId: string) {
  const msg = aiStore.conversations.find((m) => m.id === msgId)
  if (msg && msg.role === 'user') {
    if (!ensureAIConfig(router)) return
    aiStore.sendMessage(msg.content)
  }
}

function handleUndoMessage(msgId: string) {
  const index = aiStore.conversations.findIndex((m) => m.id === msgId)
  if (index !== -1) {
    // 删除该消息及之后的所有消息
    aiStore.conversations.splice(index)
  }
}

// 将消息内容转为头脑风暴根节点（对话级入口）
function handleConvertToBrainstorm(msgId: string) {
  const msg = aiStore.conversations.find((m) => m.id === msgId)
  if (!msg || !msg.content) {
    ElMessage.warning('消息内容为空，无法转换')
    return
  }
  // 截取前 50 字符作为标题
  const content = msg.content.trim()
  const title = content.length > 50 ? content.slice(0, 50) + '...' : content
  router.push({
    path: '/brainstorm',
    query: {
      source: 'conversation',
      conversationId: aiStore.currentConversationId || '',
      title: title,
      description: content
    }
  })
}

function handleOptionToggle(msgId: string, optionId: string, allowMultiple: boolean) {
  aiStore.toggleOption(msgId, optionId, allowMultiple)
}

function handleCustomInputChange(msgId: string, value: string) {
  aiStore.setCustomInput(msgId, value)
}

async function handleAnswerQuestion(msgId: string) {
  const msg = aiStore.conversations.find((m) => m.id === msgId)
  if (!msg || !msg.question || msg.question.answered || aiStore.loading) return
  // 未配置 AI 模型时跳转到设置页面并提示
  if (!ensureAIConfig(router)) return

  const selectedOptionIds = [...msg.question.selectedOptions]
  const customInput = msg.question.customInput || ''
  
  // 如果有自定义输入，添加到选项中
  if (customInput.trim()) {
    selectedOptionIds.push('other')
  }
  
  // 必须有选中的选项或自定义输入才能提交
  if (selectedOptionIds.length > 0 || customInput.trim()) {
    await aiStore.answerQuestion(msgId, selectedOptionIds, customInput)
    scrollToBottom()
  }
}

function handleClear() {
  aiStore.clearConversation()
}

// ===== 模式切换 =====
const brainstormModeOptions: Array<{ value: BrainstormMode; label: string; desc: string }> = [
  { value: 'expand_refine', label: '拓展细化', desc: '引导用户拓展和细化想法' },
  { value: 'multi_compare', label: '多方案对比', desc: '生成多个方案并对比优劣' },
  { value: 'risk_complete', label: '风险补全', desc: '识别风险并补全遗漏点' }
]

async function handleChatModeChange(val: string | number | boolean) {
  const mode = val as ChatMode
  if (mode === aiStore.chatMode) return
  // 如果当前对话已有消息（除欢迎消息外），提示用户
  const hasRealMessages = aiStore.conversations.some(
    m => m.role === 'user' || (m.role === 'assistant' && m.content && !m.content.startsWith('你好！我是 FlowTask AI 助手'))
  )
  if (hasRealMessages) {
    try {
      await ElMessageBox.confirm(
        '切换对话模式将清空当前对话内容，是否继续？',
        '切换模式确认',
        { confirmButtonText: '确认切换', cancelButtonText: '取消', type: 'warning' }
      )
    } catch {
      // 用户取消，不切换
      return
    }
    // 清空当前对话并切换模式
    aiStore.setChatMode(mode)
    aiStore.clearConversation()
  } else {
    aiStore.setChatMode(mode)
  }
}

function handleBrainstormModeChange(val: string | number | boolean) {
  aiStore.setBrainstormMode(val as BrainstormMode)
}

// ===== 对话历史侧边栏 =====
const showHistorySidebar = ref(false)
const renamingId = ref<string | null>(null)
const renameInput = ref('')

function toggleHistorySidebar() {
  showHistorySidebar.value = !showHistorySidebar.value
}

function handleCreateConversation() {
  aiStore.createConversation()
  scrollToBottom()
}

function handleSwitchConversation(id: string) {
  aiStore.switchConversation(id)
  scrollToBottom()
}

async function handleDeleteConversation(id: string, title: string) {
  try {
    await ElMessageBox.confirm(
      `确定要删除对话「${title}」吗？此操作不可恢复。`,
      '删除对话确认',
      { confirmButtonText: '删除', cancelButtonText: '取消', type: 'warning' }
    )
    aiStore.deleteConversation(id)
    ElMessage.success('对话已删除')
    scrollToBottom()
  } catch {
    // 用户取消
  }
}

function startRenameConversation(id: string, currentTitle: string) {
  renamingId.value = id
  renameInput.value = currentTitle
}

function confirmRenameConversation() {
  if (renamingId.value && renameInput.value.trim()) {
    aiStore.renameConversation(renamingId.value, renameInput.value.trim())
    ElMessage.success('已重命名')
  }
  renamingId.value = null
  renameInput.value = ''
}

function cancelRenameConversation() {
  renamingId.value = null
  renameInput.value = ''
}

/** 格式化对话的更新时间 */
function formatConversationTime(isoStr: string): string {
  try {
    const d = new Date(isoStr)
    const now = new Date()
    const diff = now.getTime() - d.getTime()
    const oneDay = 24 * 60 * 60 * 1000
    if (diff < oneDay && now.getDate() === d.getDate()) {
      // 今天：只显示时分
      return `今天 ${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`
    }
    if (diff < 2 * oneDay) return '昨天'
    if (diff < 7 * oneDay) return `${Math.floor(diff / oneDay)}天前`
    return `${d.getMonth() + 1}/${d.getDate()}`
  } catch {
    return ''
  }
}

/** 获取模式标签文本 */
function getModeLabel(mode: ChatMode): string {
  return mode === 'brainstorm' ? '风暴' : '拆解'
}

function tryParseArgsPreview(argsJson: string): string {
  try {
    const args = JSON.parse(argsJson)
    return Object.entries(args).map(([k, v]) => `${k}=${v}`).join(', ')
  } catch {
    return argsJson.length > 50 ? argsJson.slice(0, 50) + '...' : argsJson
  }
}

// ===== 确认卡片相关 =====
function isPendingConfirmMessage(msgId: string): boolean {
  // A6.1：同时检查 create_task 专属确认卡片和通用工具确认卡片
  return aiStore.pendingCreateTask?.messageId === msgId ||
    aiStore.pendingToolConfirmation?.messageId === msgId
}

// ===== A6.1：通用工具二次确认 =====
async function handleConfirmToolCall() {
  if (aiStore.loading) return
  await aiStore.confirmToolCall()
  scrollToBottom()
}

async function handleCancelToolCall() {
  if (aiStore.loading) return
  await aiStore.cancelToolCall()
  scrollToBottom()
}

/** 工具名称中文映射（用于确认卡片标题显示） */
const TOOL_NAME_CN_MAP: Record<string, string> = {
  update_task_progress: '更新任务进度',
  create_brainstorm_node: '创建头脑风暴节点',
  update_brainstorm_node: '更新头脑风暴节点',
  delete_brainstorm_node: '删除头脑风暴节点',
  batch_create_brainstorm_nodes: '批量创建头脑风暴节点'
}

/** 将工具参数对象格式化为可读的键值对列表 */
function formatToolArgs(args: Record<string, unknown>): Array<{ key: string; value: string }> {
  const result: Array<{ key: string; value: string }> = []
  for (const [key, value] of Object.entries(args)) {
    let displayValue: string
    if (value === null || value === undefined) {
      displayValue = '（空）'
    } else if (Array.isArray(value)) {
      // 数组类参数（如 subtasks、nodes）显示为 JSON 字符串，超长截断
      const json = JSON.stringify(value)
      displayValue = json.length > 200 ? json.slice(0, 200) + '...' : json
    } else if (typeof value === 'object') {
      const json = JSON.stringify(value)
      displayValue = json.length > 200 ? json.slice(0, 200) + '...' : json
    } else {
      displayValue = String(value)
      if (displayValue.length > 200) displayValue = displayValue.slice(0, 200) + '...'
    }
    result.push({ key, value: displayValue })
  }
  return result
}

async function handleConfirmCreate() {
  if (aiStore.loading) return
  await aiStore.confirmCreateTask()
  scrollToBottom()
}

async function handleRetryCreate() {
  if (aiStore.loading) return
  await aiStore.retryCreateTask()
  scrollToBottom()
}

async function handleDecomposeTask() {
  if (aiStore.loading) return
  await aiStore.decomposePendingTask()
  scrollToBottom()
}

/** 获取子任务节点从根到该节点的完整路径链 */
function getNodePathFromRoot(nodeId: string, nodes: SubtaskNode[]): string | null {
  for (const n of nodes) {
    if (n.id === nodeId) return n.title
    if (n.children.length > 0) {
      const childPath = getNodePathFromRoot(nodeId, n.children)
      if (childPath !== null) return `${n.title} → ${childPath}`
    }
  }
  return null
}

/** 对指定子任务节点进行拆解 */
function handleDecomposeNode(nodeId: string) {
  if (aiStore.loading || !aiStore.pendingCreateTask) return
  const path = getNodePathFromRoot(nodeId, aiStore.pendingCreateTask.parsedSubtasks)
  if (path) {
    aiStore.decomposePendingTask(path)
    scrollToBottom()
  }
}

/** 展开树形结构为带缩进深度的扁平数组 */
function flattenTree(nodes: SubtaskNode[], depth = 0): Array<{ node: SubtaskNode; depth: number }> {
  const result: Array<{ node: SubtaskNode; depth: number }> = []
  for (const n of nodes) {
    result.push({ node: n, depth })
    if (n.children.length > 0) result.push(...flattenTree(n.children, depth + 1))
  }
  return result
}

/** 折叠式树形结构：只返回可见节点，深层默认折叠 */
const subtaskExpandedIds = ref<Set<string>>(new Set())

// 当 pending 任务变化时重置展开状态：默认展开到第 2 层
watch(() => aiStore.pendingCreateTask, (pending) => {
  if (pending) {
    const ids = new Set<string>()
    function collectFirstLevel(nodes: SubtaskNode[]) {
      for (const n of nodes) {
        ids.add(n.id) // 展开根节点（depth 0）
        for (const child of n.children) {
          ids.add(child.id) // 展开第 2 层节点（depth 1）
        }
      }
    }
    collectFirstLevel(pending.parsedSubtasks)
    subtaskExpandedIds.value = ids
  }
}, { immediate: true })

function toggleSubtaskExpand(nodeId: string) {
  const next = new Set(subtaskExpandedIds.value)
  if (next.has(nodeId)) {
    next.delete(nodeId)
  } else {
    next.add(nodeId)
  }
  subtaskExpandedIds.value = next
}

/** 根据展开状态过滤可见节点 */
const visibleSubtaskNodes = computed(() => {
  const pending = aiStore.pendingCreateTask
  if (!pending) return []
  const expanded = subtaskExpandedIds.value
  const result: Array<{ node: SubtaskNode; depth: number; hasChildren: boolean; expanded: boolean }> = []
  function walk(nodes: SubtaskNode[], depth: number, parentVisible: boolean) {
    if (!parentVisible) return
    for (const n of nodes) {
      const hasCh = n.children.length > 0
      const isExp = expanded.has(n.id)
      result.push({ node: n, depth, hasChildren: hasCh, expanded: isExp })
      if (hasCh && isExp) {
        walk(n.children, depth + 1, true)
      }
    }
  }
  walk(pending.parsedSubtasks, 0, true)
  return result
})

// 树形编辑状态
const editingSubtaskId = ref<string | null>(null)
const editingSubtaskTitle = ref('')
const addingToParentId = ref<string | null>(null)
const newSubtaskTitle = ref('')
const showDescEdit = ref(false)
const showAddInput = ref(false)

function startEditSubtask(id: string, title: string) {
  editingSubtaskId.value = id
  editingSubtaskTitle.value = title
}

function saveEditSubtask() {
  if (editingSubtaskId.value && editingSubtaskTitle.value.trim()) {
    aiStore.updatePendingSubtask(editingSubtaskId.value, editingSubtaskTitle.value.trim())
  }
  editingSubtaskId.value = null
  editingSubtaskTitle.value = ''
}

function cancelEditSubtask() {
  editingSubtaskId.value = null
  editingSubtaskTitle.value = ''
}

function startAddSubtask(parentId: string | null) {
  addingToParentId.value = parentId
  newSubtaskTitle.value = ''
  showAddInput.value = true
}

function confirmAddSubtask() {
  if (newSubtaskTitle.value.trim()) {
    aiStore.addPendingSubtask(addingToParentId.value, newSubtaskTitle.value.trim())
  }
  addingToParentId.value = null
  newSubtaskTitle.value = ''
  showAddInput.value = false
}

function cancelAddSubtask() {
  addingToParentId.value = null
  newSubtaskTitle.value = ''
  showAddInput.value = false
}

function handleRemoveSubtask(id: string) {
  aiStore.removePendingSubtask(id)
}

// ===== 工具执行结果分组 =====
/** 将 tool 消息与前面的 assistant 消息关联 */
const toolResultMap = computed(() => {
  const map = new Map<string, ChatMessage[]>()
  const convs = aiStore.conversations
  for (let i = 0; i < convs.length; i++) {
    if (convs[i].role === 'assistant') {
      const results: ChatMessage[] = []
      let j = i + 1
      while (j < convs.length && convs[j].role === 'tool') {
        results.push(convs[j])
        j++
      }
      if (results.length > 0) map.set(convs[i].id, results)
    }
  }
  return map
})

const toolResultExpanded = ref<Set<string>>(new Set())
function toggleToolResult(id: string) {
  const next = new Set(toolResultExpanded.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  toolResultExpanded.value = next
}

// ===== 思考过程伸缩栏 =====
// 默认展开正在流式接收的思考内容，已完成的默认折叠
const reasoningExpanded = ref<Set<string>>(new Set())

/** 切换思考过程展开/折叠 */
function toggleReasoning(msgId: string) {
  const next = new Set(reasoningExpanded.value)
  if (next.has(msgId)) next.delete(msgId)
  else next.add(msgId)
  reasoningExpanded.value = next
}

/** 是否应该展开思考过程（流式接收中自动展开，完成后保持用户选择状态） */
function isReasoningExpanded(msgId: string, streaming?: boolean): boolean {
  if (streaming) return true // 流式接收中始终展开
  return reasoningExpanded.value.has(msgId)
}

/** 思考过程是否可见（有内容或正在接收） */
function hasReasoning(msg: { reasoning?: string; reasoningStreaming?: boolean }): boolean {
  return !!(msg.reasoning && msg.reasoning.trim().length > 0) || !!msg.reasoningStreaming
}
</script>

<template>
  <div
    class="ai-chat-view"
    @dragover="handleDragOver"
    @dragleave="handleDragLeave"
    @drop="handleDrop"
    @paste="handlePaste"
  >
    <!-- Drag Overlay -->
    <div v-if="isDragging" class="drag-overlay">
      <div class="drag-overlay-content">
        <el-icon class="drag-icon"><Upload /></el-icon>
        <div class="drag-text">释放文件以上传</div>
        <div class="drag-sub">支持 TXT、JSON、MD、Word、Excel、PPT、图片等</div>
      </div>
    </div>

    <!-- 对话历史侧边栏 -->
    <transition name="slide-sidebar">
      <div v-if="showHistorySidebar" class="history-sidebar">
        <div class="sidebar-header">
          <span class="sidebar-title">对话历史</span>
          <el-button
            text
            size="small"
            :icon="Plus"
            @click="handleCreateConversation"
            title="新建对话"
          >
            新建
          </el-button>
        </div>
        <div class="sidebar-list">
          <div v-if="aiStore.conversationList.length === 0" class="sidebar-empty">
            暂无对话历史
          </div>
          <div
            v-for="conv in aiStore.conversationList"
            :key="conv.id"
            :class="['sidebar-item', { active: conv.id === aiStore.currentConversationId }]"
            @click="handleSwitchConversation(conv.id)"
          >
            <template v-if="renamingId === conv.id">
              <el-input
                v-model="renameInput"
                size="small"
                placeholder="输入新名称"
                @click.stop
                @keyup.enter="confirmRenameConversation"
                @keyup.escape="cancelRenameConversation"
              />
              <div class="rename-actions">
                <el-button text size="small" type="primary" @click.stop="confirmRenameConversation">确定</el-button>
                <el-button text size="small" @click.stop="cancelRenameConversation">取消</el-button>
              </div>
            </template>
            <template v-else>
              <div class="conv-item-header">
                <span :class="['conv-mode-tag', `mode-${conv.mode}`]">{{ getModeLabel(conv.mode) }}</span>
                <span class="conv-title" :title="conv.title">{{ conv.title }}</span>
              </div>
              <div class="conv-item-footer">
                <span class="conv-time">{{ formatConversationTime(conv.updatedAt) }}</span>
                <div class="conv-actions" @click.stop>
                  <el-button
                    text
                    size="small"
                    :icon="Edit"
                    @click="startRenameConversation(conv.id, conv.title)"
                    title="重命名"
                  />
                  <el-button
                    text
                    size="small"
                    :icon="Delete"
                    type="danger"
                    @click="handleDeleteConversation(conv.id, conv.title)"
                    title="删除"
                  />
                </div>
              </div>
            </template>
          </div>
        </div>
      </div>
    </transition>
    <!-- 侧边栏遮罩（点击关闭侧边栏） -->
    <div
      v-if="showHistorySidebar"
      class="sidebar-mask"
      @click="toggleHistorySidebar"
    ></div>
    <!-- Header -->
    <div class="chat-header">
      <div class="header-left">
        <el-button
          text
          size="small"
          :icon="List"
          @click="toggleHistorySidebar"
          title="对话历史"
          class="history-toggle-btn"
        />
        <span class="model-tag">agnes-2.0-flash</span>
        <!-- 模式切换开关 -->
        <el-radio-group
          :model-value="aiStore.chatMode"
          size="small"
          class="mode-switch"
          @change="handleChatModeChange"
        >
          <el-radio-button value="decompose">拆解模式</el-radio-button>
          <el-radio-button value="brainstorm">风暴模式</el-radio-button>
        </el-radio-group>
        <!-- 风暴子模式选择 -->
        <el-select
          v-if="aiStore.chatMode === 'brainstorm'"
          :model-value="aiStore.brainstormMode"
          size="small"
          class="brainstorm-submode"
          @change="handleBrainstormModeChange"
        >
          <el-option
            v-for="opt in brainstormModeOptions"
            :key="opt.value"
            :label="opt.label"
            :value="opt.value"
          />
        </el-select>
      </div>
      <div class="header-right">
        <FeatureTipsButton :tips="chatTips" />
        <el-button
          size="small"
          :icon="Delete"
          text
          @click="handleClear"
          :disabled="aiStore.conversations.length === 0"
        >
          清空对话
        </el-button>
      </div>
    </div>

    <!-- Message List -->
    <div class="message-list" ref="messageListRef">
      <div v-if="aiStore.conversations.length === 0" class="empty-state">
        <div class="empty-icon">🤖</div>
        <div class="empty-title">开始对话</div>
        <div class="empty-desc">向 AI 助手提问，获取任务管理建议</div>
      </div>

      <div
        v-for="msg in aiStore.conversations"
        :key="msg.id"
        v-show="msg.role !== 'tool'"
        :class="['message-item', `message-${msg.role}`]"
      >
        <div v-if="msg.role === 'assistant'" class="avatar avatar-ai">AI</div>

        <div style="display: flex; flex-direction: column; align-items: flex-end; gap: 4px; max-width: 85%;">
          <div :class="['message-bubble', `bubble-${msg.role}`]">
            <!-- User message -->
            <div v-if="msg.role === 'user'" class="message-text">
              <div>{{ msg.content }}</div>
              <!-- Attachments in user message -->
              <div v-if="msg.attachments && msg.attachments.length > 0" class="user-attachments">
                <div
                  v-for="att in msg.attachments"
                  :key="att.id"
                  :class="['user-attach-item', `attach-${att.type}`]"
                  @click="openPreview(att)"
                >
                  <img v-if="att.type === 'image' && att.previewUrl" :src="att.previewUrl" class="attach-thumb" />
                  <span v-else class="attach-icon">
                    <el-icon><Document /></el-icon>
                  </span>
                  <span class="attach-name">{{ att.name }}</span>
                  <span class="attach-size">{{ formatFileSize(att.size) }}</span>
                </div>
              </div>
            </div>

            <!-- Tool message (工具调用结果) -->
            <div v-else-if="msg.role === 'tool'" class="message-text tool-result">
              <div class="tool-label">工具执行结果</div>
              <div class="markdown-body" v-html="renderMarkdown(msg.content)"></div>
            </div>

            <!-- AI message -->
            <div v-else class="message-text">
              <!-- 思考过程伸缩栏 -->
              <div v-if="hasReasoning(msg)" class="reasoning-panel" :class="{ streaming: msg.reasoningStreaming }">
                <div class="reasoning-header" @click="toggleReasoning(msg.id)">
                  <span class="reasoning-icon">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      <path d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z"/>
                    </svg>
                  </span>
                  <span class="reasoning-title">
                    {{ msg.reasoningStreaming ? '思考中...' : '思考过程' }}
                  </span>
                  <span v-if="msg.reasoningStreaming" class="reasoning-loading-dots">
                    <span></span><span></span><span></span>
                  </span>
                  <span class="reasoning-toggle">
                    {{ isReasoningExpanded(msg.id, msg.reasoningStreaming) ? '收起' : '展开' }}
                  </span>
                  <span :class="['reasoning-arrow', { expanded: isReasoningExpanded(msg.id, msg.reasoningStreaming) }]">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                      <path d="M6 9l6 6 6-6"/>
                    </svg>
                  </span>
                </div>
                <div v-show="isReasoningExpanded(msg.id, msg.reasoningStreaming)" class="reasoning-body">
                  <div class="reasoning-content">{{ msg.reasoning || '正在思考...' }}</div>
                </div>
              </div>
              <!-- Tool calls (AI 请求的工具调用) -->
              <div v-if="msg.tool_calls && msg.tool_calls.length && !msg.content" class="tool-calls-info">
                <div v-for="tc in msg.tool_calls" :key="tc.id" class="tool-call-item">
                  调用工具：<code>{{ tc.function.name }}</code>
                  <span v-if="tc.function.arguments">
                    ({{ tryParseArgsPreview(tc.function.arguments) }})
                  </span>
                </div>
              </div>
              <div
                v-if="msg.content"
                class="markdown-body"
                v-html="renderMarkdown(msg.content)"
              ></div>
              <div v-else-if="aiStore.loading" class="typing-indicator">
                <span></span><span></span><span></span>
              </div>
              <div v-else-if="!msg.tool_calls || !msg.tool_calls.length" class="message-text-placeholder">暂无内容</div>
            </div>

            <!-- 工具执行结果（绿色可折叠，仅在 assistant 气泡中显示） -->
            <div v-if="msg.role === 'assistant' && toolResultMap.get(msg.id)?.length" class="tool-result-group">
              <div
                v-for="tr in toolResultMap.get(msg.id)!"
                :key="tr.id"
                class="tool-result-card"
              >
                <div class="tool-result-header" @click="toggleToolResult(tr.id)">
                  <span class="tool-result-icon">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/>
                    </svg>
                  </span>
                  <span class="tool-result-title">工具执行结果</span>
                  <span class="tool-result-toggle">{{ toolResultExpanded.has(tr.id) ? '收起' : '展开' }}</span>
                  <span :class="['tool-result-arrow', { expanded: toolResultExpanded.has(tr.id) }]">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                      <path d="M6 9l6 6 6-6"/>
                    </svg>
                  </span>
                </div>
                <div v-show="toolResultExpanded.has(tr.id)" class="tool-result-body">
                  <div class="markdown-body" v-html="renderMarkdown(tr.content)"></div>
                </div>
              </div>
            </div>

            <!-- 确认卡片（任务创建确认） -->
            <div v-if="isPendingConfirmMessage(msg.id) && aiStore.pendingCreateTask" class="confirm-card-full">
              <!-- 任务标题 -->
              <div class="confirm-section">
                <div class="confirm-label">任务标题</div>
                <el-input
                  :model-value="String(aiStore.pendingCreateTask.args.title || '')"
                  @update:model-value="(v: string) => aiStore.updatePendingTaskField('title', v)"
                  size="small"
                  placeholder="任务标题"
                />
              </div>

              <!-- 任务描述 -->
              <div class="confirm-section">
                <div class="confirm-label-row">
                  <span class="confirm-label">描述</span>
                  <el-button text size="small" @click="showDescEdit = !showDescEdit">
                    {{ showDescEdit ? '收起' : '编辑' }}
                  </el-button>
                </div>
                <el-input
                  v-if="showDescEdit"
                  :model-value="String(aiStore.pendingCreateTask.args.description || '')"
                  @update:model-value="(v: string) => aiStore.updatePendingTaskField('description', v)"
                  type="textarea"
                  :rows="2"
                  size="small"
                  placeholder="任务描述（可选）"
                />
                <div v-else class="confirm-desc-preview">
                  {{ String(aiStore.pendingCreateTask.args.description || '（无描述）') }}
                </div>
              </div>

              <!-- 优先级 -->
              <div class="confirm-section">
                <div class="confirm-label">优先级</div>
                <div class="priority-selector">
                  <el-button
                    v-for="p in ['low', 'medium', 'high', 'urgent']" :key="p"
                    :type="(aiStore.pendingCreateTask.args.priority || 'medium') === p ? 'primary' : 'default'"
                    size="small"
                    @click="aiStore.updatePendingTaskField('priority', p)"
                  >{{ { low: '低', medium: '中', high: '高', urgent: '紧急' }[p] || p }}</el-button>
                </div>
              </div>

              <!-- 子任务树 -->
              <div class="confirm-section">
                <div class="confirm-label-row">
                  <span class="confirm-label">
                    子任务（{{ flattenTree(aiStore.pendingCreateTask.parsedSubtasks).length }} 项）
                    <span v-if="aiStore.pendingCreateTask.parsedSubtasks.length >= 10" class="limit-warning">已达上限</span>
                  </span>
                  <el-button
                    v-if="aiStore.pendingCreateTask.parsedSubtasks.length < 10"
                    text size="small" @click="startAddSubtask(null)"
                  >
                    + 添加
                  </el-button>
                </div>

                <!-- 添加根子任务输入框 -->
                <div v-if="showAddInput && addingToParentId === null" class="add-subtask-row">
                  <el-input
                    v-model="newSubtaskTitle"
                    size="small"
                    placeholder="输入子任务名称"
                    @keyup.enter="confirmAddSubtask"
                    @keyup.escape="cancelAddSubtask"
                  />
                  <el-button type="primary" size="small" @click="confirmAddSubtask">确定</el-button>
                  <el-button size="small" @click="cancelAddSubtask">取消</el-button>
                </div>

                <div class="subtask-tree">
                  <div
                    v-for="{ node, depth, hasChildren, expanded } in visibleSubtaskNodes"
                    :key="node.id"
                    class="subtask-tree-node"
                    :style="{ paddingLeft: 12 + depth * 28 + 'px' }"
                  >
                    <!-- 展开/折叠箭头 -->
                    <span
                      v-if="hasChildren"
                      :class="['collapse-arrow', { expanded }]"
                      @click.stop="toggleSubtaskExpand(node.id)"
                      title="展开/折叠子步骤"
                    >
                      <svg width="12" height="12" viewBox="0 0 12 12">
                        <path d="M4 2l5 4-5 4" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
                      </svg>
                    </span>
                    <span v-else class="collapse-arrow-placeholder"></span>

                    <!-- 缩进连接线 -->
                    <template v-if="depth > 0">

                    </template>

                    <!-- 编辑或显示 -->
                    <template v-if="editingSubtaskId === node.id">
                      <el-input
                        v-model="editingSubtaskTitle"
                        size="small"
                        class="subtask-edit-input"
                        @keyup.enter="saveEditSubtask"
                        @keyup.escape="cancelEditSubtask"
                      />
                      <el-button text size="small" @click="saveEditSubtask">确定</el-button>
                      <el-button text size="small" @click="cancelEditSubtask">取消</el-button>
                    </template>
                    <template v-else>
                      <span class="subtask-title" @click="startEditSubtask(node.id, node.title)">
                        {{ node.title }}
                      </span>
                      <el-button
                        text
                        size="small"
                        class="subtask-add-child-btn"
                        @click="startAddSubtask(node.id)"
                        title="添加子步骤"
                      >
                        +
                      </el-button>
                      <el-button
                        text
                        size="small"
                        class="subtask-decompose-btn"
                        @click="handleDecomposeNode(node.id)"
                        :disabled="aiStore.loading"
                        title="拆解该子任务为更细步骤"
                      >
                        <svg width="12" height="12" viewBox="0 0 12 12"><path d="M2 6h8M6 2v8" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linecap="round"/></svg>
                      </el-button>
                      <el-button
                        text
                        size="small"
                        type="danger"
                        class="subtask-del-btn"
                        @click="handleRemoveSubtask(node.id)"
                        title="删除"
                      >
                        <el-icon><Close /></el-icon>
                      </el-button>
                    </template>

                    <!-- 添加子步骤输入框 -->
                    <div v-if="showAddInput && addingToParentId === node.id" class="add-subtask-row" style="margin-top: 4px;">
                      <el-input
                        v-model="newSubtaskTitle"
                        size="small"
                        placeholder="子步骤名称"
                        @keyup.enter="confirmAddSubtask"
                        @keyup.escape="cancelAddSubtask"
                      />
                      <el-button type="primary" size="small" @click="confirmAddSubtask">确定</el-button>
                      <el-button size="small" @click="cancelAddSubtask">取消</el-button>
                    </div>
                  </div>
                  <div v-if="visibleSubtaskNodes.length === 0" class="subtask-empty">
                    暂无子任务
                  </div>
                </div>
              </div>

              <!-- 操作按钮 -->
              <div class="confirm-card-actions">
                <el-button
                  :icon="RefreshRight"
                  @click="handleRetryCreate"
                  :disabled="aiStore.loading"
                >
                  重试
                </el-button>
                <el-button
                  type="primary"
                  @click="handleConfirmCreate"
                  :disabled="aiStore.loading"
                  :loading="aiStore.loading"
                >
                  确认
                </el-button>
                <el-button
                  :icon="MagicStick"
                  @click="handleDecomposeTask"
                  :disabled="aiStore.loading"
                >
                  拆解
                </el-button>
              </div>
            </div>

            <!-- A6.1：通用工具二次确认卡片（update_progress / create/update/delete_brainstorm_node / batch_create） -->
            <div
              v-if="aiStore.pendingToolConfirmation?.messageId === msg.id"
              class="confirm-card-full tool-confirm-card"
            >
              <!-- 标题：工具名 + 复述 -->
              <div class="confirm-section">
                <div class="confirm-label">
                  🔔 写操作待确认
                  <span class="tool-name-badge">
                    {{ TOOL_NAME_CN_MAP[aiStore.pendingToolConfirmation.toolName] || aiStore.pendingToolConfirmation.toolName }}
                  </span>
                </div>
                <div class="tool-summary">{{ aiStore.pendingToolConfirmation.summary }}</div>
              </div>

              <!-- 参数详情（只读展示） -->
              <div class="confirm-section">
                <div class="confirm-label">参数详情</div>
                <div class="tool-args-list">
                  <div
                    v-for="item in formatToolArgs(aiStore.pendingToolConfirmation.args)"
                    :key="item.key"
                    class="tool-arg-row"
                  >
                    <span class="tool-arg-key">{{ item.key }}</span>
                    <span class="tool-arg-value">{{ item.value }}</span>
                  </div>
                </div>
              </div>

              <!-- 操作按钮 -->
              <div class="confirm-card-actions">
                <el-button
                  type="primary"
                  @click="handleConfirmToolCall"
                  :disabled="aiStore.loading"
                  :loading="aiStore.loading"
                >
                  确认执行
                </el-button>
                <el-button
                  @click="handleCancelToolCall"
                  :disabled="aiStore.loading"
                >
                  取消
                </el-button>
              </div>
            </div>

            <!-- AI Question -->
            <div v-if="msg.question && msg.role === 'assistant'" class="question-area">
              <div class="question-prompt">
                {{ msg.question.question }}
                <span v-if="aiStore.pendingClarify?.messageId === msg.id" class="clarify-badge">需要确认</span>
              </div>

              <!-- 已回答状态：只显示答案 -->
              <template v-if="msg.question.answered">
                <div class="question-answered">
                  <span class="answered-label">你的回答：</span>
                  <span class="answered-text">{{ msg.question.answerText }}</span>
                </div>
              </template>

              <!-- 未回答状态：显示选项和提交 -->
              <template v-else>
                <div
                  class="question-options"
                  :class="{ 'multiple': msg.question.allowMultiple }"
                >
                  <div
                    v-for="option in msg.question.options"
                    :key="option.id"
                    class="question-option"
                    :class="{
                      selected: msg.question?.selectedOptions?.includes(option.id),
                      single: !msg.question.allowMultiple
                    }"
                    @click="handleOptionToggle(msg.id, option.id, msg.question.allowMultiple)"
                  >
                    <div class="option-radio" v-if="!msg.question.allowMultiple">
                      <div class="radio-dot" :class="{ checked: msg.question?.selectedOptions?.includes(option.id) }" />
                    </div>
                    <div class="option-checkbox" v-else>
                      <svg viewBox="0 0 16 16" class="check-icon" :class="{ checked: msg.question?.selectedOptions?.includes(option.id) }">
                        <path d="M3 8 L6 11 L13 4" />
                      </svg>
                    </div>
                    <span class="option-label">{{ option.label }}</span>
                  </div>
                </div>
                <div class="question-other">
                  <el-input
                    v-model="msg.question.customInput"
                    size="small"
                    placeholder="或其他回答..."
                    @input="handleCustomInputChange(msg.id, $event)"
                    @keyup.enter="handleAnswerQuestion(msg.id)"
                  />
                  <el-button
                    type="primary"
                    size="small"
                    @click="handleAnswerQuestion(msg.id)"
                    :disabled="!msg.question.customInput?.trim() && !msg.question?.selectedOptions?.length"
                  >
                    提交
                  </el-button>
                </div>
              </template>

            </div>
          </div>

          <!-- Message actions (below bubble, right aligned for user) -->
          <div v-if="msg.role === 'user'" class="message-actions">
            <el-tooltip content="复制全部" placement="top" :show-after="500">
              <el-button
                circle
                text
                size="small"
                :icon="CopyDocument"
                @click="handleCopyMessage(msg.id)"
              />
            </el-tooltip>
            <el-tooltip content="转为头脑风暴" placement="top" :show-after="500">
              <el-button
                circle
                text
                size="small"
                :icon="MagicStick"
                @click="handleConvertToBrainstorm(msg.id)"
              />
            </el-tooltip>
            <el-tooltip content="重试" placement="top" :show-after="500">
              <el-button
                circle
                text
                size="small"
                :icon="RefreshRight"
                @click="handleRetryMessage(msg.id)"
              />
            </el-tooltip>
            <el-tooltip content="撤回" placement="top" :show-after="500">
              <el-button
                circle
                text
                size="small"
                :icon="Back"
                @click="handleUndoMessage(msg.id)"
              />
            </el-tooltip>
          </div>
          <div v-else class="message-actions ai-message-actions">
            <span class="message-time-text">{{ formatTime(msg.timestamp) }}</span>
            <el-tooltip content="复制" placement="top" :show-after="500">
              <el-button
                circle
                text
                size="small"
                :icon="CopyDocument"
                @click="handleCopyMessage(msg.id)"
              />
            </el-tooltip>
            <el-tooltip
              :content="isSpeaking && playingMessageId === msg.id ? '停止播放' : '语音播放'"
              placement="top"
              :show-after="500"
            >
              <el-button
                circle
                text
                size="small"
                :icon="isSpeaking && playingMessageId === msg.id ? VideoPause : VideoPlay"
                :loading="tts.connectionState.value === 'connecting' && playingMessageId === msg.id"
                @click="handleToggleSpeak(msg.id, msg.content)"
              />
            </el-tooltip>
            <el-tooltip content="转为头脑风暴" placement="top" :show-after="500">
              <el-button
                circle
                text
                size="small"
                :icon="MagicStick"
                @click="handleConvertToBrainstorm(msg.id)"
              />
            </el-tooltip>
            <el-dropdown trigger="click" @command="(cmd: ExpandScenario) => handleGenerateExpandSuggestions(msg.id, cmd)" placement="top-end">
              <el-tooltip content="生成拓展建议（流式+播报联动）" placement="top" :show-after="500">
                <el-button
                  circle
                  text
                  size="small"
                  :icon="Aim"
                  :loading="expandSuggestions.generating.value"
                />
              </el-tooltip>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item command="diverge">发散拓展（多维度）</el-dropdown-item>
                  <el-dropdown-item command="classify">分类整理（结构化）</el-dropdown-item>
                  <el-dropdown-item command="deepdive">深挖细节（可执行）</el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </div>
        </div>

        <div v-if="msg.role === 'user'" class="avatar avatar-user">我</div>
      </div>
    </div>

    <!-- Input Area -->
    <div class="input-area">
      <!-- AI Suggestions -->
      <div class="ai-suggestions-bar">
        <div
          v-for="suggestion in aiSuggestions"
          :key="suggestion.label"
          class="suggestion-chip"
          :class="{ disabled: !!aiStore.pendingCreateTask || !!aiStore.pendingClarify }"
          @click="handleSuggestionClick(suggestion)"
        >
          <el-icon>
            <component :is="suggestion.icon" />
          </el-icon>
          <span>{{ suggestion.label }}</span>
        </div>
      </div>

      <!-- Attachment Preview -->
      <div v-if="aiStore.currentAttachments.length > 0" class="attachment-preview-bar">
        <div
          v-for="att in aiStore.currentAttachments"
          :key="att.id"
          :class="['attachment-preview-item', `attach-status-${att.status}`, { clickable: att.status === 'ready' }]"
          @click="att.status === 'ready' && openPreview(att)"
        >
          <!-- Image preview -->
          <img v-if="att.previewUrl" :src="att.previewUrl" class="att-preview-img" />
          <!-- File icon -->
          <span v-else class="att-file-icon">
            <el-icon><Document /></el-icon>
          </span>
          <!-- Loading spinner -->
          <div v-if="att.status === 'parsing'" class="att-loading">
            <el-icon class="is-loading"><Loading /></el-icon>
          </div>
          <!-- Error -->
          <div v-if="att.status === 'error'" class="att-error" :title="att.error">
            <el-icon><WarningFilled /></el-icon>
          </div>
          <!-- Delete button (top-right) -->
          <button class="att-delete-btn" @click.stop="handleRemoveAttachment(att.id)" title="移除">
            <el-icon><Close /></el-icon>
          </button>
          <div class="att-name-label">{{ att.name }}</div>
        </div>
      </div>

      <div class="input-wrapper" :class="{ focused: false, recording: isRecording }">
        <el-button
          class="upload-btn"
          :icon="Upload"
          circle
          text
          size="small"
          :disabled="!!aiStore.pendingCreateTask || !!aiStore.pendingClarify"
          @click="handleFileSelect"
          title="上传文件"
        />
        <el-input
          ref="textareaRef"
          v-model="inputContent"
          type="textarea"
          :autosize="{ minRows: 1, maxRows: 4 }"
          :placeholder="isRecording ? '正在聆听...（再次点击麦克风结束录音）' : '输入消息，Enter 发送，Shift+Enter 换行；支持拖拽/粘贴文件...'"
          :disabled="isInputDisabled"
          resize="none"
          @keydown="handleKeydown"
        />
        <!-- 语音输入按钮（麦克风） -->
        <el-button
          class="voice-btn"
          :class="{ recording: isRecording }"
          :icon="Microphone"
          circle
          text
          size="small"
          :disabled="!!aiStore.pendingCreateTask || !!aiStore.pendingClarify || aiStore.loading"
          @click="toggleVoiceRecording"
          :title="isRecording ? '停止录音' : '语音输入'"
        />
        <!-- A0.4 语音对话模式切换按钮（AI 回复自动播报 + 语音打断） -->
        <el-button
          class="voice-conversation-btn"
          :class="{ active: voiceConversationMode }"
          :icon="VideoPlay"
          circle
          text
          size="small"
          @click="toggleVoiceConversationMode"
          :title="voiceConversationMode ? '关闭语音对话模式' : '开启语音对话模式（AI 回复自动播报，说话时自动打断）'"
        />
        <!-- 停止按钮（AI 回复中） -->
        <el-button
          v-if="aiStore.loading"
          type="danger"
          :icon="Close"
          circle
          size="small"
          class="stop-btn"
          @click="handleStopConversation"
          title="停止对话"
        />
        <!-- 发送按钮 -->
        <el-button
          v-else
          type="primary"
          :icon="Promotion"
          circle
          size="small"
          class="send-btn"
          :disabled="(!inputContent.trim() && !aiStore.currentAttachments.filter(a => a.status === 'ready').length) || !!aiStore.pendingCreateTask || !!aiStore.pendingClarify"
          @click="handleSend"
        />
      </div>

      <!-- Hidden file input -->
      <input
        ref="fileInputRef"
        type="file"
        :accept="SUPPORTED_FILE_TYPES"
        multiple
        style="display: none"
        @change="handleFileInputChange"
      />
    </div>

    <!-- ===== Preview Modal ===== -->
    <Teleport to="body">
      <div v-if="previewAttachment" class="preview-overlay">
        <div class="preview-modal">
          <!-- Header -->
          <div class="preview-header">
            <div class="preview-header-left">
              <span class="preview-file-type">{{ getFileTypeLabel(previewAttachment.type) }}</span>
              <span class="preview-file-name">{{ previewAttachment.name }}</span>
              <span class="preview-file-size">{{ formatFileSize(previewAttachment.size) }}</span>
            </div>
            <div class="preview-header-right">
              <el-button
                :icon="Close"
                circle
                text
                size="small"
                @click="closePreview"
                title="关闭预览"
              />
            </div>
          </div>

          <!-- Image Preview -->
          <div v-if="previewAttachment.type === 'image' && previewAttachment.previewUrl" class="preview-image-wrapper">
            <img :src="previewAttachment.previewUrl" class="preview-image" />
          </div>

          <!-- Text/Document Preview -->
          <div v-else-if="isTextPreview(previewAttachment)" class="preview-text-wrapper">
            <pre class="preview-text-content">{{ previewAttachment.content }}</pre>
          </div>

          <!-- Fallback -->
          <div v-else class="preview-fallback">
            <el-icon class="preview-fallback-icon"><Document /></el-icon>
            <div class="preview-fallback-text">无法预览此文件类型</div>
          </div>

          <!-- Footer: navigation hints -->
          <div class="preview-footer">
            <span>按 <kbd>Esc</kbd> 关闭</span>
            <span>按 <kbd>←</kbd> <kbd>→</kbd> 切换文件</span>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.ai-chat-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  background-color: var(--card-bg);
  border-radius: 8px;
  border: 1px solid var(--border-color);
  overflow: hidden;
}

/* Header */
.chat-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid var(--border-color);
  background-color: var(--card-bg);
  flex-shrink: 0;
}

.header-left {
  display: flex;
  align-items: center;
  gap: 12px;
}

.model-tag {
  font-size: 12px;
  color: var(--text-secondary);
  background-color: var(--hover-bg);
  padding: 4px 10px;
  border-radius: 4px;
  border: 1px solid var(--border-color);
}

.header-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

/* 模式切换开关 */
.mode-switch {
  flex-shrink: 0;
}

.mode-switch :deep(.el-radio-button__inner) {
  font-size: 12px;
  padding: 6px 12px;
}

.brainstorm-submode {
  width: 130px;
}

.brainstorm-submode :deep(.el-select__wrapper) {
  font-size: 12px;
  min-height: 28px;
}

.history-toggle-btn {
  padding: 4px;
  color: var(--text-secondary);
}

.history-toggle-btn:hover {
  color: var(--primary-color);
}

/* ===== 对话历史侧边栏 ===== */
.history-sidebar {
  position: absolute;
  top: 0;
  left: 0;
  bottom: 0;
  width: 260px;
  background-color: var(--card-bg);
  border-right: 1px solid var(--border-color);
  z-index: 50;
  display: flex;
  flex-direction: column;
  box-shadow: 2px 0 8px rgba(0, 0, 0, 0.08);
}

.sidebar-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 14px;
  border-bottom: 1px solid var(--border-color);
  flex-shrink: 0;
}

.sidebar-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}

.sidebar-list {
  flex: 1;
  overflow-y: auto;
  padding: 8px;
}

.sidebar-empty {
  text-align: center;
  color: var(--text-secondary);
  font-size: 13px;
  padding: 32px 16px;
}

.sidebar-item {
  padding: 10px 12px;
  border-radius: 6px;
  cursor: pointer;
  transition: background 0.15s ease;
  margin-bottom: 4px;
  border: 1px solid transparent;
}

.sidebar-item:hover {
  background-color: var(--hover-bg);
}

.sidebar-item.active {
  background-color: rgba(64, 158, 255, 0.1);
  border-color: var(--primary-color-light);
}

.conv-item-header {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 4px;
}

.conv-mode-tag {
  font-size: 10px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 3px;
  flex-shrink: 0;
  background-color: rgba(64, 158, 255, 0.15);
  color: var(--primary-color);
}

.conv-mode-tag.mode-brainstorm {
  background-color: rgba(230, 162, 60, 0.15);
  color: #e6a23c;
}

.conv-title {
  font-size: 13px;
  color: var(--text-primary);
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
  min-width: 0;
}

.conv-item-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.conv-time {
  font-size: 11px;
  color: var(--text-secondary);
  opacity: 0.7;
}

.conv-actions {
  display: flex;
  gap: 2px;
  opacity: 0;
  transition: opacity 0.15s;
}

.sidebar-item:hover .conv-actions {
  opacity: 1;
}

.conv-actions .el-button {
  padding: 2px;
  color: var(--text-secondary);
}

.conv-actions .el-button:hover {
  color: var(--primary-color);
}

.conv-actions .el-button.el-button--danger:hover {
  color: #f56c6c;
}

.rename-actions {
  display: flex;
  gap: 4px;
  margin-top: 6px;
  justify-content: flex-end;
}

/* 侧边栏遮罩 */
.sidebar-mask {
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.15);
  z-index: 40;
}

/* 侧边栏滑入动画 */
.slide-sidebar-enter-active,
.slide-sidebar-leave-active {
  transition: transform 0.25s ease, opacity 0.25s ease;
}

.slide-sidebar-enter-from,
.slide-sidebar-leave-to {
  transform: translateX(-100%);
  opacity: 0;
}

/* Message List */
.message-list {
  flex: 1;
  overflow-y: auto;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* Empty State */
.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex: 1;
  color: var(--text-secondary);
  gap: 8px;
}

.empty-icon {
  font-size: 48px;
  margin-bottom: 8px;
}

.empty-title {
  font-size: 16px;
  font-weight: 600;
  color: var(--text-primary);
}

.empty-desc {
  font-size: 13px;
}

/* Message Item */
.message-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  max-width: 85%;
  min-width: 0;
}

.message-user {
  align-self: flex-end;
  flex-direction: row-reverse;
}

.message-assistant {
  align-self: flex-start;
}

/* Avatar */
.avatar {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-weight: 600;
  flex-shrink: 0;
}

.avatar-ai {
  background-color: var(--active-bg);
  color: var(--primary-color);
  border: 1px solid var(--primary-color-light);
}

.avatar-user {
  background-color: var(--primary-color);
  color: #fff;
}

/* Message Bubble */
.message-bubble {
  padding: 10px 14px;
  border-radius: 12px;
  position: relative;
  line-height: 1.6;
  word-break: break-word;
  overflow-wrap: break-word;
  min-width: 0;
  max-width: 100%;
}

.bubble-user {
  background-color: var(--primary-color);
  color: #fff;
  border-bottom-right-radius: 4px;
}

.bubble-assistant {
  background-color: var(--hover-bg);
  color: var(--text-primary);
  border-bottom-left-radius: 4px;
  border: 1px solid var(--border-color);
}

.message-text {
  font-size: 14px;
}

.message-time {
  font-size: 11px;
  color: var(--text-secondary);
  margin-top: 4px;
  text-align: right;
  opacity: 0.7;
}

.bubble-user .message-time {
  color: rgba(255, 255, 255, 0.7);
}

/* Message Actions */
.message-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  justify-content: flex-end;
}

.ai-message-actions {
  justify-content: flex-start;
  gap: 6px;
}

.message-time-text {
  font-size: 11px;
  color: var(--text-secondary);
  opacity: 0.7;
  margin-right: 2px;
}

.message-actions .el-button {
  color: var(--text-secondary);
  padding: 4px;
  opacity: 0;
  transition: opacity 0.2s;
}

.ai-message-actions .el-button {
  opacity: 1;
}

.message-item:hover .message-actions .el-button {
  opacity: 1;
}

.message-actions .el-button:hover {
  color: var(--primary-color);
  background-color: var(--hover-bg);
}

/* Typing Indicator */
.typing-indicator {
  display: flex;
  gap: 4px;
  padding: 4px 0;
}

.typing-indicator span {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background-color: var(--text-secondary);
  animation: typing-bounce 1.4s infinite ease-in-out;
}

.typing-indicator span:nth-child(1) {
  animation-delay: 0s;
}

.typing-indicator span:nth-child(2) {
  animation-delay: 0.2s;
}

.typing-indicator span:nth-child(3) {
  animation-delay: 0.4s;
}

.message-text-placeholder {
  color: var(--text-secondary);
  font-size: 13px;
  font-style: italic;
  padding: 4px 0;
}

/* Tool Call / Tool Result 消息样式 */
.tool-calls-info {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 8px;
  padding: 8px 10px;
  background: rgba(64, 158, 255, 0.08);
  border-radius: 8px;
  border: 1px solid rgba(64, 158, 255, 0.2);
}

.tool-call-item {
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.5;
}

.tool-call-item code {
  background: rgba(64, 158, 255, 0.12);
  color: #409eff;
  padding: 1px 5px;
  border-radius: 3px;
  font-size: 11px;
  font-weight: 600;
}

.tool-result {
  background: rgba(103, 194, 58, 0.06);
  border: 1px solid rgba(103, 194, 58, 0.2);
}

.tool-label {
  font-size: 11px;
  color: #67c23a;
  font-weight: 600;
  margin-bottom: 4px;
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

@keyframes typing-bounce {
  0%,
  80%,
  100% {
    transform: scale(0.6);
    opacity: 0.4;
  }
  40% {
    transform: scale(1);
    opacity: 1;
  }
}

/* Markdown Styles */
.markdown-body :deep(.md-h) {
  margin: 8px 0 4px;
  font-weight: 600;
}

.markdown-body :deep(.md-h2) {
  font-size: 16px;
}

.markdown-body :deep(.md-h3) {
  font-size: 15px;
}

.markdown-body :deep(.md-h4) {
  font-size: 14px;
}

.markdown-body :deep(.md-code-block) {
  background-color: var(--bg-color);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  padding: 8px 12px;
  margin: 8px 0;
  overflow-x: auto;
  max-width: 100%;
  font-size: 12px;
  line-height: 1.5;
}

.markdown-body :deep(.md-inline-code) {
  background-color: var(--bg-color);
  border: 1px solid var(--border-color);
  border-radius: 3px;
  padding: 1px 4px;
  font-size: 12px;
  word-break: break-all;
}

.markdown-body :deep(.md-ul) {
  padding-left: 20px;
  margin: 4px 0;
}

.markdown-body :deep(.md-li) {
  list-style: disc;
  margin: 2px 0;
}

/* Suggestions */
.suggestions-area {
  margin-top: 4px;
}

/* Input Area */
.input-area {
  padding: 12px 16px;
  border-top: 1px solid var(--border-color);
  background-color: var(--card-bg);
  flex-shrink: 0;
}

/* AI Suggestions Bar */
.ai-suggestions-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
  flex-wrap: wrap;
}

.suggestion-chip {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px 12px;
  border-radius: 16px;
  border: 1px solid var(--border-color);
  background-color: var(--bg-color);
  color: var(--text-secondary);
  font-size: 12px;
  cursor: pointer;
  transition: all 0.2s;
  user-select: none;
}

.suggestion-chip:hover {
  border-color: var(--primary-color);
  color: var(--primary-color);
  background-color: var(--hover-bg);
}

.suggestion-chip.disabled {
  opacity: 0.5;
  cursor: not-allowed;
  pointer-events: none;
}

.suggestion-chip .el-icon {
  font-size: 14px;
}

/* Confirm Card（任务创建确认-可编辑树形卡片） */
.confirm-card-full {
  margin-top: 12px;
  background-color: var(--card-bg);
  border-radius: 10px;
  border: 1px solid var(--border-color);
  padding: 14px 16px;
  box-shadow: 0 2px 8px var(--shadow-color);
}

/* ===== A6.1：通用工具二次确认卡片样式 ===== */
.tool-confirm-card {
  border-left: 3px solid #f59e0b;
}

.tool-name-badge {
  display: inline-block;
  margin-left: 8px;
  padding: 2px 8px;
  background-color: #fef3c7;
  color: #92400e;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 600;
}

.tool-summary {
  margin-top: 8px;
  font-size: 14px;
  color: var(--text-primary);
  line-height: 1.5;
  padding: 8px 10px;
  background-color: var(--bg-secondary, rgba(0, 0, 0, 0.03));
  border-radius: 6px;
}

.tool-args-list {
  margin-top: 4px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  overflow: hidden;
}

.tool-arg-row {
  display: flex;
  padding: 6px 10px;
  font-size: 12px;
  border-bottom: 1px solid var(--border-color);
  word-break: break-all;
}

.tool-arg-row:last-child {
  border-bottom: none;
}

.tool-arg-key {
  flex: 0 0 110px;
  font-weight: 600;
  color: var(--text-secondary);
}

.tool-arg-value {
  flex: 1;
  color: var(--text-primary);
  font-family: 'Consolas', 'Monaco', monospace;
  white-space: pre-wrap;
}

.confirm-section {
  margin-bottom: 12px;
}

.confirm-section:last-of-type {
  margin-bottom: 0;
}

.confirm-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.5px;
  margin-bottom: 6px;
}

.confirm-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
}

.limit-warning {
  font-size: 11px;
  color: #e6a23c;
  font-weight: 500;
  text-transform: none;
  letter-spacing: 0;
  margin-left: 6px;
}

.confirm-desc-preview {
  font-size: 13px;
  color: var(--text-secondary);
  line-height: 1.5;
  padding: 4px 0;
}

.priority-selector {
  display: flex;
  gap: 6px;
}

.priority-selector .el-button {
  min-width: 56px;
  font-size: 12px;
}

.subtask-tree {
  border: 1px solid var(--border-color);
  border-radius: 6px;
  padding: 6px 0;
  max-height: 400px;
  overflow-y: auto;
}

.subtask-tree-node {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 12px;
  position: relative;
  min-height: 28px;
}

.subtask-tree-node:hover {
  background-color: var(--hover-bg);
}

.subtask-edit-input {
  flex: 1;
  font-size: 13px;
  color: var(--text-primary);
  cursor: pointer;
  padding: 2px 6px;
  border-radius: 4px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.subtask-title:hover {
  background-color: var(--hover-bg);
}

.subtask-edit-input {
  flex: 1;
  min-width: 80px;
}

.subtask-add-child-btn,
.subtask-decompose-btn,
.subtask-del-btn {
  opacity: 0;
  transition: opacity 0.15s;
  flex-shrink: 0;
}

.subtask-tree-node:hover .subtask-add-child-btn,
.subtask-tree-node:hover .subtask-decompose-btn,
.subtask-tree-node:hover .subtask-del-btn {
  opacity: 1;
}

.collapse-arrow {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  cursor: pointer;
  color: var(--text-secondary);
  transition: transform 0.2s ease;
  border-radius: 3px;
}

.collapse-arrow:hover {
  background-color: var(--hover-bg);
  color: var(--text-primary);
}

.collapse-arrow.expanded {
  transform: rotate(90deg);
}

.collapse-arrow-placeholder {
  display: inline-block;
  width: 16px;
  height: 16px;
  flex-shrink: 0;
}

.add-subtask-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 0;
}

.add-subtask-row .el-input {
  flex: 1;
  min-width: 80px;
}

.subtask-empty {
  text-align: center;
  color: var(--text-secondary);
  font-size: 12px;
  padding: 16px;
}

/* 复用原有确认按钮样式 */
.confirm-card-actions {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 12px 16px 0;
}

.confirm-card-actions .el-button {
  min-width: 100px;
  font-size: 13px;
}

/* Question Area */
.question-area {
  margin-top: 12px;
  padding: 12px;
  background-color: rgba(64, 158, 255, 0.05);
  border-radius: 8px;
  border: 1px solid var(--primary-color-light);
}

.question-prompt {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-primary);
  margin-bottom: 10px;
  line-height: 1.5;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.clarify-badge {
  display: inline-flex;
  align-items: center;
  font-size: 11px;
  font-weight: 600;
  color: #e6a23c;
  background-color: rgba(230, 162, 60, 0.1);
  border: 1px solid rgba(230, 162, 60, 0.3);
  padding: 1px 8px;
  border-radius: 10px;
  white-space: nowrap;
}

.question-options {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.question-options.multiple {
  gap: 8px;
}

.question-option {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-radius: 6px;
  border: 1px solid var(--border-color);
  background-color: var(--bg-color);
  cursor: pointer;
  transition: all 0.2s;
  user-select: none;
}

.question-option:hover {
  border-color: var(--primary-color);
  background-color: var(--hover-bg);
}

.question-option.selected {
  border-color: var(--primary-color);
  background-color: rgba(64, 158, 255, 0.1);
}

.option-radio {
  width: 16px;
  height: 16px;
  border-radius: 50%;
  border: 2px solid var(--border-color);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.radio-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background-color: transparent;
  transition: all 0.2s;
}

.radio-dot.checked {
  background-color: var(--primary-color);
}

.option-checkbox {
  width: 16px;
  height: 16px;
  border-radius: 3px;
  border: 2px solid var(--border-color);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.check-icon {
  width: 12px;
  height: 12px;
  stroke: var(--primary-color);
  stroke-width: 2;
  fill: none;
  opacity: 0;
  transition: all 0.2s;
}

.check-icon.checked {
  opacity: 1;
}

.option-label {
  font-size: 13px;
  color: var(--text-primary);
  flex: 1;
}

.question-other {
  display: flex;
  gap: 8px;
  margin-top: 10px;
  align-items: center;
}

.question-other .el-input {
  flex: 1;
}

.question-answered {
  display: flex;
  align-items: baseline;
  gap: 4px;
  padding: 8px 12px;
  background-color: rgba(64, 158, 255, 0.08);
  border-radius: 6px;
  margin-top: 8px;
}

.answered-label {
  font-size: 12px;
  color: var(--text-secondary);
  flex-shrink: 0;
}

.answered-text {
  font-size: 13px;
  color: var(--primary-color);
  font-weight: 500;
}

.question-footer {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px dashed var(--border-color);
}

.question-footer .footer-label {
  font-size: 12px;
  color: var(--text-secondary);
}

.input-wrapper {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  padding: 8px 12px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background-color: var(--bg-color);
  transition: border-color 0.2s, box-shadow 0.2s;
}

.input-wrapper:focus-within {
  border-color: var(--primary-color);
  box-shadow: 0 0 0 2px rgba(64, 158, 255, 0.15);
}

.input-wrapper :deep(.el-textarea__inner) {
  border: none !important;
  box-shadow: none !important;
  background: transparent !important;
  padding: 0;
  font-size: 14px;
  line-height: 1.6;
}

.input-wrapper :deep(.el-textarea__inner:focus) {
  border: none !important;
  box-shadow: none !important;
}

.send-btn {
  flex-shrink: 0;
  margin-bottom: 2px;
}

.stop-btn {
  flex-shrink: 0;
  margin-bottom: 2px;
  animation: pulse-stop 1.5s ease-in-out infinite;
}

@keyframes pulse-stop {
  0%, 100% { box-shadow: 0 0 0 0 rgba(245, 108, 108, 0.4); }
  50% { box-shadow: 0 0 0 6px rgba(245, 108, 108, 0); }
}

/* ===== Drag Overlay ===== */
.drag-overlay {
  position: absolute;
  inset: 0;
  background: rgba(64, 158, 255, 0.08);
  border: 2px dashed var(--primary-color);
  border-radius: 8px;
  z-index: 100;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.drag-overlay-content {
  text-align: center;
  color: var(--primary-color);
}

.drag-icon {
  font-size: 48px;
  margin-bottom: 8px;
}

.drag-text {
  font-size: 16px;
  font-weight: 600;
  margin-bottom: 4px;
}

.drag-sub {
  font-size: 12px;
  opacity: 0.7;
}

/* ===== Attachment Preview Bar ===== */
.attachment-preview-bar {
  display: flex;
  gap: 8px;
  margin-bottom: 10px;
  flex-wrap: wrap;
  padding: 4px 0;
}

.attachment-preview-item {
  position: relative;
  width: 72px;
  height: 72px;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  overflow: hidden;
  background: var(--bg-color);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.att-preview-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.att-file-icon {
  font-size: 28px;
  color: var(--text-secondary);
  margin-bottom: 2px;
}

.att-name-label {
  font-size: 9px;
  color: var(--text-secondary);
  text-align: center;
  padding: 0 4px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 100%;
  position: absolute;
  bottom: 2px;
}

.att-loading {
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.4);
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  font-size: 20px;
}

.att-error {
  position: absolute;
  inset: 0;
  background: rgba(245, 108, 108, 0.3);
  display: flex;
  align-items: center;
  justify-content: center;
  color: #f56c6c;
  font-size: 20px;
}

.attach-status-error {
  border-color: #f56c6c;
}

.att-delete-btn {
  position: absolute;
  top: 2px;
  right: 2px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  border: none;
  background: rgba(0, 0, 0, 0.5);
  color: #fff;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 10px;
  padding: 0;
  opacity: 0;
  transition: opacity 0.2s;
  z-index: 2;
}

.attachment-preview-item:hover .att-delete-btn {
  opacity: 1;
}

.att-delete-btn:hover {
  background: rgba(245, 108, 108, 0.8);
}

/* ===== User Message Attachments ===== */
.user-attachments {
  margin-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.user-attach-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.15);
  font-size: 12px;
}

.attach-thumb {
  width: 32px;
  height: 32px;
  border-radius: 4px;
  object-fit: cover;
  flex-shrink: 0;
}

.attach-icon {
  font-size: 16px;
  opacity: 0.8;
  flex-shrink: 0;
}

.attach-name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.attach-size {
  opacity: 0.7;
  font-size: 10px;
  flex-shrink: 0;
}

/* ===== Upload Button ===== */
.upload-btn {
  flex-shrink: 0;
  color: var(--text-secondary);
  padding: 4px;
  margin-bottom: 2px;
}

.upload-btn:hover {
  color: var(--primary-color);
  background-color: var(--hover-bg);
}

/* ===== 语音输入按钮（麦克风） ===== */
.voice-btn {
  flex-shrink: 0;
  color: var(--text-secondary);
  padding: 4px;
  margin-bottom: 2px;
  transition: color 0.2s, background-color 0.2s;
}

.voice-btn:hover {
  color: var(--primary-color);
  background-color: var(--hover-bg);
}

/* 录音中状态：按钮变红 + 脉冲动画 */
.voice-btn.recording {
  color: #f56c6c;
  background-color: rgba(245, 108, 108, 0.1);
  animation: voiceRecordingPulse 1.4s ease-in-out infinite;
}

.voice-btn.recording:hover {
  color: #f56c6c;
  background-color: rgba(245, 108, 108, 0.2);
}

@keyframes voiceRecordingPulse {
  0%, 100% {
    box-shadow: 0 0 0 0 rgba(245, 108, 108, 0.4);
  }
  50% {
    box-shadow: 0 0 0 6px rgba(245, 108, 108, 0);
  }
}

/* A0.4 语音对话模式按钮样式 */
.voice-conversation-btn {
  flex-shrink: 0;
  color: var(--text-secondary);
  padding: 4px;
  margin-bottom: 2px;
  transition: color 0.2s, background-color 0.2s;
}

.voice-conversation-btn:hover {
  color: var(--primary-color);
  background-color: var(--hover-bg);
}

/* 语音对话模式激活状态：按钮高亮 + 微弱呼吸动画 */
.voice-conversation-btn.active {
  color: #67c23a;
  background-color: rgba(103, 194, 58, 0.12);
  animation: voiceConversationBreath 2.4s ease-in-out infinite;
}

.voice-conversation-btn.active:hover {
  color: #67c23a;
  background-color: rgba(103, 194, 58, 0.2);
}

@keyframes voiceConversationBreath {
  0%, 100% {
    box-shadow: 0 0 0 0 rgba(103, 194, 58, 0.3);
  }
  50% {
    box-shadow: 0 0 0 4px rgba(103, 194, 58, 0);
  }
}

/* 录音时输入框边框高亮 */
.input-wrapper.recording {
  border-color: #f56c6c;
  box-shadow: 0 0 0 2px rgba(245, 108, 108, 0.15);
}

/* ===== Preview Modal ===== */
.preview-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.7);
  z-index: 10000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  animation: fadeIn 0.2s ease;
  pointer-events: none;
}

@keyframes fadeIn {
  from { opacity: 0; }
  to { opacity: 1; }
}

.preview-modal {
  background: var(--card-bg);
  border-radius: 12px;
  max-width: 90vw;
  max-height: 90vh;
  width: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-shadow: 0 24px 48px rgba(0, 0, 0, 0.3);
  animation: scaleIn 0.2s ease;
  pointer-events: auto;
}

@keyframes scaleIn {
  from { transform: scale(0.95); opacity: 0; }
  to { transform: scale(1); opacity: 1; }
}

.preview-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid var(--border-color);
  flex-shrink: 0;
}

.preview-header-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.preview-file-type {
  font-size: 11px;
  font-weight: 600;
  color: #fff;
  background: var(--primary-color);
  padding: 2px 8px;
  border-radius: 4px;
  flex-shrink: 0;
}

.preview-file-name {
  font-size: 14px;
  color: var(--text-primary);
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.preview-file-size {
  font-size: 12px;
  color: var(--text-secondary);
  flex-shrink: 0;
}

.preview-header-right {
  flex-shrink: 0;
}

/* Image preview */
.preview-image-wrapper {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #1a1a2e;
  overflow: auto;
  min-height: 200px;
}

.preview-image {
  max-width: 100%;
  max-height: 70vh;
  object-fit: contain;
  display: block;
}

/* Text preview */
.preview-text-wrapper {
  flex: 1;
  overflow: auto;
  padding: 16px;
  min-height: 200px;
}

.preview-text-content {
  font-family: 'Consolas', 'Monaco', 'Courier New', monospace;
  font-size: 13px;
  line-height: 1.7;
  color: var(--text-primary);
  white-space: pre-wrap;
  word-break: break-word;
  margin: 0;
  background: transparent;
  border: none;
  padding: 0;
}

/* Fallback */
.preview-fallback {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: var(--text-secondary);
  min-height: 200px;
  gap: 12px;
}

.preview-fallback-icon {
  font-size: 48px;
  opacity: 0.5;
}

.preview-fallback-text {
  font-size: 14px;
}

/* Footer */
.preview-footer {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 24px;
  padding: 8px 16px;
  border-top: 1px solid var(--border-color);
  font-size: 12px;
  color: var(--text-secondary);
  flex-shrink: 0;
}

.preview-footer kbd {
  display: inline-block;
  padding: 1px 6px;
  font-size: 11px;
  font-family: 'Consolas', 'Monaco', monospace;
  background: var(--bg-color);
  border: 1px solid var(--border-color);
  border-radius: 3px;
  color: var(--text-primary);
}

/* Attachment clickable cursor */
.attachment-preview-item.clickable {
  cursor: pointer;
}

.attachment-preview-item.clickable:hover {
  border-color: var(--primary-color);
  box-shadow: 0 2px 8px rgba(64, 158, 255, 0.2);
}

.user-attach-item {
  cursor: pointer;
}

.user-attach-item:hover {
  background: rgba(255, 255, 255, 0.25);
}

/* ===== 工具执行结果卡片（绿色可折叠） ===== */
.tool-result-group {
  margin-top: 8px;
}

.tool-result-card {
  border: 1px solid var(--color-success-border, rgba(103, 194, 58, 0.35));
  border-radius: 8px;
  overflow: hidden;
  background: var(--color-success-bg, rgba(103, 194, 58, 0.06));
  margin-bottom: 6px;
}

.tool-result-card:last-child {
  margin-bottom: 0;
}

.tool-result-header {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
  cursor: pointer;
  user-select: none;
  transition: background 0.15s ease;
}

.tool-result-header:hover {
  background: var(--color-success-hover, rgba(103, 194, 58, 0.10));
}

.tool-result-icon {
  display: inline-flex;
  align-items: center;
  color: var(--color-success, #67c23a);
  flex-shrink: 0;
}

.tool-result-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-success, #67c23a);
  flex: 1;
}

.tool-result-toggle {
  font-size: 11px;
  color: var(--text-secondary);
  opacity: 0.7;
}

.tool-result-arrow {
  display: inline-flex;
  align-items: center;
  color: var(--text-secondary);
  opacity: 0.5;
  transition: transform 0.2s ease;
  flex-shrink: 0;
}

.tool-result-arrow.expanded {
  transform: rotate(180deg);
}

.tool-result-body {
  border-top: 1px solid var(--color-success-border, rgba(103, 194, 58, 0.2));
  padding: 10px 12px;
  font-size: 13px;
  line-height: 1.6;
}

.tool-result-body .markdown-body {
  font-size: 13px;
}

.tool-result-body .markdown-body p {
  margin: 4px 0;
}

/* ===== 思考过程伸缩栏 ===== */
.reasoning-panel {
  margin-bottom: 10px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: rgba(230, 162, 60, 0.04);
  overflow: hidden;
  transition: border-color 0.2s ease;
}

.reasoning-panel.streaming {
  border-color: rgba(230, 162, 60, 0.4);
  background: rgba(230, 162, 60, 0.06);
}

.reasoning-header {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 10px;
  cursor: pointer;
  user-select: none;
  transition: background 0.15s ease;
}

.reasoning-header:hover {
  background: rgba(230, 162, 60, 0.1);
}

.reasoning-icon {
  display: inline-flex;
  align-items: center;
  color: #e6a23c;
  flex-shrink: 0;
}

.reasoning-title {
  font-size: 12px;
  font-weight: 600;
  color: #e6a23c;
  flex: 1;
}

.reasoning-loading-dots {
  display: inline-flex;
  gap: 3px;
  align-items: center;
  margin-left: 4px;
}

.reasoning-loading-dots span {
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background-color: #e6a23c;
  animation: reasoning-bounce 1.4s infinite ease-in-out;
}

.reasoning-loading-dots span:nth-child(1) {
  animation-delay: 0s;
}

.reasoning-loading-dots span:nth-child(2) {
  animation-delay: 0.2s;
}

.reasoning-loading-dots span:nth-child(3) {
  animation-delay: 0.4s;
}

@keyframes reasoning-bounce {
  0%, 80%, 100% {
    transform: scale(0.6);
    opacity: 0.4;
  }
  40% {
    transform: scale(1);
    opacity: 1;
  }
}

.reasoning-toggle {
  font-size: 11px;
  color: var(--text-secondary);
  opacity: 0.7;
}

.reasoning-arrow {
  display: inline-flex;
  align-items: center;
  color: var(--text-secondary);
  opacity: 0.5;
  transition: transform 0.2s ease;
  flex-shrink: 0;
}

.reasoning-arrow.expanded {
  transform: rotate(180deg);
}

.reasoning-body {
  border-top: 1px solid rgba(230, 162, 60, 0.2);
  padding: 10px 12px;
  max-height: 320px;
  overflow-y: auto;
}

.reasoning-content {
  font-size: 13px;
  line-height: 1.7;
  color: var(--text-secondary);
  white-space: pre-wrap;
  word-break: break-word;
  font-family: 'Consolas', 'Monaco', 'Courier New', monospace;
}

/* 流式接收时自动滚动到底部 */
.reasoning-panel.streaming .reasoning-body {
  display: block !important;
}
</style>
