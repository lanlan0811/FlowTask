export const MCP_CONCURRENT_CALL_REJECTED_CODE = 'CONCURRENT_CALL_REJECTED' as const

export const MCP_CONCURRENT_CALL_REJECTED_MESSAGE =
  'FlowTask MCP 一次只能处理一个工具调用。请等待上一个调用完成后再继续，不要并行、批量调用或立即重试。' as const

export const FLOWTASK_MCP_SERIAL_RULE =
  'FlowTask MCP 工具调用必须严格串行：一轮只发起一个调用，等待结果后再发起下一个；禁止并行、批量或循环轰炸，禁止在一次工具批次里混发查询、写入和验收。遇到 CONCURRENT_CALL_REJECTED（并发拒绝）、超时或暂时失败不要立即重试，先等待前一个调用结束，必要时只读确认状态，禁止重复创建任务或风暴。' as const

export const FLOWTASK_MCP_BRAINSTORM_CREATE_RULE =
  '仅当用户已明确说出种子想法时，才可调用 manage_brainstorms(action=create, title=..., seedIdea=...) 根据该种子新建风暴；不得凭空创建或替用户编造种子。创建后外部仍只能用 propose_nodes 提议，不能采纳、拒绝、定稿、归档、修改或生成任务。' as const
