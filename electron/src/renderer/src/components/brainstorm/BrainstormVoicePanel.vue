<script setup lang="ts">
/**
 * 头脑风暴 AI 语音对话面板
 *
 * 独立的 AI 语音对话抽屉，允许用户在头脑风暴场景下与 AI 进行纯语音/文本对话，
 * 并将对话结果一键转为头脑风暴节点。
 *
 * 核心能力：
 * - ASR 语音输入（实时识别填充输入框）
 * - 流式 chat（直接 fetch /ai/chat/stream，不传 tools 避免任务创建副作用）
 * - 流式 TTS 播报（边生成边播，feedChunk 联动）
 * - Barge-in 打断（启动录音前打断 TTS）
 * - 语音对话模式开关（开启后 AI 回复自动播报，用户说话自动打断）
 * - 一键转为节点（将 AI 回复作为子节点添加到当前选中节点下）
 * - 重播（重新朗读 AI 回复）
 */
import { ref, computed, watch, nextTick, onBeforeUnmount } from 'vue'
import { ElMessage } from 'element-plus'
import { Microphone, Close, Promotion, Star, RefreshRight } from '@element-plus/icons-vue'
import { useRouter } from 'vue-router'
import { useAIStore } from '@/stores/ai'
import { useBrainstormStore } from '@/stores/brainstorm'
import { ensureAIConfig } from '@/utils/aiGuard'
import { useAsr } from '@/composables/useAsr'
import { useTts } from '@/composables/useTts'
import { useStreamingTts } from '@/composables/useStreamingTts'
import { getApiBaseUrl } from '@/api/base'

interface VoiceMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  timestamp: number
  /** 是否正在流式接收中（仅 assistant 消息） */
  streaming?: boolean
}

const props = defineProps<{
  /** 控制面板显隐（v-model:visible） */
  visible: boolean
}>()

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
}>()

const router = useRouter()
const aiStore = useAIStore()
const store = useBrainstormStore()
const asr = useAsr()
const tts = useTts()
const streamingTts = useStreamingTts()

// ===== 对话状态 =====
const messages = ref<VoiceMessage[]>([])
const inputText = ref('')
const preRecordingInput = ref('')
const aiThinking = ref(false)
const messageListRef = ref<HTMLElement | null>(null)
const abortController = ref<AbortController | null>(null)

/** 是否正在录音 */
const isRecording = computed(
  () => asr.connectionState.value === 'listening' || asr.connectionState.value === 'connecting'
)
/** 是否正在播放单句 TTS（重播） */
const replayingMessageId = ref<string>('')
const isReplaying = computed(() => tts.isPlaying.value)

/**
 * 语音对话模式（AI 回复自动播报，用户说话自动打断）
 * 持久化键名与 BrainstormCanvas 一致，保持模式状态同步
 */
const voiceConversationMode = ref<boolean>(
  localStorage.getItem('brainstorm_voice_conversation_mode') === 'true'
)

/**
 * TTS 引擎选择
 * - edgetts: 微软 Edge TTS（在线，发音自然，需联网）
 * - piper: Piper 本地 TTS（离线，无需联网，但发音略有口音）
 * - auto: 自动（由服务端按环境变量 TTS_DEFAULT_PROVIDER 决定，默认 edgetts）
 */
const ttsProvider = ref<'edgetts' | 'piper' | 'auto'>( (() => {
  const stored = localStorage.getItem('tts_provider') as 'edgetts' | 'piper' | 'auto' | null
  return stored || 'auto'
})())

/**
 * 切换 TTS 引擎
 */
function onTtsProviderChange(val: 'edgetts' | 'piper' | 'auto') {
  ttsProvider.value = val
  if (val === 'auto') {
    streamingTts.setProvider('')
    localStorage.removeItem('tts_provider')
  } else {
    streamingTts.setProvider(val)
    localStorage.setItem('tts_provider', val)
  }
  ElMessage.success(
    val === 'auto' ? '已切换为自动模式（默认使用 Edge TTS）'
    : val === 'edgetts' ? '已切换为 Edge TTS（在线，发音自然）'
    : '已切换为 Piper（本地离线）'
  )
  // 引擎切换后重新加载音色列表
  loadTtsVoices()
}

/**
 * TTS 音色选择
 * - 持久化到 localStorage（tts_voice）
 * - 空字符串表示使用引擎默认音色
 */
interface TtsVoiceInfo {
  voiceId: string
  name: string
  language: string
  gender: string
}
const ttsVoice = ref<string>(localStorage.getItem('tts_voice') || '')
const ttsVoices = ref<TtsVoiceInfo[]>([])

/**
 * 从后端加载可用音色列表
 * @param provider 引擎 ID，不传则使用当前选中的引擎
 */
async function loadTtsVoices(provider?: string) {
  const pid = provider || (ttsProvider.value === 'auto' ? 'edgetts' : ttsProvider.value)
  try {
    const baseUrl = await getApiBaseUrl()
    const url = `${baseUrl}/tts/voices?provider=${pid}&language=zh`
    console.log('[VoicePanel] 加载音色列表:', url)
    const resp = await fetch(url)
    if (!resp.ok) {
      console.warn('[VoicePanel] 音色列表 API 返回非 200:', resp.status, resp.statusText)
      return
    }
    const data = await resp.json()
    const voices = data.voices || []
    console.log('[VoicePanel] 音色列表加载成功:', voices.length, '个音色')
    ttsVoices.value = voices.map((v: any) => ({
      voiceId: v.voiceId,
      name: v.name,
      language: v.language,
      gender: v.gender
    }))
  } catch (err) {
    console.warn('[VoicePanel] 加载音色列表失败:', err)
    ttsVoices.value = []
  }
}

