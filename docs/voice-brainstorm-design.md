# 语音对话与头脑风暴联动 — 架构设计与接口契约（A1）

> 任务 ID: 05605677-77af-4dbd-b1b6-b5dabbf2c221
> 模块: A1 架构设计与接口契约
> 日期: 2026-07-19

## 1. 语音对话联动全流程设计（A1.1）

### 1.1 整体流程

```
用户说话 → ASR 实时识别 → 文本输入框 → 发送消息
                                          ↓
                                    LLM 流式输出
                                    ↓          ↓
                              前端显示文本   流式 TTS 播报
                                    ↓
                              AI 触发工具调用（创建节点/拓展建议/归集）
                                    ↓
                              头脑风暴画布实时同步
```

### 1.2 语音对话模式状态机

```
idle（空闲）
  ↓ 用户点击麦克风
listening（聆听中，ASR 实时识别）
  ↓ VAD 检测静音 / 用户再次点击
processing（识别结束，文本进入输入框）
  ↓ 用户发送 / 自动发送
streaming（LLM 流式输出 + TTS 流式播报）
  ↓ 用户点击麦克风（Barge-in 打断）
interrupted（立即停止 TTS，回到 listening）
  ↓ LLM 输出结束
idle（回到空闲，等待下一轮）
```

### 1.3 头脑风暴联动场景

| 场景 | 触发方式 | AI 行为 | 画布操作 |
|------|---------|---------|---------|
| 语音创建节点 | "创建节点 XXX" | 调用 create_node 工具 | 自动添加节点到画布 |
| 语音拓展节点 | "拓展节点 XXX" | 调用 expand_node 工具 | 生成子节点并连线 |
| 语音归集 | "总结归集" | 调用 summarize_and_collect 工具 | 生成总结节点 |
| 语音删除 | "删除节点 XXX" | 调用 delete_node 工具 | 移除节点 |
| 语音撤销 | "撤销" | 调用 undo 工具 | 回滚上一步操作 |

## 2. 三层接口抽象契约定义（A1.2）

### 2.1 IASRService（语音识别层）

**文件**: `electron/src/server/modules/ai-asr/adapters/asr-adapter.interface.ts`

```typescript
interface IAsrService {
  readonly providerId: AsrProviderId
  startSession(config: AsrSessionConfig): Promise<string>
  sendAudioChunk(sessionId: string, audio: Buffer): Promise<void>
  stopSession(sessionId: string): Promise<AsrFinalResult>
  listVoices(language?: string): Promise<AsrVoiceInfo[]>
  healthCheck(): Promise<{ available: boolean; latency?: number; error?: string }>
}
```

**已实现适配器**: FunAsrAdapter（本地 FunASR，ws://localhost:10095）

### 2.2 ILLMService（大模型层）

**文件**: `electron/src/server/modules/ai-proxy/adapter.interface.ts`

```typescript
interface IAIAdapter {
  readonly providerId: ProviderId
  chat(request: UnifiedChatRequest): Promise<UnifiedChatResponse>
  chatStream(request: UnifiedChatRequest): AsyncIterable<UnifiedStreamChunk>
  getProviderConfig(): ProviderConfig
  getCapabilities(): AdapterCapabilities
}
```

**已实现适配器**: OpenAI / Anthropic / Gemini / DeepSeek / Qwen / Moonshot / Wenxin / Zhipu / Agnes / Custom / OpenModel（11 家厂商）

### 2.3 ITTSService（语音合成层）

**文件**: `electron/src/server/modules/ai-tts/adapters/tts-adapter.interface.ts`

```typescript
interface ITtsService {
  readonly providerId: TtsProviderId
  synthesize(text: string, config: TtsSynthesisConfig, onResult: TtsResultCallback, onError: TtsErrorCallback): Promise<string>
  stopSynthesis(synthesisId: string): Promise<void>
  listVoices(language?: string): Promise<TtsVoiceInfo[]>
  healthCheck(): Promise<{ available: boolean; latency?: number; error?: string }>
}
```

**已实现适配器**: PiperAdapter（本地 Piper-TTS，ws://localhost:10096）

### 2.4 三层协作契约

```
ASR 层：输入音频 → 输出文本（流式增量 + 最终结果）
  ↓
LLM 层：输入文本 → 输出文本（流式 chunk + 工具调用）
  ↓
TTS 层：输入文本 → 输出音频（流式 WAV 块）
```

**数据格式统一**：
- 音频：PCM 16bit 16kHz 单声道（ASR 输入）/ PCM 16bit 22.05kHz 单声道 WAV（TTS 输出）
- 文本：UTF-8 字符串，带自然标点
- 流式协议：WebSocket（ASR: /asr-ws, TTS: /tts-ws）+ SSE（LLM: /api/ai/chat/stream）

## 3. 数据流转与节点同步机制设计（A1.3）

### 3.1 数据流转路径

