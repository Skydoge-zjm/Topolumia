# 按改动范围选择验证

验证目标是证明受影响的行为与边界。选择最小充分集合；发现失败或新风险后再扩大，不机械重复全套测试。

## 常用命令

从源码根执行，使用根 package.json；frontend 没有独立 package.json。

```powershell
# 编辑器等前端逻辑
npm run test:frontend -- frontend/src/features/topology/details/ContentBlockEditor.spec.tsx

# 后端先转译，再只运行相关文件
npm run build:backend
node --test dist/tests/research/object-consistency.test.js

# 类型和 lint；后端生产源码全量 strict
npm run typecheck
npm run lint

# 浏览器用例前需有当前后端和前端产物
npm run build
npm run test:e2e -- research-edit-integrity.spec.ts

# 文档任务
npm run docs:check
```

上述是选择示例，不要求每次顺序执行全部命令。npm test 会重新构建并运行全部后端测试；定向调试不必反复用它。

## 风险与入口

| 改动 | 优先验证 |
| --- | --- |
| 纯文案、间距、图标 | 对应页面浏览器检查，必要时构建；无需新建重复逻辑测试 |
| 编辑、序列化、payload | 往返编辑与未修改字段保留；[编辑器测试](../../frontend/src/features/topology/details/ContentBlockEditor.spec.tsx) |
| 科研提交、关系、删除 | [对象一致性](../../tests/research/object-consistency.test.ts)、[接口合同](../../tests/research/interface/protocol.test.ts) |
| 权限、审批、撤权 | [审批边界](../../tests/agents/sessions/approval-authority.test.ts)、[可靠性](../../tests/agents/sessions/reliability.test.ts) |
| 原生事件或恢复 | 对应 provider 测试，加 [统一 Trace](../../tests/agents/protocol/native-trace-alignment.test.ts) 或 [前端合并](../../frontend/src/features/agents/conversation/model/agentSession.spec.ts) |
| 历史保存、图片 | [历史存储](../../tests/agents/sessions/history-store.test.ts)、可靠性中的检查点与媒体场景 |
| 表格解析、文件处理 | [导入器](../../tests/research/table-importers.test.ts)，涉及显示再跑 [真实文件浏览器用例](../../frontend/e2e/research-table-import.spec.ts) |
| 笔记与实验 run、材料关联 | [实验记录](../../tests/research/experiment-records.test.ts)、[Schema 预算](../../tests/research/interface/schema-output.test.ts)、[笔记与多 run 浏览器流程](../../frontend/e2e/experiment-records.spec.ts) |
| 多 run 曲线交互 | [ExperimentPlots.spec.tsx](../../frontend/src/features/experiments/ExperimentPlots.spec.tsx)，涉及布局再检查上述浏览器流程的桌面和手机截图 |
| 环境梗概 | [research-environment-context](../../tests/environments/research-environment-context.test.ts)，不默认探测所有真实环境 |
| 发布筛选 | `npm run test:release`；需要真实导出再运行 `npm run release:source` |

## 浏览器与真实集成

[Playwright 配置](../../frontend/playwright.config.ts) 不会自动启动统一 webServer；浏览器用例应在自身准备阶段启动隔离服务并使用返回的 URL。不要依赖某个残留的本机端口或把外部运行中的服务当作当前源码的测试对象。

程序化回归使用临时状态目录。服务从测试夹具定位账号库、项目存储和 Runner 文件。重启实例或清理目录前等待 `app.close()` 完成，使用 `startSmokeApp()` 的用例可通过 `stopSmokeApp()` 同时关闭服务并清理根目录。 [服务进程回归](../../tests/platform/service-process.test.ts)