/**
 * 切换 TTS 音色
 */
function onTtsVoiceChange(val: string) {
  ttsVoice.value = val
  streamingTts.setVoice(val)
  console.log('[VoicePanel] 切换 TTS 音色:', val || '(默认)')
  if (val) {
    localStorage.setItem('tts_voice', val)
  } else {
    localStorage.removeItem('tts_voice')
  }
}

/**
 * 持续对话循环状态（全双工对话模式）
 * - 开启后自动启动监听
 * - 检测到 sentence_end 后自动停止并发送
 * - AI 回复结束后自动重新开始监听
 * - 形成持续对话循环：听 → 发 → 答 → 听
 */
const continuousConversation = ref(false)
/** sentence_end 检测定时器（文本变化防抖，1.5 秒无新文本则自动发送） */
let sentenceEndTimer: ReturnType<typeof setTimeout> | null = null
/** 防止 sendText finally 中的自动重听与手动操作冲突 */
let isAutoRelistening = false
/**
 * 回声保护期截止时间戳（ms）
 * - ASR 启动后设置，保护期内收到的识别结果只更新输入框，不触发 autoStopAndSend
 * - 避免扬声器中 TTS 的残留声音被 ASR 误识别为用户说话，导致对话循环被打断
 * - 保护期长度：1000ms（扬声器残响通常在 500-800ms 内消散，留足余量）
 */
let echoProtectionUntil = 0

/**
 * 会话锁：防止持续对话循环中并发启动/停止 ASR 导致 WebSocket 连接错误
 * - true 表示当前正在执行 startListening/stopListening 等异步操作
 * - 新的操作必须等待锁释放
 */
let sessionLock = false
/**
 * 获取会话锁
 * @returns 是否成功获取锁；获取失败说明当前有其他会话操作在进行
 */
function acquireSessionLock(): boolean {
  if (sessionLock) return false
  sessionLock = true
  return true
}
/** 释放会话锁 */
function releaseSessionLock(): void {
  sessionLock = false
}

// ===== 音量检测 Barge-in（核心打断机制）=====
/**
 * 基于麦克风音量的 Barge-in 检测
 *
 * 原理：TTS 播放期间持续监测麦克风音量（RMS），
 * 当音量持续超过阈值时判定为用户说话，立即打断 TTS。
 *
 * 优势：不依赖 ASR 识别结果——即使浏览器 AEC 过滤掉了用户声音
 * 导致 ASR 无文本输出，音量检测仍能工作（AEC 通常保留用户近端语音，
 * 仅消除扬声器回声）。
 *
 * 阈值设计（RMS 0-1 范围）：
 * - 静音/AEC 残留：0.01-0.04
 * - 正常说话：0.05-0.25
 * - 大声说话：0.25+
 * 阈值 0.06，要求连续 3 次（~150ms）超过阈值才触发，避免偶发噪声误触发。
 */

/** Barge-in 音量阈值（RMS） */
const BARGE_IN_VOLUME_THRESHOLD = 0.06
/** 连续超过阈值的采样次数要求（50ms × 3 = 150ms 持续音量） */
const BARGE_IN_SUSTAINED_COUNT = 3

/** 当前连续超阈值计数 */
let volumeAboveThresholdCount = 0
/** 音量检测订阅取消函数 */
let unsubscribeVolume: (() => void) | null = null

/**
 * 启动音量检测 Barge-in 监控
 *
 * 在持续对话模式下，订阅 ASR 的音量检测，监测用户说话以打断 TTS。
 * 与 onResult/watch 文本检测形成三重保障：
 * 1. onResult 文本检测：ASR 识别到文本时打断（依赖 AEC 效果好）
 * 2. watch 兜底文本检测：inputText 变化时打断（补充 onResult 时序遗漏）
 * 3. 音量检测（本机制）：不依赖 ASR 文本，直接检测麦克风音量（最稳健）
 */
function startVolumeBargeInMonitor() {
  if (unsubscribeVolume) return // 已在运行

  volumeAboveThresholdCount = 0
  /** 诊断日志节流：上次记录时间戳，避免刷屏 */
  let lastDiagLogTs = 0
  /** 周期性诊断日志节流：TTS 播放期间每 2s 记录一次音量检测状态 */
  let lastPeriodicDiagTs = 0
  unsubscribeVolume = asr.subscribeVolume((level) => {
    // 仅在持续对话模式 + 保护期外 + TTS 播放中时检测
    if (!continuousConversation.value) return
    if (Date.now() < echoProtectionUntil) {
      volumeAboveThresholdCount = 0
      return
    }

    const ttsActive =
      streamingTts.isSpeaking.value ||
      streamingTts.state.value === 'streaming' ||
      streamingTts.state.value === 'speaking'

    if (!ttsActive) {
      volumeAboveThresholdCount = 0
      return
    }

    // 周期性诊断日志：TTS 播放期间每 2s 记录一次，帮助确认音量检测是否工作
    // 如果用户反映"不能打断"，可通过此日志确认：
    // 1. 音量检测是否在运行（level 是否非 0）
    // 2. 音量级别是否接近阈值
    // 3. ASR 是否在监听（AnalyserNode 是否存在）
    if (Date.now() - lastPeriodicDiagTs > 2000) {
      lastPeriodicDiagTs = Date.now()
      console.log(
        '[VoicePanel] 音量检测(周期): level=', level.toFixed(4),
        'threshold=', BARGE_IN_VOLUME_THRESHOLD,
        'ttsState=', streamingTts.state.value,
        'ttsSpeaking=', streamingTts.isSpeaking.value,
        'asrRecording=', isRecording.value,
        'protectionRemaining=', Math.max(0, echoProtectionUntil - Date.now()), 'ms'
      )
    }

    if (level >= BARGE_IN_VOLUME_THRESHOLD) {
      volumeAboveThresholdCount++
      // 诊断日志：首次超阈值时记录（节流 1s），帮助确认音量检测是否工作
      if (volumeAboveThresholdCount === 1 && Date.now() - lastDiagLogTs > 1000) {
        lastDiagLogTs = Date.now()
        console.log(
          '[VoicePanel] 音量检测: 检测到音量超阈值, level=',
          level.toFixed(4),
          'threshold=', BARGE_IN_VOLUME_THRESHOLD,
          'count=1/', BARGE_IN_SUSTAINED_COUNT,
          'ttsState=', streamingTts.state.value
        )
      }
      if (volumeAboveThresholdCount >= BARGE_IN_SUSTAINED_COUNT) {
        console.log(
          '[VoicePanel] Barge-in(音量检测): 麦克风音量持续超阈值, level=',
          level.toFixed(4),
          'count=', volumeAboveThresholdCount
        )
        streamingTts.interrupt()
        volumeAboveThresholdCount = 0
      }
    } else {
      volumeAboveThresholdCount = 0
    }
  })
  console.log('[VoicePanel] 音量检测 Barge-in 监控已启动, threshold=', BARGE_IN_VOLUME_THRESHOLD)
}

