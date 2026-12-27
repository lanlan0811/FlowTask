import {
  TemplateTaskDefinitionSchema,
  type TaskTemplate,
  type TemplateTaskDefinition
} from '@flowtask/contracts'

interface BuiltInTemplateSeed {
  id: string
  name: string
  description: string
  definition: TemplateTaskDefinition
}

const BUILT_IN_AT = '2026-12-27T00:00:00.000Z'

const SEEDS: readonly BuiltInTemplateSeed[] = [
  {
    id: '7c1d2e3f-4a5b-4c6d-8e7f-100000000001',
    name: '调研与方案评审',
    description: '把开放问题收敛为有证据、有取舍、可评审的方案，避免在信息不足时直接进入实现。',
    definition: {
      title: '调研与方案评审',
      description: '先界定问题、收集证据并比较方案，再由用户确认取舍后进入后续工作。',
      priority: 'medium',
      blockDeep: false,
      acceptanceCriteria: [
        {
          content: '调研结论、备选方案与取舍依据已记录，并经人工评审确认',
          requireManualReview: true
        }
      ],
      children: [
        {
          title: '界定问题与约束',
          description: '明确要解决的问题、目标、非目标、边界条件和不能触碰的约束。',
          priority: 'high',
          blockDeep: true,
          acceptanceCriteria: [
            { content: '问题边界、目标与非目标、关键约束已形成书面结论', requireManualReview: false }
          ],
          children: []
        },
        {
          title: '收集证据与备选方案',
          description: '用代码、数据、复现或外部资料建立事实基础，并比较至少两个可行方案。',
          priority: 'medium',
          blockDeep: false,
          acceptanceCriteria: [
            { content: '关键事实有来源或可重复的复现证据', requireManualReview: false },
            { content: '至少比较两个可行方案及其收益、代价和风险', requireManualReview: false }
          ],
          children: []
        },
        {
          title: '形成建议并评审',
          description: '给出推荐方案、主要风险与未决项，记录评审意见和最终取舍。',
          priority: 'medium',
          blockDeep: false,
          acceptanceCriteria: [
            { content: '给出推荐方案、主要风险与未决项', requireManualReview: false },
            { content: '评审意见与最终取舍已记录', requireManualReview: true }
          ],
          children: []
        }
      ]
    }
  },
  {
    id: '7c1d2e3f-4a5b-4c6d-8e7f-100000000002',
    name: '功能开发闭环',
    description: '从需求与验收确认到实现、回归、文档和交付确认的完整功能开发子树。',
    definition: {
      title: '功能开发闭环',
      description: '把一项功能从需求共识推进到可回归、可交付、可确认的完整闭环。',
      priority: 'high',
      blockDeep: false,
      acceptanceCriteria: [
        { content: '所有阶段子任务验收通过，交付结果可复核', requireManualReview: false }
      ],
      children: [
        {
          title: '确认需求与验收',
          description: '把想法收敛为明确范围、非目标、验收标准和依赖风险。',
          priority: 'high',
          blockDeep: true,
          acceptanceCriteria: [
            { content: '需求边界、非目标与验收标准明确', requireManualReview: false },
            { content: '依赖与风险已识别并记录', requireManualReview: false }
          ],
          children: []
        },
        {
          title: '实现与自测',
          description: '在确认范围内完成实现，并进行必要的自测与边界验证。',
          priority: 'high',
          blockDeep: false,
          acceptanceCriteria: [
            { content: '实现覆盖已确认范围并通过本地自测', requireManualReview: false },
            { content: '未破坏既有契约与安全边界', requireManualReview: false }
          ],
          children: []
        },
        {
          title: '集成回归与文档',
          description: '在真实集成环境完成回归，并同步相关使用、开发或架构文档。',
          priority: 'medium',
          blockDeep: false,
          acceptanceCriteria: [
            { content: '相关自动化测试与回归通过', requireManualReview: false },
            { content: '使用或开发文档与实现同步', requireManualReview: false }
          ],
          children: []
        },
        {
          title: '交付确认',
          description: '核对交付结果与遗留项，由用户确认是否可以收口。',
          priority: 'medium',
          blockDeep: false,
          acceptanceCriteria: [
            { content: '交付结果经人工确认，遗留项有明确归属', requireManualReview: true }
          ],
          children: []
        }
      ]
    }
  },
  {
    id: '7c1d2e3f-4a5b-4c6d-8e7f-100000000003',
    name: '缺陷修复闭环',
    description: '从可重复的缺陷证据出发，定位根因、修复并以回归测试防止复发。',
    definition: {
      title: '缺陷修复闭环',
      description: '先复现和定位，再修复根因并验证不再复发，避免只处理表面症状。',
      priority: 'high',
      blockDeep: false,
      acceptanceCriteria: [
        { content: '复现、根因、修复与回归证据完整，缺陷关闭', requireManualReview: false }
      ],
      children: [
        {
          title: '复现与影响范围',
          description: '记录稳定复现步骤、实际与期望结果，并界定影响范围和基线。',
          priority: 'high',
          blockDeep: false,
          acceptanceCriteria: [
            { content: '提供稳定复现步骤、实际与期望结果', requireManualReview: false },
            { content: '影响范围、严重度与基线已记录', requireManualReview: false }
          ],
          children: []
        },
        {
          title: '根因定位',
          description: '用代码、日志或实验证据定位根因，并记录已验证和排除的假设。',
          priority: 'high',
          blockDeep: true,
          acceptanceCriteria: [
            { content: '根因有代码、日志或实验证据支持', requireManualReview: false },
            { content: '排除的假设与剩余风险已记录', requireManualReview: false }
          ],
          children: []
        },
        {
          title: '修复与防复发测试',
          description: '针对根因完成修复，并补充修复前会失败的回归测试。',
          priority: 'high',
          blockDeep: false,
          acceptanceCriteria: [
            { content: '修复针对根因而非只遮挡症状', requireManualReview: false },
            { content: '新增或更新了修复前会失败的回归测试', requireManualReview: false }
          ],
          children: []
        },
        {
          title: '回归验证与关闭',
          description: '重跑原复现步骤和受影响回归，确认问题不再复发后关闭。',
          priority: 'medium',
          blockDeep: false,
          acceptanceCriteria: [
            { content: '定向与相关回归通过，无新增高危问题', requireManualReview: false },
            { content: '原复现步骤不再复现，缺陷可追溯关闭', requireManualReview: false }
          ],
          children: []
        }
      ]
    }
  },
  {
    id: '7c1d2e3f-4a5b-4c6d-8e7f-100000000004',
    name: '审查与安全加固',
    description: '以基线、独立审查、整改验证和复核关闭控制质量、权限与安全风险。',
    definition: {
      title: '审查与安全加固',
      description: '围绕明确基线开展独立审查，把阻断风险整改关闭，并保留剩余风险记录。',
      priority: 'high',
      blockDeep: false,
      acceptanceCriteria: [
        { content: '审查范围、发现、整改与复核记录可追溯，高风险项已关闭', requireManualReview: false }
      ],
      children: [
        {
          title: '确定基线与范围',
          description: '冻结审查基线，列出范围、非目标、权限、数据流与信任边界。',
          priority: 'high',
          blockDeep: true,
          acceptanceCriteria: [
            { content: '审查基线提交、范围与非目标已记录', requireManualReview: false },
            { content: '权限、数据流与信任边界已列出', requireManualReview: false }
          ],
          children: []
        },
        {
          title: '独立审查',
          description: '按风险独立检查实现、测试与文档，给出可复核的发现与证据。',
          priority: 'high',
          blockDeep: false,
          acceptanceCriteria: [
            { content: '按风险列出发现并给出证据、严重度与位置', requireManualReview: false },
            { content: '不把风格偏好当作阻断缺陷', requireManualReview: false }
          ],
          children: []
        },
        {
          title: '整改与验证',
          description: '修复阻断与严重发现，并为修复点补充测试或复验证据。',
          priority: 'high',
          blockDeep: false,
          acceptanceCriteria: [
            { content: '每项阻断或严重发现都有修复或明确接受记录', requireManualReview: false },
            { content: '补充覆盖修复点的测试或复验证据', requireManualReview: false }
          ],
          children: []
        },
        {
          title: '复核关闭',
          description: '由用户或独立复核者检查整改结果，确认剩余风险有归属。',
          priority: 'medium',
          blockDeep: false,
          acceptanceCriteria: [
            { content: '用户或独立复核者确认可接受，剩余风险有归属', requireManualReview: true }
          ],
          children: []
        }
      ]
    }
  },
  {
    id: '7c1d2e3f-4a5b-4c6d-8e7f-100000000005',
    name: '版本发布检查',
    description: '从发布范围冻结到正式资产核验的发布门禁模板，适用于桌面端与安装包发布。',
    definition: {
      title: '版本发布检查',
      description: '把版本说明、质量门禁、安装包冒烟和正式发布资产核验串成可追溯门禁。',
      priority: 'urgent',
      blockDeep: false,
      acceptanceCriteria: [
        { content: '版本冻结、CI、构建、升级冒烟、正式发布资产和回退说明均已核验', requireManualReview: false }
      ],
      children: [
        {
          title: '发布范围与说明',
          description: '明确版本、范围、边界、兼容性、升级与回退说明，并保证与实现一致。',
          priority: 'urgent',
          blockDeep: true,
          acceptanceCriteria: [
            { content: '版本、范围、边界与升级或回退说明已写清', requireManualReview: false },
            { content: '发布说明与实现和验证记录一致', requireManualReview: false }
          ],
          children: []
        },
        {
          title: '质量门禁全绿',
          description: '运行 lint、类型检查、全量测试、构建与安全审计，并等待 CI 全绿。',
          priority: 'urgent',
          blockDeep: false,
          acceptanceCriteria: [
            { content: 'lint、类型检查、全量测试、构建与安全审计通过', requireManualReview: false },
            { content: 'CI 全绿且未跳过必要检查或沿用旧结果', requireManualReview: false }
          ],
          children: []
        },
        {
          title: '构建与升级冒烟',
          description: '验证最终安装包版本资源、哈希、真实安装、升级、卸载与健康检查。',
          priority: 'urgent',
          blockDeep: false,
          acceptanceCriteria: [
            { content: '最终安装包版本资源、哈希与真实安装升级卸载通过', requireManualReview: false },
            { content: '发布资产路径和命名符合工作流', requireManualReview: false }
          ],
          children: []
        },
        {
          title: '发布与资产核验',
          description: '确认工作流生成正式 Release 与 tag，并从发布源下载资产复核。',
          priority: 'urgent',
          blockDeep: false,
          acceptanceCriteria: [
            { content: '正式 Release 与 tag 由工作流生成并指向目标提交', requireManualReview: false },
            { content: '发布源附件哈希、说明与版本一致，三远端 main 同 SHA，且用户确认发布完成', requireManualReview: true }
          ],
          children: []
        }
      ]
    }
  }
]

function countDefinitionNodes(definition: TemplateTaskDefinition): number {
  return definition.children.reduce(
    (total, child) => total + countDefinitionNodes(child),
    1
  )
}

export const BUILT_IN_TEMPLATES: readonly TaskTemplate[] = SEEDS.map((seed) => {
  const definition = TemplateTaskDefinitionSchema.parse(seed.definition)
  return {
    id: seed.id,
    name: seed.name,
    description: seed.description,
    definition,
    nodeCount: countDefinitionNodes(definition),
    builtIn: true,
    createdAt: BUILT_IN_AT,
    updatedAt: BUILT_IN_AT
  }
})

const BUILT_IN_TEMPLATE_IDS = new Set(BUILT_IN_TEMPLATES.map((template) => template.id))

export function builtInTemplate(templateId: string): TaskTemplate | undefined {
  return BUILT_IN_TEMPLATES.find((template) => template.id === templateId)
}

export function isBuiltInTemplateId(templateId: string): boolean {
  return BUILT_IN_TEMPLATE_IDS.has(templateId)
}
