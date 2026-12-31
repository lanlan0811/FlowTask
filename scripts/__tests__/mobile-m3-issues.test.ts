import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { safeEvidenceText } from '../../apps/mobile/services/issue-service'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const mobileDir = path.join(root, 'apps', 'mobile')

describe('M3-05 问题与证据（静态与安全渲染）', () => {
	it('问题列表/详情/创建、文本链接证据、Git 只读入口齐备且无禁止能力', () => {
		const ui = fs.readFileSync(path.join(mobileDir, 'components', 'tasks', 'IssuesEvidenceTab.uvue'), 'utf8')
		for (const token of ['问题', 'severityLabel', 'issueStatusLabel', '新建问题', '添加文本或链接证据', 'Git 证据（只读）', 'expectedTaskRevision', 'makeIdempotencyKey', 'safeEvidenceText', 'TaskPickerSheet']) expect(ui, token).toContain(token)
		for (const banned of ['上传', '下载', '验证通过', '关闭问题', '人工验收', '删除问题', '删除任务', 'Gate']) expect(ui).not.toContain(banned)
		expect(fs.readFileSync(path.join(mobileDir, 'pages', 'tabs', 'index.uvue'), 'utf8')).toContain('<IssuesEvidenceTab v-else />')
	})
	it('证据文本安全渲染隐藏本机绝对路径与敏感赋值', () => {
		expect(safeEvidenceText('见 D:\\Trae项目\\secret\\a.txt 和 /home/user/.ssh/id_rsa')).toContain('已隐藏本机路径')
		expect(safeEvidenceText('token: abcdef123456')).toContain('已隐藏敏感字段')
		expect(safeEvidenceText('普通说明')).toBe('普通说明')
	})
	it('issue-service 写操作走共享客户端并带 expectedTaskRevision/幂等键', () => {
		const s = fs.readFileSync(path.join(mobileDir, 'services', 'issue-service.ts'), 'utf8')
		for (const token of ['listIssues', 'getIssueDetail', 'createIssue', 'listEvidence', 'createEvidence', 'listGitCommits', 'expectedTaskRevision', 'REVISION_CONFLICT']) expect(s, token).toContain(token)
	})
})
