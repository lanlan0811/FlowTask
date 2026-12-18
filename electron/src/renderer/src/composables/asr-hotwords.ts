/**
 * ASR 场景化热词库
 *
 * 为不同对话场景预设热词，提升核心指令词与业务术语的识别准确率。
 * FunASR 热词协议：{ "phrase1": weight, "phrase2": weight }
 * 权重范围 -99 ~ 99，业务建议 6-20；指令词权重更高（确保识别准确率≥95%）。
 *
 * 热词注入路径：
 *   前端 useAsr.startListening({ hotwords, scenario })
 *     → NestJS /asr-ws Gateway
 *     → FunAsrAdapter.sendStartFrame（构造 hotwords JSON）
 *     → FunASR 服务端（paraformer-zh-streaming 热词增强）
 *
 * 设计原则：
 * - 指令词权重 15-20（最高优先级，确保触发动作识别准确率）
 * - 业务术语权重 10-12（提升专有名词识别率）
 * - 通用词权重 6-8（兜底增强）
 */

/**
 * ASR 场景类型
 * - general: 通用场景（默认）
 * - decompose: 拆解模式（任务规划与拆解）
 * - brainstorm: 风暴模式（头脑风暴创意生成）
 */
export type AsrScenario = 'general' | 'decompose' | 'brainstorm'

/**
 * 热词条目（短语 + 权重）
 */
export interface HotwordEntry {
  phrase: string
  weight: number
}

// ============================================================================
// 通用热词（所有场景都注入）
// ============================================================================

const GENERAL_HOTWORDS: HotwordEntry[] = [
  // FlowTask 核心概念
  { phrase: '简程', weight: 12 },
  { phrase: 'FlowTask', weight: 12 },
  { phrase: '任务', weight: 8 },
  { phrase: '子任务', weight: 10 },
  { phrase: '父任务', weight: 10 },
  { phrase: '子子任务', weight: 10 },
  { phrase: '待办', weight: 8 },
  { phrase: '验收', weight: 10 },
  { phrase: '验收标准', weight: 12 },
  { phrase: '优先级', weight: 10 },
  { phrase: '标签', weight: 8 },
  { phrase: '附件', weight: 8 },
  // 通用指令词
  { phrase: '创建', weight: 8 },
  { phrase: '查询', weight: 8 },
  { phrase: '更新', weight: 8 },
  { phrase: '删除', weight: 8 },
  { phrase: '确认', weight: 8 },
  { phrase: '取消', weight: 8 }
]

// ============================================================================
// 拆解模式热词（任务规划与拆解）
// ============================================================================

const DECOMPOSE_HOTWORDS: HotwordEntry[] = [
  // 拆解指令词（高权重，确保识别准确率≥95%）
  { phrase: '拆解', weight: 18 },
  { phrase: '拆解任务', weight: 20 },
  { phrase: '分解', weight: 15 },
  { phrase: '细化', weight: 15 },
  { phrase: '拆分', weight: 15 },
  { phrase: '归集', weight: 18 },
  { phrase: '归类', weight: 15 },
  { phrase: '归入', weight: 15 },
  { phrase: '撤销', weight: 18 },
  { phrase: '撤回', weight: 15 },
  { phrase: '取消拆解', weight: 18 },
  { phrase: '总结', weight: 15 },
  { phrase: '归纳', weight: 15 },
  { phrase: '概括', weight: 15 },
  { phrase: '汇总', weight: 15 },
  // 拆解业务术语
  { phrase: '拆解模式', weight: 15 },
  { phrase: '主任务', weight: 12 },
  { phrase: '子步骤', weight: 12 },
  { phrase: '同级步骤', weight: 12 },
  { phrase: '嵌套', weight: 10 },
  { phrase: '平行', weight: 10 },
  { phrase: '链式', weight: 10 },
  { phrase: '广度优先', weight: 12 },
  { phrase: '深度优先', weight: 12 },
  { phrase: '依赖关系', weight: 12 },
  { phrase: '前置条件', weight: 12 },
  { phrase: '验收要点', weight: 12 }
]