/**
 * 停止音量检测 Barge-in 监控
 */
function stopVolumeBargeInMonitor() {
  if (unsubscribeVolume) {
    unsubscribeVolume()
    unsubscribeVolume = null
    console.log('[VoicePanel] 音量检测 Barge-in 监控已停止')
  }
  volumeAboveThresholdCount = 0
}

/** 当前选中节点（作为对话上下文） */
const selectedNode = computed(() => store.selectedNode)

/** 抽屉显隐双向绑定 */
const drawerVisible = computed({
  get: () => props.visible,
  set: (val: boolean) => emit('update:visible', val)
})

// ===== 系统提示词（头脑风暴场景）=====
function buildSystemPrompt(): string {
  const nodeCtx = selectedNode.value
    ? `当前选中节点：${selectedNode.value.content}${
        selectedNode.value.parentId ? '（位于路径：' + getNodePath(selectedNode.value.id) + '）' : '（根节点）'
      }`
    : '当前未选中任何节点'
  const title = store.title || '未命名风暴'
  return `你是一位头脑风暴创意助手，正在协助用户进行头脑风暴：「${title}」。

${nodeCtx}

你的职责：
1. 倾听用户的想法、疑问或拓展方向，给出有启发性的回应
2. 帮助用户发散思维、澄清思路、对比方案、识别风险
3. 回复要简洁、聚焦、有针对性，避免长篇大论
4. 如果用户的想法值得作为节点，可以提示用户点击「转为节点」按钮
5. 用中文回复，口语化表达，便于语音播报`
}

/** 获取节点路径（从根到当前节点） */
function getNodePath(nodeId: string): string {
  const parts: string[] = []
  let current = store.nodeMap.get(nodeId)
  while (current) {
    parts.unshift(current.content)
    if (!current.parentId) break
    current = store.nodeMap.get(current.parentId)
  }
  return parts.join(' → ')
}

