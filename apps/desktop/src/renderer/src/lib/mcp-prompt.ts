import {
  FLOWTASK_MCP_SERIAL_RULE,
  type McpTransport
} from '@flowtask/contracts'

const TRANSPORT_LABEL: Record<McpTransport, string> = {
  stdio: 'stdio（本地命令与参数）',
  http: 'Streamable HTTP（本地回环地址与请求头令牌）'
}

/**
 * 给其他外部 AI 的接入提示词只描述流程与安全边界，不读取、拼入或回显
 * 当前 MCP 配置内容，避免把 HTTP 令牌、用户目录和执行路径带入对话。
 */
export function buildExternalAiConfigPrompt(transport: McpTransport): string {
  return [
    '你正在帮助我把简程 FlowTask 的 MCP 服务接入当前外部 AI 客户端。',
    `本次目标传输方式：${TRANSPORT_LABEL[transport]}。`,
    '请先确认当前客户端的用户级 MCP 配置位置与格式，只新增或更新名为 flowtask 的条目，保留其他 MCP 配置；不要修改 FlowTask 的源码、数据库或工作区文件。',
    'MCP 配置内容由用户粘贴提供，以 FlowTask 的“MCP 配置”页当前生成的为准。若使用 Streamable HTTP，配置会包含本地令牌：不要把 HTTP 令牌写入仓库、日志或回复，也不要主动索要或复述令牌。',
    '如果你能直接写入当前客户端的用户级配置，请写入后再读取校验；如果不能，请给出准确的配置文件位置、需要添加或更新的片段，以及需要重启哪些客户端或对话。',
    '接入完成后，请先列出 FlowTask 工具，然后只调用一次 get_next_task 验证连通性，不要用创建任务或写入操作来试探连接。',
    FLOWTASK_MCP_SERIAL_RULE,
    '不要并行或批量调用 FlowTask MCP 工具；后续任务也严格串行，遇到 CONCURRENT_CALL_REJECTED 时先等待前一个调用完成，不要立即重试。',
    '最后请告诉我如何到 FlowTask 技能页复制 Skill 文档、保存 flowtask-skill.zip，或回到“MCP 配置”页一键安装 Skill。'
  ].join('\n')
}
