import { BadRequestException, ValidationPipe } from '@nestjs/common'
import { CreateTaskDto, UpdateTaskDto } from '../modules/task/task.dto'
import { UpdateIssueDto } from '../modules/issue/issue.dto'

const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true
})

async function validateBody<T>(value: unknown, metatype: new () => T): Promise<T> {
  return pipe.transform(value, { type: 'body', metatype }) as Promise<T>
}

describe('DTO 校验（全局 ValidationPipe 语义）', () => {
  test('CreateTaskDto 接受合法字段并拒绝未知字段/非法枚举', async () => {
    const dto = await validateBody(
      {
        title: '测试任务',
        priority: 'urgent',
        status: 'pending',
        parentId: '',
        tags: ['a', 'b'],
        acceptanceCriteria: [{ content: '标准一' }]
      },
      CreateTaskDto
    )
    expect(dto.title).toBe('测试任务')
    expect(dto.priority).toBe('urgent')
    expect(dto.parentId).toBe('')
    expect(dto.tags).toBe('["a","b"]')
    expect(dto.acceptanceCriteria?.[0].content).toBe('标准一')

    await expect(
      validateBody({ title: 'x', priority: 'critical' }, CreateTaskDto)
    ).rejects.toBeInstanceOf(BadRequestException)

    // 防止 mass assignment：id/acceptanceMode 等未声明字段被拒绝
    await expect(
      validateBody({ title: 'x', id: 'forged-id' }, CreateTaskDto)
    ).rejects.toBeInstanceOf(BadRequestException)
  })

  test('UpdateTaskDto 接受 executionOrder JSON 字符串，空字符串日期转 null', async () => {
    const dto = await validateBody(
      {
        title: '更新',
        executionOrder: '["a","b"]',
        endTime: '',
        progress: 50
      },
      UpdateTaskDto
    )
    expect(dto.executionOrder).toBe('["a","b"]')
    expect(dto.endTime).toBeNull()
    expect(dto.progress).toBe(50)

    await expect(validateBody({ progress: 101 }, UpdateTaskDto)).rejects.toBeInstanceOf(
      BadRequestException
    )
  })

  test('UpdateIssueDto 兼容旧字符串 acceptanceCriteria 并归一化为数组', async () => {
    const dto = await validateBody(
      { title: '问题', acceptanceCriteria: '修复登录按钮' },
      UpdateIssueDto
    )
    expect(Array.isArray(dto.acceptanceCriteria)).toBe(true)
    expect(dto.acceptanceCriteria?.[0].content).toBe('修复登录按钮')

    await expect(
      validateBody({ acceptanceCriteria: '   ' }, UpdateIssueDto)
    ).rejects.toBeInstanceOf(BadRequestException)
  })
})