// ===== 流式 chat 发送 =====
async function sendText() {
  const content = inputText.value.trim()
  if (!content || aiThinking.value) return
  if (!ensureAIConfig(router)) return

  // 添加用户消息
  const userMsg: VoiceMessage = {
    id: `u_${Date.now()}`,
    role: 'user',
    content,
    timestamp: Date.now()
  }
  messages.value.push(userMsg)
  inputText.value = ''
  aiThinking.value = true

  // 创建 assistant 占位消息（流式追加）
  const assistantMsg: VoiceMessage = {
    id: `a_${Date.now()}`,
    role: 'assistant',
    content: '',
    timestamp: Date.now(),
    streaming: true
  }
  messages.value.push(assistantMsg)

  // 启动流式 TTS 会话（如果开启语音对话模式）
  if (voiceConversationMode.value) {
    await streamingTts.startStreamingSession().catch((err) => {
      console.warn('[StreamingTTS] 启动流式播报失败:', err)
    })
  }

  // 构造请求体（不传 tools，避免任务创建副作用）
  // 注意：userMsg 已在上一步 push 到 messages.value，这里无需重复添加
  const requestMessages = [
    { role: 'system', content: buildSystemPrompt() },
    ...messages.value
      .filter((m) => m.id !== assistantMsg.id && !m.streaming)
      .map((m) => ({ role: m.role, content: m.content }))
  ]

  const requestBody = {
    apiKey: aiStore.apiKey,
    apiEndpoint: aiStore.apiEndpoint,
    model: aiStore.currentModel,
    provider: aiStore.currentProvider,
    messages: requestMessages,
    enableThinking: false, // 语音对话场景关闭思考链，加快首字响应
    temperature: aiStore.modelParams.temperature,
    maxTokens: aiStore.modelParams.maxTokens
  }

  abortController.value = new AbortController()

  try {
    const response = await fetch(`${await getApiBaseUrl()}/ai/chat/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody),
      signal: abortController.value.signal
    })

    if (!response.ok) {
      const text = await response.text()
      throw new Error(`HTTP ${response.status}: ${text}`)
    }

    const reader = response.body?.getReader()
    if (!reader) throw new Error('无法获取响应流')

    const decoder = new TextDecoder()
    let buffer = ''
    let fullContent = ''

    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() || ''
      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed || !trimmed.startsWith('data:')) continue
        const data = trimmed.slice(5).trim()
        if (data === '[DONE]') continue
        try {
          const parsed = JSON.parse(data)
          if (parsed.content) {
            fullContent += parsed.content
            assistantMsg.content = fullContent
            // 联动流式 TTS：如果开启语音对话模式，将 chunk 喂给 streamingTts
            if (voiceConversationMode.value) {
              streamingTts.feedChunk(parsed.content)
            }
            // 自动滚动到底部
            scrollToBottom()
          }
        } catch {
          // 忽略 JSON 解析错误
        }
      }
    }

    assistantMsg.streaming = false
    // 结束流式 TTS 会话（flush 剩余文本）
    if (voiceConversationMode.value) {
      streamingTts.endStreamingSession()
    }
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      ElMessage.info('已停止生成')
    } else {
      ElMessage.error(`AI 回复失败：${err?.message || '未知错误'}`)
    }
    assistantMsg.streaming = false
    if (!assistantMsg.content) {
      // 移除空的 assistant 消息
      messages.value = messages.value.filter((m) => m.id !== assistantMsg.id)
    }
    if (voiceConversationMode.value) {
      streamingTts.interrupt()
    }
  } finally {
    aiThinking.value = false
    abortController.value = null
    scrollToBottom()
    // 持续对话模式：AI 回复结束后设置回声保护期
    // ASR 在持续对话模式中不停止（autoStopAndSend 不调用 stopListening），
    // 所以不需要重新启动 ASR。只需设置保护期避免 TTS 回声被误识别。
    // ASR 的 AnalyserNode 一直存在，音量检测在 TTS 播放期间仍能工作（Barge-in）。
    if (continuousConversation.value && !isAutoRelistening) {
      isAutoRelistening = true
      // TTS 可能仍在播放，设置 1.2 秒回声保护期
      echoProtectionUntil = Date.now() + 1200
      console.log('[VoicePanel] sendText finally: 设置回声保护期', {
        ttsState: streamingTts.state.value,
        ttsSpeaking: streamingTts.isSpeaking.value,
        echoProtectionMs: 1200,
        asrRecording: isRecording.value
      })
      // 仅在 ASR 未在监听时才重新启动（如非持续对话模式或 ASR 意外停止）
      if (!isRecording.value) {
        startContinuousListening().finally(() => {
          isAutoRelistening = false
        })
      } else {
        isAutoRelistening = false
      }
    }
  }
}

/** 停止生成 */
function stopGeneration() {
  if (abortController.value) {
    abortController.value.abort()
  }
}

/** 自动滚动到底部 */
function scrollToBottom() {
  nextTick(() => {
    if (messageListRef.value) {
      messageListRef.value.scrollTop = messageListRef.value.scrollHeight
    }
  })
}

// ===== 持续对话循环（全双工对话模式）=====
/**
 * 启动持续对话循环
 * - 自动开始监听
 * - 检测 sentence_end 后自动停止并发送
 * - AI 回复结束后自动重新开始监听
 */
async function startContinuousConversation() {
  if (continuousConversation.value) return
  // 启动音量检测 Barge-in 监控（持续对话期间始终运行）
  startVolumeBargeInMonitor()
  if (aiThinking.value) {
    // AI 正在回复，等回复结束后由 sendText finally 自动启动
    continuousConversation.value = true
    return
  }
  continuousConversation.value = true
  await startContinuousListening()
}

/**
 * 停止持续对话循环
 * - 清理定时器
 * - 停止录音
 * - 打断 TTS
 * - 使用会话锁避免与 startContinuousListening 并发
 */
async function stopContinuousConversation() {
  continuousConversation.value = false
  // 停止音量检测 Barge-in 监控
  stopVolumeBargeInMonitor()
  if (sentenceEndTimer) {
    clearTimeout(sentenceEndTimer)
    sentenceEndTimer = null
  }
  streamingTts.interrupt()
  if (isRecording.value) {
    try {
      await asr.stopListening()
    } catch {
      // 忽略停止错误
    }
  }
  // 清空输入框（持续对话模式下输入框显示的是实时识别结果）
  inputText.value = ''
}

/**
 * 开始持续监听（用于持续对话循环）
 * - 全双工 Barge-in：允许 TTS 播放期间启动 ASR，用户说话时打断 TTS
 * - 健康检查
 * - 启动 ASR，订阅实时结果
 * - 使用会话锁避免并发启动导致 WebSocket 连接错误
 */
async function startContinuousListening() {
  // 诊断日志：记录启动检查的上下文
  const ctx = {
    continuous: continuousConversation.value,
    thinking: aiThinking.value,
    recording: isRecording.value,
    asrState: asr.connectionState.value,
    ttsState: streamingTts.state.value,
    ttsSpeaking: streamingTts.isSpeaking.value
  }
  if (!continuousConversation.value) {
    console.warn('[VoicePanel] startContinuousListening 跳过: 持续对话已关闭', ctx)
    return
  }
  if (aiThinking.value) {
    console.warn('[VoicePanel] startContinuousListening 跳过: AI 正在回复', ctx)
    return
  }
  if (isRecording.value) {
    console.warn('[VoicePanel] startContinuousListening 跳过: 已在录音中', ctx)
    return
  }

  // 尝试获取会话锁，避免与 stopContinuousConversation/autoStopAndSend 并发
  if (!acquireSessionLock()) {
    console.warn('[VoicePanel] startContinuousListening 跳过: 会话锁被占用', ctx)
    return
  }
  try {
    // 获取锁后再次检查状态（可能在等待期间状态已变）
    if (!continuousConversation.value) return
    if (aiThinking.value) return
    if (isRecording.value) return

    // 全双工 Barge-in：不再在启动前打断 TTS
    // ASR 在 TTS 播放期间也保持监听，用户说话时通过 onResult 中的 Barge-in 逻辑打断 TTS
    // 仅停止单句重播（非流式 TTS）
    if (tts.isPlaying.value) {
      await tts.stopSpeaking()
      replayingMessageId.value = ''
    }

    // 检查 ASR 服务可用性
    const healthStartTime = Date.now()
    const health = await asr.healthCheck()
    const healthDuration = Date.now() - healthStartTime
    // 竞态保护：healthCheck 期间若用户关闭模式，直接返回
    if (!continuousConversation.value) return
    if (!health.available) {
      console.warn('[VoicePanel] ASR 健康检查失败:', health.message)
      ElMessage.warning(
        `语音识别服务不可用：${health.message}。请确认 FunASR 已启动（ws://localhost:10095）`
      )
      stopContinuousConversation()
      return
    }

    // 重置输入框
    preRecordingInput.value = ''
    inputText.value = ''

    try {
      console.log('[VoicePanel] 开始启动 ASR 监听', {
        ttsState: streamingTts.state.value,
        ttsSpeaking: streamingTts.isSpeaking.value,
        healthCheckMs: healthDuration
      })
      const listenStartTime = Date.now()
      await asr.startListening(
        {
          enableVad: true,
          enablePunctuation: true,
          enableItn: true,
          language: 'zh',
          mode: '2pass',
          vadSilenceMs: 800,
          vadSpeechMaxMs: 20000,
          scenario: 'brainstorm'
        },
        (realtimeText) => {
          // AI 回复期间：只检测 Barge-in，不更新输入框，不触发句子结束检测
          // 这样 ASR 的 AnalyserNode 一直存在，音量检测在 TTS 播放期间仍能工作
          if (aiThinking.value) {
            // 回声保护期内不触发 Barge-in
            if (Date.now() < echoProtectionUntil) return
            // Barge-in：TTS 正在播放时，用户说话打断 TTS
            const ttsActive =
              streamingTts.isSpeaking.value ||
              streamingTts.state.value === 'streaming' ||
              streamingTts.state.value === 'speaking'
            if (realtimeText.trim() && ttsActive) {
              console.log('[VoicePanel] Barge-in(AI回复中): 用户说话打断 TTS, text=', realtimeText)
              streamingTts.interrupt()
            }
            return
          }

          // 非 AI 回复期间：实时识别结果更新输入框（仅显示，不发送）
          inputText.value = realtimeText
          if (!continuousConversation.value) return

          // 回声保护期内不触发任何操作
          // 避免 TTS 声音被 AEC 残留的部分误识别为用户说话
          const inProtection = Date.now() < echoProtectionUntil
          if (inProtection) {
            // 诊断日志：保护期内的识别结果（只记录，不触发操作）
            if (realtimeText.trim()) {
              console.log('[VoicePanel] onResult(保护期内，忽略):', {
                text: realtimeText,
                ttsState: streamingTts.state.value,
                ttsSpeaking: streamingTts.isSpeaking.value,
                protectionRemaining: echoProtectionUntil - Date.now()
              })
            }
            return
          }

          // 诊断日志：保护期外的所有识别结果
          console.log('[VoicePanel] onResult:', {
            text: realtimeText,
            ttsState: streamingTts.state.value,
            ttsSpeaking: streamingTts.isSpeaking.value
          })

          // Barge-in：TTS 正在播放时，用户说话打断 TTS
          const ttsActive =
            streamingTts.isSpeaking.value ||
            streamingTts.state.value === 'streaming' ||
            streamingTts.state.value === 'speaking'
          if (realtimeText.trim() && ttsActive) {
            console.log('[VoicePanel] Barge-in: 用户说话打断 TTS, text=', realtimeText)
            streamingTts.interrupt()
          }

          // 句子结束检测：基于文本变化防抖
          // 每次收到实时文本都重置定时器，1.5 秒内无新文本则认为句子结束
          if (sentenceEndTimer) clearTimeout(sentenceEndTimer)
          sentenceEndTimer = setTimeout(() => {
            sentenceEndTimer = null
            autoStopAndSend()
          }, 1500)
        }
      )
      console.log('[VoicePanel] ASR 监听已启动', {
        ttsState: streamingTts.state.value,
        ttsSpeaking: streamingTts.isSpeaking.value,
        echoProtectionRemaining: Math.max(0, echoProtectionUntil - Date.now()),
        startListeningMs: Date.now() - listenStartTime
      })
      // 如果 TTS 未在播放（手动开启持续对话），设置短保护期避免启动瞬间噪声
      // TTS 在播放时保护期已由 sendText finally 设置（1.2 秒）
      if (streamingTts.state.value === 'idle') {
        echoProtectionUntil = Date.now() + 800
      }
      // 保护期结束后兜底检查：如果输入框已有内容（可能是用户在保护期内说话），
      // 主动启动句子结束检测，避免用户的话被遗漏
      const protectionRemaining = Math.max(0, echoProtectionUntil - Date.now())
      setTimeout(() => {
        if (
          continuousConversation.value &&
          isRecording.value &&
          inputText.value.trim() &&
          !sentenceEndTimer
        ) {
          sentenceEndTimer = setTimeout(() => {
            sentenceEndTimer = null
            autoStopAndSend()
          }, 1500)
        }
      }, protectionRemaining + 100)
      // 竞态保护：startListening 期间若用户关闭模式，确保停止录音
      if (!continuousConversation.value && isRecording.value) {
        asr.stopListening().catch(() => {})
      }
    } catch (err: any) {
      // 竞态保护：若因用户停止导致的错误，不报错
      if (!continuousConversation.value) return
      console.error('[VoicePanel] ASR 启动失败:', err?.message || err, ctx)
      ElMessage.error(`启动语音识别失败：${err?.message || '未知错误'}`)
      stopContinuousConversation()
    }
  } finally {
    releaseSessionLock()
  }
}

