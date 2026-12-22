import { describe, expect, it } from 'vitest'
import type { BrainstormStatus, CognitiveSessionStatus, TaskStatus } from '@flowtask/contracts'
import {
  countActiveBrainstorms,
  countActiveCognitiveSessions,
  countActiveTasks,
  isNavCountVisible
} from './nav-counts'

function tasksOf(...statuses: TaskStatus[]) {
  return statuses.map((status) => ({ status }))
}

function stormsOf(...statuses: BrainstormStatus[]) {
  return statuses.map((status) => ({ status }))
}

function sessionsOf(...statuses: CognitiveSessionStatus[]) {
  return statuses.map((status) => ({ status }))
}

describe('侧栏活动计数', () => {
  it('任务只统计待办与进行中，完成（含 FCVM 验收完成）和取消都不计入', () => {
    expect(countActiveTasks(tasksOf('pending', 'in_progress'))).toBe(2)
    expect(countActiveTasks(tasksOf('completed', 'cancelled'))).toBe(0)
    expect(
      countActiveTasks(
        tasksOf('completed', 'pending', 'cancelled', 'in_progress', 'completed')
      )
    ).toBe(2)
    expect(countActiveTasks(tasksOf())).toBe(0)
  })

  it('头脑风暴只统计未归档，归档不计数，恢复后重新计数', () => {
    expect(countActiveBrainstorms(stormsOf('active', 'active'))).toBe(2)
    expect(countActiveBrainstorms(stormsOf('archived', 'archived'))).toBe(0)
    expect(countActiveBrainstorms(stormsOf('archived', 'active', 'archived'))).toBe(1)
    expect(countActiveBrainstorms(stormsOf())).toBe(0)
  })

  it('认知只统计未结束会话，完成、终止与失败都不计入', () => {
    expect(
      countActiveCognitiveSessions(
        sessionsOf('created', 'running', 'waiting', 'paused', 'escalated')
      )
    ).toBe(5)
    expect(
      countActiveCognitiveSessions(sessionsOf('completed', 'halted', 'failed'))
    ).toBe(0)
    expect(
      countActiveCognitiveSessions(
        sessionsOf('completed', 'paused', 'halted', 'waiting', 'failed', 'running')
      )
    ).toBe(3)
    expect(countActiveCognitiveSessions(sessionsOf())).toBe(0)
  })

  it('0、未加载和负数都不显示，只有正数显示徽标', () => {
    expect(isNavCountVisible(undefined)).toBe(false)
    expect(isNavCountVisible(0)).toBe(false)
    expect(isNavCountVisible(-1)).toBe(false)
    expect(isNavCountVisible(1)).toBe(true)
    expect(isNavCountVisible(44)).toBe(true)
  })

  it('复现本机截图数据：44 个已完成任务、2 个归档风暴、6 完成+1 终止会话均不显示', () => {
    expect(countActiveTasks(tasksOf(...Array<TaskStatus>(44).fill('completed')))).toBe(0)
    expect(countActiveBrainstorms(stormsOf(...Array<BrainstormStatus>(2).fill('archived')))).toBe(0)
    expect(
      countActiveCognitiveSessions(
        sessionsOf('completed', 'completed', 'completed', 'completed', 'completed', 'completed', 'halted')
      )
    ).toBe(0)
  })
})
