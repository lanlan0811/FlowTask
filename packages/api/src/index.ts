export {
  createApiApp,
  LocalApiServer,
  type ApiAppOptions,
  type ApiBackgroundGate,
  type LocalApiServerOptions
} from './server'
export {
  createTools,
  executeTool,
  listToolDefinitions,
  toJsonSchema,
  type ToolDefinition,
  type ToolCallResult,
  type McpToolDefinitionJson
} from './tool-registry'
export { createMcpServer, MCP_INSTRUCTIONS } from './mcp-server'
export { errorEnvelope, parse, statusForCode } from './errors'
export { CanvasBridgeServer, type CanvasBridgeOptions } from './canvas-bridge'