/**
 * 自动停止录音并发送
 * - 由 sentence_end 定时器触发
 * - 持续对话模式：不停止 ASR，直接使用当前 inputText 发送
 *   这样 ASR 的 AnalyserNode 一直存在，音量检测在 TTS 播放期间仍能工作（Barge-in）
 * - 回声保护通过 echoProtectionUntil 和 onResult 中的 aiThinking 检查实现
 */
async function autoStopAndSend() {
  if (!continuousConversation.value) return
  if (!isRecording.value) return
  // 回声保护期内不发送（双重保险，防止 TTS 残留声音误触发）
  if (Date.now() < echoProtectionUntil) return

  // 持续对话模式：不停止 ASR，直接使用当前 inputText 作为最终文本
  // ASR 保持监听，AnalyserNode 一直存在，TTS 播放期间音量检测仍能工作
  // 注意：不要在此处清空 inputText，sendText() 会从 inputText.value 读取内容并清空
  const finalText = inputText.value.trim()
  if (finalText) {
    preRecordingInput.value = ''
    // 发送消息（sendText 会读取 inputText.value 并清空，finally 会设置 echoProtectionUntil）
    await sendText()
  }
  // 没有识别到有效文本时，ASR 继续监听，不做任何操作
}

// 注：原 watch asr.sentences.value.length 的方案依赖 FunASR 服务端发送 sentence_end 事件，
// 在某些场景下（VAD 未及时判定静音、网络延迟等）sentence_end 可能不触发或延迟较大，
// 导致"说完话没有自动发送"。现已改为在 onResult 回调中做文本变化防抖（1.5 秒），
// 只要实时识别文本停止更新即认为句子结束，更可靠且不依赖 sentence_end 事件。

