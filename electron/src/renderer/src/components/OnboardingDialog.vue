<script setup lang="ts">
import { ref, computed } from 'vue'
import {
  List,
  ChatDotRound,
  MagicStick,
  Connection,
  Check,
  ArrowLeft,
  ArrowRight
} from '@element-plus/icons-vue'
import { useOnboardingStore } from '@/stores/onboarding'

interface Props {
  modelValue: boolean
}

defineProps<Props>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'complete'): void
  (e: 'skip'): void
}>()

const onboardingStore = useOnboardingStore()

interface Step {
  key: string
  icon: any
  title: string
  subtitle: string
  desc: string
  features: string[]
}

const steps: Step[] = [
  {
    key: 'welcome',
    icon: MagicStick,
    title: '欢迎使用 FlowTask',
    subtitle: '智能一体化任务管理平台',
    desc: '让任务管理更智能、更高效。融合 AI 对话、头脑风暴与 MCP 工具调用，为你打造个人专属的工作流。',
    features: []
  },
  {
    key: 'task',
    icon: List,
    title: '任务管理',
    subtitle: '结构化的任务体系',
    desc: '支持父子任务嵌套、依赖关系、执行顺序与阻塞标记，让复杂目标也能拆解为可执行步骤。',
    features: [
      '父子任务树状管理，支持多级嵌套',
      '验收标准驱动的质量保障',
      '依赖流转与阻塞控制'
    ]
  },
  {
    key: 'ai',
    icon: ChatDotRound,
    title: 'AI 对话',
    subtitle: '对话即任务管理',
    desc: '与 AI 对话即可创建、更新、验收任务。AI 主动协作，让任务管理像聊天一样自然。',
    features: [
      '自然语言创建与拆解任务',
      'AI 主动执行任务流程',
      '智能推荐下一个待办'
    ]
  },
  {
    key: 'brainstorm',
    icon: MagicStick,
    title: '头脑风暴',
    subtitle: '创意可视化',
    desc: '画布式头脑风暴工具，节点关联任务，让创意直接落地为可执行的工作项。',
    features: [
      '自由布局的创意节点',
      '节点一键转任务',
      '方案对比与择优'
    ]
  },
  {
    key: 'mcp',
    icon: Connection,
    title: 'MCP 服务',
    subtitle: 'AI 工具集成',
    desc: '基于 MCP 协议对接外部系统，AI 可在白名单内调用接口，所有操作可追溯、可回滚。',
    features: [
      'AI 接口白名单守卫',
      '操作日志全量记录',
      '数据快照与回滚机制'
    ]
  },
  {
    key: 'done',
    icon: Check,
    title: '准备就绪',
    subtitle: '开启你的高效工作流',
    desc: '一切已就绪。现在就开始创建你的第一个任务，让 FlowTask 助你高效前行。',
    features: []
  }
]

const currentStep = ref(0)
const totalSteps = steps.length

onboardingStore.setCurrentStep(0)

const isFirst = computed(() => currentStep.value === 0)
const isLast = computed(() => currentStep.value === totalSteps - 1)
const progress = computed(() => ((currentStep.value + 1) / totalSteps) * 100)

function handlePrev(): void {
  if (currentStep.value > 0) {
    currentStep.value--
    onboardingStore.setCurrentStep(currentStep.value)
  }
}

function handleNext(): void {
  if (currentStep.value < totalSteps - 1) {
    currentStep.value++
    onboardingStore.setCurrentStep(currentStep.value)
  } else {
    emit('complete')
    emit('update:modelValue', false)
  }
}

function handleSkip(): void {
  emit('skip')
  emit('update:modelValue', false)
}

function handleClose(): void {
  handleSkip()
}

function goToStep(index: number): void {
  if (index >= 0 && index < totalSteps) {
    currentStep.value = index
    onboardingStore.setCurrentStep(index)
  }
}
</script>

