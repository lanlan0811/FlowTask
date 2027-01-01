# 简程 FlowTask v2.7.15

本版本修正 DSH 插件版本声明：两个随包插件都不再声明 DSH 版本范围，安装与加载由 DSH 自行判定。

## 更新内容

- 删除 DSH Visualizer 清单中的 `engines.dsh`；FlowTask 头脑风暴与 DSH Visualizer 均不再声明 `engines.dsh` 或 `@deepseek-ai/dsh*` peerDependencies 版本范围。
- 插件选择页移除“DSH 兼容性”版本范围字段，改为显示“安装校验：由 DSH 安装时判定”。
- 插件详情页移除版本门槛文案，不再出现“需 DSH …”或“未声明范围”。
- 安装、更新、修复、头脑风暴配对和 DSH Visualizer 的只读执行可视化流程保持不变；安装器对第三方清单可能声明的版本范围仍保持通用兼容，但 FlowTask 随包插件不再产生这类声明。

## 验证

- 兼容契约测试断言两个 FlowTask DSH 插件均无 `engines.dsh` 与 DSH peer 版本范围。
- 插件选择页、详情页测试断言不再显示“DSH 兼容性”“未声明范围”或“需 DSH …”。
- 隔离 DSH 真实验收继续通过：两个插件可加载，DSH Visualizer 的 Session 列表、三视图、检查器和实时流归并不重复。
- 全仓类型检查、Lint、单元/组件测试、6 条 Electron E2E 和 Windows 安装包冒烟通过。

## 兼容与升级

- 根包、桌面应用、内部 `@flowtask/*`、两个 DSH 插件与锁文件同步到 2.7.15；Android 与 `@flowtask/mobile-contracts` 保持原有版本。
- 不新增 REST 业务接口、MCP 工具或移动端 API；MCP 仍为 8 个工具。
- 正式安装包、校验文件与发布附件由通过桌面 CI 的发布提交触发 Release workflow 构建；在 CI 与 Release 完成前不得把本说明当作已发布公告。
