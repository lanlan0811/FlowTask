import { areAllIssuesAccepted, isIssueAccepted } from './issue-status.util'

describe('Issue 验收状态判定', () => {
  test('verified/completed 且 accepted=true 视为通过', () => {
    expect(isIssueAccepted({ accepted: true, status: 'verified' })).toBe(true)
    expect(isIssueAccepted({ accepted: true, status: 'completed' })).toBe(true)
  })

  test('未 accepted 或非终态不通过', () => {
    expect(isIssueAccepted({ accepted: false, status: 'verified' })).toBe(false)
    expect(isIssueAccepted({ accepted: true, status: 'pending' })).toBe(false)
    expect(isIssueAccepted({ accepted: true, status: 'fixing' })).toBe(false)
  })

  test('全部通过才算通过，空列表返回 false（不触发重验收）', () => {
    expect(areAllIssuesAccepted([])).toBe(false)
    expect(
      areAllIssuesAccepted([
        { accepted: true, status: 'verified' },
        { accepted: true, status: 'completed' }
      ])
    ).toBe(true)
    expect(
      areAllIssuesAccepted([
        { accepted: true, status: 'verified' },
        { accepted: true, status: 'fixing' }
      ])
    ).toBe(false)
  })
})
