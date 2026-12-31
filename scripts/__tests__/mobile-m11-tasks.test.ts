import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const mobileDir = path.join(root, 'apps', 'mobile')
const readMobile = (relative: string): string => fs.readFileSync(path.join(mobileDir, relative), 'utf8')
const tasks = readMobile('components/tasks/TasksTab.uvue')
const issues = readMobile('components/tasks/IssuesEvidenceTab.uvue')
const picker = readMobile('components/ui/TaskPickerSheet.uvue')
const stepper = readMobile('components/ui/ProgressStepper.uvue')

describe('M11 任务、问题与证据', () => {
	it('任务列表/树为紧凑整行点击，含搜索、状态筛选、列表/树分段与层级引导', () => {
		expect(tasks).toContain('<FilterChip')
		expect(tasks).toContain('viewOptions')
		expect(tasks).toContain('@click="openDetail(row.task.id)"')
		expect(tasks).not.toContain('label="查看详情"')
		expect(tasks).toContain('task-tree-guide')
		expect(tasks).toContain("indentStyle: indent > 0 ? 'margin-left: '")
		expect(tasks).toContain('<GlassIconButton')
		expect(tasks).toContain("'收起子任务' : '展开子任务'")
		expect(tasks).not.toContain('查看详情')
	})

	it('任务详情/编辑/进度在同一 Sheet 内步骤切换，保留冲突重载与草稿', () => {
		expect(tasks.match(/<GlassSheet/g)?.length).toBe(2)
		expect(tasks).toContain("formMode === ''")
		expect(tasks).toContain("formMode === 'edit'")
		expect(tasks).toContain('<ProgressStepper')
		expect(tasks).toContain('handleProgressChange')
		expect(tasks).toContain('重新加载最新详情')
		expect(tasks).toContain('expectedRevision: detail.value.task.revision')
		expect(tasks).toContain('makeIdempotencyKey()')
		expect(tasks).toContain('不会覆盖最新内容')
		expect(tasks).not.toContain('断言使用期望修订')
		expect(tasks).not.toContain('expectedRevision 参数')
		expect(stepper).toContain('progressPreview')
		expect(stepper).toContain('quickValues = [0, 25, 50, 75, 100]')
		expect(stepper).toContain('adjust(-step)')
		expect(stepper).toContain('adjust(step)')
	})

	it('原始 ID/修订收进技术详情，离线缓存时写入口禁用', () => {
		expect(tasks).toContain('showTech')
		expect(tasks).toContain('任务 ID：{{ detail.task.id }}')
		expect(tasks).toContain('当前修订：{{ detail.task.revision }}')
		expect(tasks).toContain('isReadOnlyCache()')
		expect(tasks).toContain('viewState.value === \'stale\' || viewState.value === \'offline\'')
		expect(tasks).toContain('v-if="canCreate"')
		expect(tasks).toContain('v-if="canUpdate || canProgress"')
	})

	it('新建问题通过 TaskPickerSheet 自动带出任务与修订，不手填 UUID/修订号', () => {
		expect(issues).toContain('<TaskPickerSheet')
		expect(issues).toContain('@select="handleTaskSelected"')
		expect(issues).toContain('selectedTaskRevision')
		expect(issues).toContain('expectedTaskRevision: selectedTaskRevision.value')
		expect(issues).not.toContain('placeholder="关联任务 ID"')
		expect(issues).not.toContain('任务当前修订号')
		expect(issues).not.toContain('newTaskRevision')
		expect(picker).toContain('loadTaskTreeData(8)')
		expect(picker).toContain('loadTaskListData({ search: query })')
		expect(picker).toContain('emit(\'select\', selectedId.value, selectedRevision.value, selectedTitle.value)')
	})

	it('证据按文本/链接/Git 分组，问题详情只读且无验证/关闭/删除入口', () => {
		for (const title of ['文本证据', '链接证据', 'Git 证据（只读）', '技术详情', '处理记录']) {
			expect(issues, title).toContain(title)
		}
		expect(issues).toContain('textEvidence')
		expect(issues).toContain('linkEvidence')
		expect(issues).toContain('gitItems')
		expect(issues).toContain('safeEvidenceText')
		expect(issues).not.toContain('验证通过')
		expect(issues).not.toContain('关闭问题')
		expect(issues).not.toContain('删除问题')
		expect(issues).not.toContain('人工验收')
		expect(issues).not.toContain('上传')
		expect(issues).not.toContain('下载')
	})

	it('任务与问题界面不使用 emoji 或外部 SVG', () => {
		const all = [tasks, issues, picker, stepper].join('\n')
		expect(all).not.toMatch(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u)
		for (const match of all.matchAll(/\/static\/icons\/([a-z0-9-]+\.svg)/g)) {
			expect(fs.existsSync(path.join(mobileDir, 'static', 'icons', match[1])), match[1]).toBe(true)
		}
		expect(all).not.toMatch(/<image[^>]+https?:/i)
	})
})