Windows x64 在完成构建后运行 `npm run test:e2e -- desktop-lifecycle.spec.ts`。用例覆盖取消退出后继续编辑、重启并换端口后恢复 Agent 草稿和桌面偏好，以及首次注册到从界面导入 CSV、预览并下载 XLSX。设置 `TOPOLUMIA_E2E_DESKTOP_EXE` 为打包后 `Topolumia.exe` 的绝对路径即可测试打包版。 [桌面回归](../../frontend/e2e/desktop-lifecycle.spec.ts)

Windows 更新状态与渠道可用 `node --test scripts/desktop/updates.test.mjs` 验证。发布验收用两个已签名版本测试实际下载、重启及覆盖安装。 [发布与更新](releasing.md#windows-应用内更新)

真实模型、SSH、TeX 编译、Python 与实验 provider 测试有外部条件，按需运行并记录跳过或不可用。真实模型任务的质量要检查候选正文、图表证据和失败重试，不能仅看 HTTP 200 或候选数量。

MLflow 真实服务集成使用 package.json 中 setup:experiment-test-env 与 test:experiment-integration；测试启动隔离的本机 MLflow 服务，验证读取、持久化导入及服务断开后的记录再读。其 Python 依赖不是普通回归测试前提。

归档原生文件的集成测试使用 [官方写入器生成的离线合成记录](../../scripts/testing/generate-native-records.py)，不访问 W&B 账号或训练服务。先在专用 Python 环境安装 `requirements/experiment-record-readers.txt`，然后执行：

```powershell
$env:TOPOLUMIA_RECORD_TEST_PYTHON = (Resolve-Path .venv-records/Scripts/python.exe).Path
npm run test:experiment-records-integration
```

[原生记录集成](../../tests/research/experiment-records.integration.ts) 覆盖失败且无指标的 run、W&B 分片记录、TensorBoard 标量、原件保留以及丢失派生索引后的重建。此项需要可用的读取器依赖，不计入无需 Python 的普通后端回归。

## 实验大数据性能

[诊断脚本](../../scripts/diagnostics/benchmark-experiment-performance.mjs) 在临时目录和内存数据库生成合成记录，测量 60 run × 2000 step × 4 指标的导入、绘图、单列与批量范围读取，以及 15 万点长曲线和不同步长的前端数组构建。先完成后端构建，在没有其他构建或测试竞争资源时执行：

```powershell
node scripts/diagnostics/benchmark-experiment-performance.mjs runtime/experiment-performance.json
```

同时看总耗时与主事件循环延迟；后台线程首次启动可能增加导入总耗时，不能只据此判断交互响应。缓存热读与冷线程分别测量，不能混为同一基线。缓存计费体积与数组槽数也不等于实际堆内存。脚本仅清理自己创建的临时目录，不读取真实实验。

浏览器验证使用 [大数据用例](../../frontend/e2e/experiment-performance.spec.ts)，构建完成后执行 `npm run test:e2e -- experiment-performance.spec.ts`。它自建隔离服务，记录打开耗时和浏览器长任务，并断言画布生命周期、真实曲线路径、缩放恢复、请求数量、虚拟行及完整分页复制。时间记录用于同机复测，不使用容易受机器负载影响的固定毫秒阈值代替正确性检查。

## 实验生态记录调研

扩展来源、数据类型或[持续接收](../technical/modules/experiments-and-sources/README.md#持续接收)前，按[诊断脚本说明](../../scripts/diagnostics/experiment-ecosystem/README.md)建立独立 venv，安装[研究依赖](../../requirements/experiment-ecosystem-research.txt)，使用新的空目录运行 probe 和 analyze。脚本生成合成记录，不使用真实研究材料或云端账号；输出原生文件、完整事件、API 结果、附件、增量时序、现有读取器对照及 SHA-256 清单。

必须区分 API 调用完成、原生记录存在、适配器能规范化、数据已保存和界面能呈现。检查源端 commit/flush、低频与高频、同一步多次观察、自定义轴、数值类型、附件依赖、表格替换/增量、半条记录、重启/purge、文件覆盖及异常退出。诊断方法和当前缺口归实验模块，不把某次通过数或时间测量固化为兼容保证。

这些脚本是 SDK 行为研究，不能代替未来接收端的断网、持久确认、重放、权限、附件完整性和快照再读验收。云端、完整框架 autolog、DDP/shared、多机及跨版本/跨平台能力仅在实际执行后记录结果。

## GitHub Actions

[CI](../../.github/workflows/ci.yml) 在 main 推送和拉取请求时使用 Ubuntu 和[版本文件](../../.node-version)指定的 Node.js 26，检查安装、文档链接、类型、lint、前端测试、构建与后端回归，并在 Chromium 验证项目接管、会话重试、总览和原生配置。[Windows 打包任务](../../.github/workflows/desktop-package.yml) 静默安装 NSIS 包，针对装好的程序验证退出、草稿恢复和 XLSX 下载。验收通过后可从任务产物下载安装包和校验值。同一分支、同一环境的新提交会取消旧任务。

需要在 Windows 上重复通用检查时，在 Actions 的 Run workflow 中选择 Windows。勾选 `Verify the source archive and audit dependencies` 可额外检查源码导出和依赖公告。安装包的发布步骤见[版本发布](releasing.md)。

后端回归里的 SSH 使用本机临时服务和合成密钥，原生 Agent 使用协议 fixture；这些测试不需要真实模型账号或远程科研服务器。测试路径应按实际文件系统解析，关闭拥有的数据库与异步资源后才能删除临时目录。

## 结果表述

科研 MCP 的真实客户端对照使用独立合成项目，运行方式、评分和 token 口径见[原生 Agent 评测](mcp-agent-evaluation.md)。

区分类型检查、构建、逻辑测试、浏览器行为与真实科研质量。后端[检查配置](../../tsconfig.backend.check.json)以 strict 覆盖全部 src/**/*.ts，包含 noImplicitAny、noImplicitThis 与严格空值检查，不按目录排除生产模块。build:backend 先执行该检查，再用[转译配置](../../tsconfig.backend.json)生成源码、测试、fixture 和脚本产物；测试与脚本本身不属于生产源码 strict 的验收范围。CI 同样执行全量后端 typecheck。

通过的定向检查无需无理由反复运行。验证记录写范围与结果，不把过往通过数固化进长期文档。浏览器测试的手动截图、性能记录和生成材料通过[产物路径入口](../../frontend/e2e/support/runtime-artifacts.ts)写入仓库根 runtime，路径不依赖启动目录；完成审阅后清理。


## 实验持续接收验证

构建后运行 `node --test dist/tests/research/record-ingestion.test.js`；队列不需要外部 SDK，执行 `python scripts/testing/test-experiment-collector.py`。原生静态集成使用 `TOPOLUMIA_RECORD_TEST_PYTHON` 指向安装了读取依赖的独立解释器，执行已有 experiment-records.integration.js。

远程验证器 `node scripts/integration/verify-record-ingestion-wsl.mjs /tmp/topolumia-ingestion.任务目录` 要求该任务目录含 venv/bin 的采集器与 W&B/TensorBoard SDK，以及 simulate.py（来自 scripts/integration/simulate-record-server.py）。它创建隔离的工作台项目、凭据与 SSH 反向隧道，检查训练中增长、后端重启、离线队列、附件、自定义轴、TensorBoard restart 和快照。仅使用合成数据；目录、进程和输出需归属于本任务。离线主机可由工作台下载目标平台 wheel 后通过 SCP 安装，不污染已有环境。

性能单独执行 `node scripts/diagnostics/benchmark-record-ingestion.mjs 120000` 和已有 experiment-performance.spec.ts；不要与构建并行争抢资源。后者包含 80 run、12 指标、38.4 万点的静态归档、离屏画布、缩放、精确页与完整复制。实时浏览器验收另检查追加使用同一图表实例、保留图例与缩放，准确数据固定快照后读取。