// ============================================================================
// 风暴模式热词（头脑风暴创意生成）
// ============================================================================

const BRAINSTORM_HOTWORDS: HotwordEntry[] = [
  // 风暴指令词（高权重，确保识别准确率≥95%）
  { phrase: '头脑风暴', weight: 20 },
  { phrase: '风暴模式', weight: 18 },
  { phrase: '创建节点', weight: 20 },
  { phrase: '新建节点', weight: 18 },
  { phrase: '添加节点', weight: 18 },
  { phrase: '删除节点', weight: 18 },
  { phrase: '编辑节点', weight: 15 },
  { phrase: '移动节点', weight: 15 },
  { phrase: '连接节点', weight: 15 },
  { phrase: '子节点', weight: 15 },
  { phrase: '父节点', weight: 15 },
  { phrase: '根节点', weight: 15 },
  { phrase: '叶子节点', weight: 15 },
  { phrase: '归集', weight: 18 },
  { phrase: '归类', weight: 15 },
  { phrase: '撤销', weight: 18 },
  { phrase: '撤销操作', weight: 18 },
  { phrase: '重做', weight: 15 },
  { phrase: '总结', weight: 15 },
  { phrase: '导出', weight: 12 },
  { phrase: '保存', weight: 10 },
  // 风暴业务术语
  { phrase: '创意', weight: 12 },
  { phrase: '想法', weight: 10 },
  { phrase: '点子', weight: 10 },
  { phrase: '灵感', weight: 12 },
  { phrase: '风险', weight: 12 },
  { phrase: '机会', weight: 10 },
  { phrase: '方案', weight: 10 },
  { phrase: '对比', weight: 10 },
  { phrase: '拓展细化', weight: 15 },
  { phrase: '多方案对比', weight: 15 },
  { phrase: '风险补全', weight: 15 },
  { phrase: '思维导图', weight: 12 },
  { phrase: '节点树', weight: 12 }
]

// ============================================================================
// 场景热词映射
// ============================================================================

const SCENARIO_HOTWORDS: Record<AsrScenario, HotwordEntry[]> = {
  general: GENERAL_HOTWORDS,
  decompose: [...GENERAL_HOTWORDS, ...DECOMPOSE_HOTWORDS],
  brainstorm: [...GENERAL_HOTWORDS, ...BRAINSTORM_HOTWORDS]
}

/**
 * 获取指定场景的热词列表
 * @param scenario 场景类型
 * @returns 热词短语数组（用于 useAsr.startListening config.hotwords）
 */
export function getHotwordsByScenario(scenario: AsrScenario = 'general'): string[] {
  const entries = SCENARIO_HOTWORDS[scenario] ?? SCENARIO_HOTWORDS.general
  return entries.map((entry) => entry.phrase)
}

/**
 * 获取指定场景的热词权重映射
 * FunASR 协议：{ "phrase1": weight, ... }
 * @param scenario 场景类型
 * @returns 热词权重映射（可直接 JSON.stringify 发送给 FunASR）
 */
export function getHotwordMapByScenario(scenario: AsrScenario = 'general'): Record<string, number> {
  const entries = SCENARIO_HOTWORDS[scenario] ?? SCENARIO_HOTWORDS.general
  const map: Record<string, number> = {}
  for (const entry of entries) {
    // 同一短语取最大权重（避免重复时被覆盖为较低值）
    if (!(entry.phrase in map) || map[entry.phrase] < entry.weight) {
      map[entry.phrase] = entry.weight
    }
  }
  return map
}

/**
 * 合并用户自定义热词与场景热词
 * @param scenario 场景类型
 * @param customHotwords 用户自定义热词
 * @returns 合并后的热词短语数组（去重）
 */
export function mergeHotwords(
  scenario: AsrScenario = 'general',
  customHotwords: string[] = []
): string[] {
  const scenarioHotwords = getHotwordsByScenario(scenario)
  const merged = new Set([...scenarioHotwords, ...customHotwords])
  return Array.from(merged)
}