// ===== 语音录制 =====
async function toggleRecording() {
  // 持续对话模式：点击按钮停止持续对话
  if (continuousConversation.value) {
    stopContinuousConversation()
    return
  }
  if (isRecording.value) {
    // 停止录音
    const finalText = await asr.stopListening()
    if (finalText) {
      const base = preRecordingInput.value.trim()
      inputText.value = base ? `${base} ${finalText}` : finalText
      // 语音对话模式：录音停止后自动发送
      if (voiceConversationMode.value && inputText.value.trim()) {
        sendText()
      }
    } else {
      inputText.value = preRecordingInput.value
    }
    preRecordingInput.value = ''
    return
  }

  // Barge-in：启动录音前打断 TTS
  if (
    streamingTts.isSpeaking.value ||
    streamingTts.state.value === 'streaming' ||
    streamingTts.state.value === 'speaking'
  ) {
    await streamingTts.interrupt()
  }
  if (aiThinking.value) {
    stopGeneration()
  }
  if (tts.isPlaying.value) {
    await tts.stopSpeaking()
    replayingMessageId.value = ''
  }

  // 检查 ASR 服务可用性
  const health = await asr.healthCheck()
  if (!health.available) {
    ElMessage.warning(
      `语音识别服务不可用：${health.message}。请确认 FunASR 已启动（ws://localhost:10095）`
    )
    return
  }

  preRecordingInput.value = inputText.value
  inputText.value = ''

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
        scenario: 'brainstorm'
      },
      (realtimeText) => {
        const base = preRecordingInput.value.trim()
        inputText.value = base ? `${base} ${realtimeText}` : realtimeText
      }
    )
  } catch (err: any) {
    ElMessage.error(`启动语音识别失败：${err?.message || '未知错误'}`)
    inputText.value = preRecordingInput.value
    preRecordingInput.value = ''
  }
}

// ===== 单句 TTS 重播 =====
async function replay(msg: VoiceMessage) {
  if (isReplaying.value && replayingMessageId.value === msg.id) {
    await tts.stopSpeaking()
    replayingMessageId.value = ''
    return
  }
  if (isReplaying.value) {
    await tts.stopSpeaking()
  }
  // 打断流式 TTS（避免冲突）
  if (streamingTts.isSpeaking.value) {
    streamingTts.interrupt()
  }
  replayingMessageId.value = msg.id
  try {
    await tts.speak(msg.content, {
      voice: undefined,
      rate: 1.0,
      volume: 1.0,
      language: 'zh'
    })
  } catch (err: any) {
    ElMessage.error(`重播失败：${err?.message || '未知错误'}`)
  } finally {
    replayingMessageId.value = ''
  }
}

// ===== 转为节点 =====
function convertToNode(msg: VoiceMessage) {
  const parentId = store.selectedNodeId
  let targetId: string | null = null
  let targetDesc = ''
  if (!parentId) {
    // 没有选中节点时，添加到根节点下
    const root = store.rootNode
    if (!root) {
      ElMessage.warning('请先创建风暴并选中一个节点')
      return
    }
    targetId = root.id
    targetDesc = '根节点'
  } else {
    targetId = parentId
    targetDesc = '当前选中节点'
  }
  try {
    store.addManualNode(targetId, msg.content)
    ElMessage.success(`已转为${targetDesc}的子节点`)
  } catch (err: any) {
    ElMessage.error(`转为节点失败：${err?.message || '未知错误'}`)
  }
}