```
前端（Electron 渲染进程）
  ├─ useAsr.ts        → ASR WebSocket → FunASR
  ├─ ai store         → HTTP SSE      → ai-proxy → LLM API
  ├─ useStreamingTts  → TTS WebSocket → ai-tts  → Piper
  └─ brainstorm store → HTTP REST     → brainstorm service → 画布数据
```

### 3.2 节点同步机制

#### 3.2.1 AI 工具调用 → 画布同步

当 LLM 触发工具调用（如 `create_node`）时：

1. **后端**: ai-proxy 接收 LLM 的 tool_call，执行工具（调用 brainstorm service）
2. **后端**: brainstorm service 更新画布数据，通过 SSE 推送 `node_created` 事件
3. **前端**: brainstorm store 监听 SSE 事件，实时更新画布

#### 3.2.2 实时同步事件类型

```typescript
type BrainstormEvent =
  | { type: 'node_created'; node: BrainstormNode }
  | { type: 'node_updated'; nodeId: string; changes: Partial<BrainstormNode> }
  | { type: 'node_deleted'; nodeId: string }
  | { type: 'edge_created'; edge: BrainstormEdge }
  | { type: 'edge_deleted'; edgeId: string }
  | { type: 'canvas_cleared' }
  | { type: 'undo'; snapshot: CanvasSnapshot }
```

#### 3.2.3 同步端点

- **REST**: `POST /api/brainstorm/nodes`（创建）、`PATCH /api/brainstorm/nodes/:id`（更新）、`DELETE /api/brainstorm/nodes/:id`（删除）
- **SSE**: `GET /api/brainstorm/events`（实时事件流）
- **WebSocket**: `ws://host:port/brainstorm-ws`（双向同步，支持多端协作）

### 3.3 语音打断（Barge-in）数据流

```
TTS 播放中 → 用户点击麦克风
  ↓
useStreamingTts.interrupt()
  ├─ 停止所有 AudioBufferSourceNode（< 10ms）
  ├─ 清空句子队列
  ├─ 发送 stop 消息到 TTS WebSocket
  └─ 触发 interruptCallback
  ↓
useAsr.startListening()
  └─ 开始新一轮语音输入
```

**响应延迟保证**：
- 音频停止：< 10ms（同步操作）
- 队列清理：< 5ms（内存操作）
- WebSocket stop 消息：< 50ms（网络往返）
- 总延迟：< 200ms（满足验收标准）

## 4. 接口契约清单

### 4.1 ASR 接口

| 端点 | 协议 | 用途 |
|------|------|------|
| `/asr-ws` | WebSocket | 流式语音识别 |
| `GET /api/asr/health` | HTTP | 健康检查 |
| `GET /api/asr/voices` | HTTP | 查询音色 |

### 4.2 LLM 接口

| 端点 | 协议 | 用途 |
|------|------|------|
| `POST /api/ai/chat/stream` | SSE | 流式对话 |
| `POST /api/ai/chat` | HTTP | 非流式对话 |
| `GET /api/providers` | HTTP | 查询服务商 |

### 4.3 TTS 接口

| 端点 | 协议 | 用途 |
|------|------|------|
| `/tts-ws` | WebSocket | 流式语音合成 |
| `GET /api/tts/health` | HTTP | 健康检查 |
| `GET /api/tts/voices` | HTTP | 查询音色 |

### 4.4 Brainstorm 接口

| 端点 | 协议 | 用途 |
|------|------|------|
| `POST /api/brainstorm/nodes` | HTTP | 创建节点 |
| `GET /api/brainstorm/nodes` | HTTP | 查询节点 |
| `PATCH /api/brainstorm/nodes/:id` | HTTP | 更新节点 |
| `DELETE /api/brainstorm/nodes/:id` | HTTP | 删除节点 |
| `GET /api/brainstorm/events` | SSE | 实时事件流 |

## 5. P2 阶段云端拓展路径

三层接口抽象保障 P2 阶段可无缝切换云端服务：

| 层 | 本地（P1） | 云端（P2） |
|----|-----------|-----------|
| ASR | FunASR（本地） | 阿里云 / 腾讯云 / Azure |
| LLM | 用户自配 API | 同（已支持 11 家厂商） |
| TTS | Piper（本地） | 阿里云 / 腾讯云 / Azure |

切换方式：通过 `TtsAdapterRegistry.updateProviderConfig()` / `AsrAdapterRegistry.updateProviderConfig()` 动态切换端点和 API Key，无需修改业务代码。

## 6. 验收对照

| 验收标准 | 证据 |
|---------|------|
| 需求文档已输出，含完整流程描述 | 本文档第 1 章 |
| 方案设计明确接口契约、数据流转路径、节点同步机制 | 本文档第 2、3、4 章 |
| 三层接口抽象（IASRService/ILLMService/ITTSService） | 本文档第 2 章 + 已实现代码 |
