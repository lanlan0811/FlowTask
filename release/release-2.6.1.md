# 简程 FlowTask v2.6.1

本次是 v2.6.0 的独立代码审计补正版本：不扩大功能范围，不改数据库 schema、REST/MCP 合同或 8 个 MCP 工具，E2E 门禁仍为恰好 5 条用户旅程。

## 审计补正

- **补齐 E2E 迁移的真实下层覆盖**：新增 13 个 renderer 测试文件（jsdom + React Testing Library），覆盖外观保存失败回滚、模糊滑杆单次提交、更新弹窗全状态、风暴筛选弹层、整条删除确认、门禁策略对话框、DSH 页状态、模板应用、日志 URL 筛选与键盘焦点、窗口隐藏卸载壁纸、侧栏实时计数、剪贴板错误回退等；迁移台账逐项改为真实存在的测试文件或审计项，清除了不存在的 renderer 测试引用。
- **补齐可复跑的非功能审计**：新增 `scripts/acceptance-v261/` 的 layout / contrast / performance / island 四个真实 Electron 审计。布局覆盖 1180×720、1366×705、1440×920 的 11 个页面与新建任务弹层；对比度覆盖真实高清壁纸与最坏纯黑/纯白壁纸、浅深六配色、blur 0/16/32 与毛玻璃开/关的 720 个像素样本；性能审计以 CDP 采样 20 秒主线程与 JS heap；发现并修复了 1180×720 日志页操作列越界与 v2.6.0 对比度脚本错误的 RGB 像素步长。
- **修复液态玻璃孤岛泄漏**：v2.6.0 的新液态卡片/按钮/输入/阴影规则不再命中共享头脑风暴工作台的 `.ft-appearance-island`；实色画布保持既有外观、几何，主界面液态增强仍生效。
- **E2E 真实性与稳定性**：journey 1 全程断言侧栏任务计数并在刷新后校验真实数据；journey 5 真正启动第二个 Electron 进程（经单实例锁唤出隐藏窗口），不再 `app.emit('second-instance')` 模拟；放宽并修正了壁纸加载/坏库失败的超时断言。
- **开机自启动读取失败明确报错**：`autostart.get` 不再把读取异常伪装成 `enabled:false`；设置页显示失败原因与“重试”，保存中禁用控件，失败不假开。启动时 `initialize()` 仍容错不阻断应用启动。
- **软删除读路径收口**：`brainstorm.similarGroups` 在已删除风暴上经 IPC 与 DSH 画布桥同样返回 `NOT_FOUND`，正常风暴的相似分组不变。

## 验收

- 全量 Vitest：**96 个测试文件通过 / 3 个既有 live 文件按设计跳过；537 项通过 / 3 项跳过**；lint、typecheck、build、`npm audit --omit=dev --audit-level=high`（0 vulnerabilities）通过。
- `npm run test:e2e:budget`：5 个真实 Electron 测试 / 5 个文件；完整 E2E 连续两次 **5/5 通过**。
- 非功能审计：layout 36 检查点 0 失败；contrast 720 样本 0 失败（正文最小 4.64:1、控件文字 6.51:1、焦点环 8.18:1）；performance 主线程占比 0.68%、JS heap 20 秒 +89 KB、运行中液态动画仅 transform，0 违规；island 审计 0 失败。
- 完整命令输出、截图/报告位置、CI 与 Release 资产核验记录见 `docs/v2.6.1-acceptance.md`。