// ===== 语音对话模式切换 =====
function onModeChange(val: boolean) {
  voiceConversationMode.value = val
  localStorage.setItem('brainstorm_voice_conversation_mode', String(val))
  if (!val) {
    // 关闭模式：停止持续对话循环
    stopContinuousConversation()
  } else {
    // 开启模式：启动持续对话循环（自动监听 → 自动发送 → 自动播报 → 自动重听）
    startContinuousConversation()
  }
}

// 监听 ASR 错误状态
watch(asr.errorMessage, (msg) => {
  if (msg && asr.connectionState.value === 'error') {
    ElMessage.error(`语音识别错误：${msg}`)
  }
})

// Barge-in 兜底机制：监听 inputText 变化
// 当 onResult 回调中的 Barge-in 检查因时序问题遗漏时，watch 提供第二次检查机会
watch(inputText, (newText) => {
  if (!continuousConversation.value) return
  if (!newText.trim()) return
  // 保护期检查（与 onResult 相同的保护期）
  if (Date.now() < echoProtectionUntil) return
  // TTS 正在播放时触发 Barge-in
  const ttsActive =
    streamingTts.isSpeaking.value ||
    streamingTts.state.value === 'streaming' ||
    streamingTts.state.value === 'speaking'
  if (ttsActive) {
    console.log('[VoicePanel] Barge-in(watch 兜底): inputText 变化打断 TTS, text=', newText)
    streamingTts.interrupt()
  }
})

// 监听抽屉显隐：打开时加载音色列表，关闭时停止所有进行中的操作
watch(
  () => props.visible,
  (val) => {
    if (val) {
      // 打开时加载音色列表
      loadTtsVoices()
    } else {
      // 关闭时清理：先停止持续对话循环
      stopContinuousConversation()
      if (isRecording.value) {
        asr.stopListening().catch(() => {})
      }
      if (aiThinking.value) {
        stopGeneration()
      }
      streamingTts.interrupt()
      if (tts.isPlaying.value) {
        tts.stopSpeaking().catch(() => {})
      }
    }
  }
)

// 组件卸载前清理
onBeforeUnmount(() => {
  // 先停止持续对话循环（清理定时器、状态、音量检测）
  stopContinuousConversation()
  // 兜底：确保音量检测已停止
  stopVolumeBargeInMonitor()
  if (isRecording.value) {
    asr.stopListening().catch(() => {})
  }
  if (aiThinking.value) {
    stopGeneration()
  }
  streamingTts.interrupt()
  if (tts.isPlaying.value) {
    tts.stopSpeaking().catch(() => {})
  }
})

// Ctrl+Enter 快捷发送
function onKeydown(e: KeyboardEvent) {
  if (e.ctrlKey && e.key === 'Enter') {
    e.preventDefault()
    sendText()
  }
}
</script>

<template>
  <el-drawer
    v-model="drawerVisible"
    title="AI 语音对话"
    direction="rtl"
    size="420px"
    :modal="false"
    :close-on-press-escape="true"
    class="brainstorm-voice-panel"
  >
    <!-- 语音对话模式开关 -->
    <div class="voice-mode-toggle">
      <el-icon class="toggle-icon"><Microphone /></el-icon>
      <span class="toggle-label">语音对话模式</span>
      <el-switch :model-value="voiceConversationMode" @change="onModeChange" />
      <span class="toggle-hint">
        {{ voiceConversationMode
          ? (continuousConversation ? '持续对话中：说完一句自动发送，AI 回复后自动重听' : 'AI 回复自动播报，说话自动打断')
          : '点击开关启用全双工对话（自动监听-发送-播报-重听）' }}
      </span>
    </div>

    <!-- TTS 引擎选择 -->
    <div class="tts-provider-toggle">
      <span class="toggle-label">语音引擎</span>
      <el-radio-group :model-value="ttsProvider" size="small" @change="onTtsProviderChange">
        <el-radio-button value="auto">自动</el-radio-button>
        <el-radio-button value="edgetts">Edge TTS（在线）</el-radio-button>
        <el-radio-button value="piper">Piper（离线）</el-radio-button>
      </el-radio-group>
      <span class="toggle-hint">
        {{ ttsProvider === 'edgetts' ? '使用微软 Edge TTS，发音自然，需联网'
          : ttsProvider === 'piper' ? '使用本地 Piper TTS，离线可用，发音略有口音'
          : '自动选择（默认 Edge TTS，离线时回退 Piper）' }}
      </span>
    </div>

    <!-- TTS 音色选择 -->
    <div v-if="ttsVoices.length > 0" class="tts-voice-toggle">
      <span class="toggle-label">语音音色</span>
      <el-select
        :model-value="ttsVoice"
        size="small"
        placeholder="默认音色"
        @change="onTtsVoiceChange"
        style="width: 200px"
      >
        <el-option label="默认音色" value="" />
        <el-option
          v-for="voice in ttsVoices"
          :key="voice.voiceId"
          :label="voice.name"
          :value="voice.voiceId"
        />
      </el-select>
    </div>

    <!-- 上下文提示 -->
    <div v-if="selectedNode" class="context-hint">
      <span class="context-label">当前节点：</span>
      <span class="context-content">{{ selectedNode.content }}</span>
    </div>
    <div v-else class="context-hint no-context">
      <span>未选中节点，转为节点将添加到根节点下</span>
    </div>

    <!-- 对话历史区 -->
    <div ref="messageListRef" class="voice-message-list">
      <div
        v-for="msg in messages"
        :key="msg.id"
        :class="['voice-message', msg.role]"
      >
        <div class="msg-role">
          <el-icon v-if="msg.role === 'user'"><Promotion /></el-icon>
          <el-icon v-else><Star /></el-icon>
          {{ msg.role === 'user' ? '我' : 'AI' }}
        </div>
        <div class="msg-content">
          {{ msg.content || (msg.streaming ? '思考中...' : '') }}
          <span v-if="msg.streaming" class="streaming-cursor">|</span>
        </div>
        <div v-if="msg.role === 'assistant' && !msg.streaming && msg.content" class="msg-actions">
          <el-button
            size="small"
            :icon="RefreshRight"
            :loading="isReplaying && replayingMessageId === msg.id"
            @click="replay(msg)"
          >
            {{ isReplaying && replayingMessageId === msg.id ? '停止' : '重播' }}
          </el-button>
          <el-button size="small" type="success" @click="convertToNode(msg)">
            转为节点
          </el-button>
        </div>
      </div>
      <div v-if="messages.length === 0" class="empty-voice">
        <el-icon class="empty-icon"><Microphone /></el-icon>
        <div class="empty-title">开始语音对话</div>
        <div class="empty-desc">点击下方麦克风说话，或输入文本发送</div>
      </div>
    </div>

    <!-- 输入区 -->
    <div class="voice-input-area">
      <el-input
        v-model="inputText"
        type="textarea"
        :rows="2"
        :placeholder="continuousConversation
          ? (isRecording ? '正在聆听，说完一句会自动发送...' : '等待 AI 回复后自动重听...')
          : (isRecording ? '正在聆听...' : '输入或点击麦克风说话，Ctrl+Enter 发送')"
        :disabled="isRecording"
        @keydown="onKeydown"
      />
      <div class="voice-actions">
        <el-button
          v-if="continuousConversation"
          type="danger"
          :icon="Close"
          @click="stopContinuousConversation"
        >
          停止对话
        </el-button>
        <el-button
          v-else
          :type="isRecording ? 'danger' : 'primary'"
          :icon="isRecording ? Close : Microphone"
          @click="toggleRecording"
        >
          {{ isRecording ? '停止录音' : '开始录音' }}
        </el-button>
        <el-button
          v-if="aiThinking"
          type="warning"
          @click="stopGeneration"
        >
          停止生成
        </el-button>
        <el-button
          v-else-if="!continuousConversation"
          type="primary"
          :icon="Promotion"
          :disabled="!inputText.trim()"
          @click="sendText"
        >
          发送
        </el-button>
      </div>
    </div>
  </el-drawer>
