# @flowtask/mobile-contracts

FlowTask Mobile `/mobile/v1` 的唯一契约来源。包内只有纯 TypeScript 类型、常量、DTO 投影、零依赖运行时校验器和 JSON 正反样例；不导入 Node 内建模块、Electron、Core、数据库或任何第三方运行时依赖。

## 内容

- `src/index.ts`：DTO 类型、API 版本/路径、错误码与 HTTP 状态、能力目录、事件映射、分页/幂等/修订语义、端点契约目录、全部运行时校验器和 `MOBILE_CONTRACT_VALIDATORS` 映射。
- `samples/v1/positive.json` 与 `negative.json`：桌面 Gateway 与 Android 客户端共同消费的共享样例；负例覆盖未知字段、越界、重复能力、缺失修订/幂等语义及禁止透传的内部字段。
- `test/contracts.test.ts`：使用共享样例校验契约包，并验证每个端点、能力、错误码以及镜像文件漂移。

## 使用

```ts
import {
  MOBILE_API_VERSION,
  validateMobileCreateTaskRequest,
  validateMobileTaskDetail
} from '@flowtask/mobile-contracts'

const parsed = validateMobileTaskDetail(value)
if (!parsed.ok) {
  // parsed.issues 只包含路径、稳定错误码和固定文案，不回显被拒绝的值。
}
```

桌面 Gateway 通过 npm workspace 直接依赖本包。uni-app x 工程内不解析 npm 工作区：`apps/mobile/contracts/mobile-contracts.ts` 是本文件 `src/index.ts` 的逐字节镜像，只由同步脚本生成，禁止手工编辑。手机端业务代码从镜像导入相同的常量和校验器。

## 维护

```powershell
npm run sync:mobile-contracts   # 从本包同步镜像到 apps/mobile/contracts
npm run typecheck:mobile-contracts
npm run check:mobile-contracts  # 镜像、文档、样例、白名单与禁用域漂移检查
```

修改契约时必须同时更新：`src/index.ts`、镜像（运行同步脚本）、共享样例、`docs/mobile/api.md` 与必要的契约测试。`check:mobile-contracts` 会拒绝镜像或文档不一致。完整契约语义见 [docs/mobile/api.md](../../docs/mobile/api.md)。