<template>
  <el-dialog
    :model-value="modelValue"
    :show-close="true"
    :close-on-click-modal="false"
    :close-on-press-escape="false"
    width="640px"
    top="10vh"
    :teleported="false"
    class="onboarding-dialog"
    @close="handleClose"
  >
    <div class="onboarding-header">
      <div class="brand">
        <span class="brand-logo">F</span>
        <span class="brand-name">FlowTask</span>
      </div>
      <el-progress
        :percentage="progress"
        :show-text="false"
        :stroke-width="3"
        class="onboarding-progress"
      />
    </div>

    <div class="onboarding-body">
      <div class="step-content">
        <div class="step-icon-wrap">
          <el-icon :size="56" class="step-icon">
            <component :is="steps[currentStep].icon" />
          </el-icon>
        </div>
        <h2 class="step-title">{{ steps[currentStep].title }}</h2>
        <p class="step-subtitle">{{ steps[currentStep].subtitle }}</p>
        <p class="step-desc">{{ steps[currentStep].desc }}</p>

        <ul v-if="steps[currentStep].features.length" class="feature-list">
          <li v-for="feat in steps[currentStep].features" :key="feat" class="feature-item">
            <el-icon class="feature-check"><Check /></el-icon>
            <span>{{ feat }}</span>
          </li>
        </ul>

        <div v-if="steps[currentStep].key === 'done'" class="done-actions">
          <el-button type="primary" size="large" @click="handleNext">
            开始使用
          </el-button>
        </div>
      </div>
    </div>

    <div class="onboarding-footer">
      <div class="step-dots">
        <span
          v-for="(step, index) in steps"
          :key="step.key"
          :class="['step-dot', { active: index === currentStep, done: index < currentStep }]"
          @click="goToStep(index)"
        />
      </div>
      <div class="footer-actions">
        <el-button v-if="!isLast" link @click="handleSkip">跳过</el-button>
        <el-button v-if="!isFirst" :icon="ArrowLeft" @click="handlePrev">上一步</el-button>
        <el-button v-if="!isLast" type="primary" :icon="ArrowRight" @click="handleNext">
          下一步
        </el-button>
      </div>
    </div>
  </el-dialog>
</template>

<style scoped>
.onboarding-dialog :deep(.el-dialog__body) {
  padding: 0 32px 16px;
}

.onboarding-header {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-right: 32px;
}

.brand {
  display: flex;
  align-items: center;
  gap: 8px;
}

.brand-logo {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 8px;
  background-color: var(--primary-color);
  color: #fff;
  font-size: 16px;
  font-weight: 800;
}

.brand-name {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-primary);
}

.onboarding-progress {
  width: 100%;
}

.onboarding-body {
  min-height: 320px;
  display: flex;
}

.step-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  padding: 8px 0 16px;
}

.step-icon-wrap {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 96px;
  height: 96px;
  border-radius: 50%;
  background-color: var(--active-bg);
  color: var(--primary-color);
  margin-bottom: 20px;
}

.step-icon {
  color: var(--primary-color);
}

.step-title {
  margin: 0 0 6px;
  font-size: 22px;
  font-weight: 600;
  color: var(--text-primary);
}

.step-subtitle {
  margin: 0 0 14px;
  font-size: 13px;
  color: var(--primary-color);
  font-weight: 500;
}

.step-desc {
  margin: 0 0 20px;
  font-size: 14px;
  line-height: 1.7;
  color: var(--text-secondary);
  max-width: 480px;
}

.feature-list {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 100%;
  max-width: 420px;
}

.feature-item {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--text-primary);
  text-align: left;
}

.feature-check {
  color: var(--primary-color);
  font-size: 16px;
  flex-shrink: 0;
}

.done-actions {
  margin-top: 12px;
}

.onboarding-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.step-dots {
  display: flex;
  gap: 6px;
}

.step-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background-color: var(--border-color);
  cursor: pointer;
  transition: all 0.2s ease;
}

.step-dot.active {
  width: 24px;
  border-radius: 4px;
  background-color: var(--primary-color);
}

.step-dot.done {
  background-color: var(--primary-color-light);
}

.footer-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
</style>