</template>

<style scoped>
/* 语音对话模式开关 */
.voice-mode-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  background-color: var(--card-bg);
  border: 1px solid var(--border-color);
  border-radius: 6px;
  margin-bottom: 10px;
  flex-wrap: wrap;
}

.toggle-icon {
  color: var(--primary-color);
  font-size: 16px;
}

.toggle-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

.toggle-hint {
  font-size: 11px;
  color: var(--text-secondary);
  flex-basis: 100%;
  margin-top: 2px;
}

/* TTS 引擎选择 */
.tts-provider-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  background-color: var(--card-bg);
  border: 1px solid var(--border-color);
  border-radius: 6px;
  margin-bottom: 10px;
  flex-wrap: wrap;
}

.tts-provider-toggle .toggle-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

/* TTS 音色选择 */
.tts-voice-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  background-color: var(--card-bg);
  border: 1px solid var(--border-color);
  border-radius: 6px;
  margin-bottom: 10px;
}

.tts-voice-toggle .toggle-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

/* 上下文提示 */
.context-hint {
  padding: 6px 10px;
  background-color: var(--bg-color);
  border-left: 3px solid var(--primary-color);
  border-radius: 3px;
  margin-bottom: 10px;
  font-size: 12px;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.context-hint.no-context {
  border-left-color: var(--text-secondary);
}

.context-label {
  font-weight: 600;
  color: var(--text-primary);
}

.context-content {
  color: var(--text-primary);
}

/* 对话历史区 */
.voice-message-list {
  flex: 1;
  overflow-y: auto;
  padding: 4px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
}

.voice-message {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px;
  border-radius: 8px;
  max-width: 90%;
}

.voice-message.user {
  align-self: flex-end;
  background-color: var(--primary-color);
  color: #fff;
}

.voice-message.assistant {
  align-self: flex-start;
  background-color: var(--card-bg);
  border: 1px solid var(--border-color);
  color: var(--text-primary);
}

.msg-role {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  font-weight: 600;
  opacity: 0.85;
}

.msg-content {
  font-size: 13px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}

.streaming-cursor {
  display: inline-block;
  animation: blink 1s infinite;
  color: var(--primary-color);
  font-weight: bold;
  margin-left: 2px;
}

@keyframes blink {
  0%, 50% { opacity: 1; }
  51%, 100% { opacity: 0; }
}

.msg-actions {
  display: flex;
  gap: 6px;
  margin-top: 6px;
}

/* 空状态 */
.empty-voice {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 40px 20px;
  color: var(--text-secondary);
  text-align: center;
}

.empty-icon {
  font-size: 48px;
  margin-bottom: 10px;
  opacity: 0.4;
}

.empty-title {
  font-size: 14px;
  font-weight: 600;
  margin-bottom: 4px;
}

.empty-desc {
  font-size: 12px;
}

/* 输入区 */
.voice-input-area {
  padding-top: 10px;
  border-top: 1px solid var(--border-color);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.voice-actions {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
}
</style>

<style>
/* el-drawer 内容区 flex 布局（非 scoped，影响 el-drawer 内部结构） */
.brainstorm-voice-panel .el-drawer__body {
  display: flex;
  flex-direction: column;
  padding: 12px;
  overflow: hidden;
}
</style>
