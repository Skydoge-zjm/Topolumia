# 前端状态与事件流

## 责任划分

[App.tsx](../../../frontend/src/app/App.tsx) 负责身份、项目上下文与按路由懒加载。领域数据通过查询缓存读取；界面局部展开、草稿和滚动状态留在对应组件或 Hook，不把整份会话塞入全局 UI Store。

[shared/lib/api.ts](../../../frontend/src/shared/lib/api.ts) 统一请求与项目绑定。工作区项目在标签页会话存储中固定，首次打开时从最近选择的项目初始化。同源其他标签页切换项目不会改变本标签页的请求范围；当前标签页主动切换才会更新范围。跨项目查询键必须包含项目身份；项目切换不能复用其他项目的结果。

## 网页与桌面外壳

前端入口按运行环境装配网页或桌面外壳。两个外壳分别组织顶部操作与登录布局，共用工作台侧栏、登录表单、业务路由、项目上下文和会话事件合并。桌面顶栏的前进和后退使用页面历史，并复用未保存编辑的离开确认。桌面主题向共用组件提供表面、控件和选中项颜色。关闭窗口时保留页面实例和当前会话，恢复窗口时继续显示进度与审批。 [网页外壳](../../../frontend/src/app/shells/WebShell.tsx) · [桌面外壳](../../../frontend/src/app/shells/DesktopShell.tsx) · [界面约定](../../../DESIGN.md#客户端外壳)

桌面主进程使用 Electron `safeStorage` 将记住的账号密码加密保存在桌面配置目录的独立文件中。读写限于本机服务登录页的主窗口和主框架，保存与清除依次执行。凭据随桌面配置保留，可在本机服务换端口后读取。 [凭据存储](../../../desktop/remembered-login.mjs) · [桌面主进程](../../../desktop/main.mjs)

侧栏齿轮进入外观与语言。项目列表入口只显示应用设置，工作台入口另显示当前项目的工作区、Agent 配置、科研环境和数据接入。各类别对应独立路由，共用分类栏。目录在工作区编辑，实验记录的配置入口直达数据接入。 [设置布局](../../../frontend/src/features/settings/SettingsLayout.tsx)

研究总览按项目读取 `/api/research-overview`，汇集正式拓扑、待审候选、会话、记录和历程摘要。项目目标保存在项目数据库，并随研究上下文提供给 Agent。目标编辑提交时核对读到的原值。会话页按链接中的 ID 读取详情，确认目标后保存选中会话、定位消息或审批，再清除链接参数。侧栏列表独立刷新。 [总览组件](../../../frontend/src/features/overview/OverviewPage.tsx) · [总览聚合](../../../src/services/research/research-overview.ts)

界面语言切换立即生效。页面通过同一接口读写语言和布局偏好。网页使用当前站点的本地存储。桌面主进程将偏好和 Agent 草稿保存在 Electron 用户资料，渲染进程在加载工作台前读取，服务重启更换回环端口时继续使用同一份数据。外观支持跟随系统、浅色和深色。托盘和桌面设置共用外观文件，前端平台模块统一读取并订阅外观，页面主题、首次引导和外观设置从同一状态更新。 [前端偏好接口](../../../frontend/src/shared/platform/preferences.ts) · [桌面偏好存储](../../../desktop/preferences.mjs) · [外观状态](../../../frontend/src/shared/platform/appearance.ts)

Windows x64 版使用 Electron 和 NSIS 安装包。主窗口先加载安装包内的开屏页，同时由主进程启动随包提供的 Node.js 服务。收到就绪地址后立即切换到回环 HTTP 工作台。开屏页的重试接口只接受该主窗口内本地开屏页的调用。主进程管理托盘、外观偏好和服务退出，后端保存科研数据与会话历史。 [桌面主进程](../../../desktop/main.mjs) · [开屏页](../../../desktop/boot.html) · [打包入口](../../../scripts/desktop/windows.mjs) · [服务和运行器的启动与退出](agent-integration.md#服务和运行器的启动与退出)

首次账号建立后，桌面按账号保存引导进度。引导调用本机 Agent 探测，选择跳过后可立即关联工作目录。项目准备复用工作区绑定和 Agent 配置。可选示例通过项目数据库事务写入，使用标准科研对象和待审候选。上手清单读取当前项目的拓扑、会话与审阅状态，关闭和完成状态随桌面偏好保存。 [首次引导](../../../frontend/src/features/onboarding/OnboardingWizard.tsx) · [示例写入](../../../src/services/research/onboarding-examples.ts)

项目目录表单通过平台接口选择目录。Electron 主进程核对请求来自工作台主窗口，且页面地址属于它实际启动的本机项目服务时，打开系统目录对话框。其他服务目录和 SSH 目录使用工作台内的目录浏览器。选中的路径统一交给项目服务验证。 [平台接口](../../../frontend/src/shared/platform/desktop.ts) · [项目工作区表单](../../../frontend/src/features/projects/ProjectWorkspaceFields.tsx)

科研历程与纪要视图、筛选条件及分页位置保存在路由查询参数中，从详情返回时恢复原列表状态。历史和纪要搜索输入即时更新地址栏，查询在短暂静默后才提交，减少连续输入触发的重复请求。 [研究记录页面](../../../frontend/src/features/research/records/ResearchRecordsPage.tsx) · [科研历程面板](../../../frontend/src/features/research/history/ResearchHistoryPanel.tsx)

## 页面加载

导航与页面外壳先挂载，项目上下文、路由模块和业务数据分别提供等待反馈。路由的 Suspense 与 [PageBoundary](../../../frontend/src/shared/layout/PageBoundary.tsx) 放在正文区域内，页面模块等待或失败都不卸载导航和账号区域。

[LoadingSkeleton](../../../frontend/src/shared/ui/LoadingSkeleton.tsx) 提供布局占位与可访问的忙碌状态，默认等待 150 ms 后显现；减少动态效果时保留占位并关闭脉冲。页面只在缺少目标数据的初次读取时显示骨架，同一查询后台刷新继续显示缓存内容。列表、会话详情、材料和实验结果分别读取，已完成的区域不等待其他区域；Agent 回复仍使用原有 SSE。

会话标题可以先使用列表中的真实摘要，历史区域通过 aria-busy 单独表示是否就绪。详情加载完成前禁用输入与模型设置；切换会话不复用上一会话正文。科研对象和记录修订也按独立查询键读取，修订等待时不在新版本标识下显示旧正文。

模块加载失败最多自动重载一次，仍失败则保留错误和手动重载入口。PageReady 必须放在路由 Suspense 内容内部，在模块成功提交后清除重试标记，不能让等待占位提前清除标记。开发环境中，失败页面在成功热更新后重新载入；错误原因仅在开发环境显示，便于诊断失败的模块。

界面示例使用合成数据：[会话历史加载](../../assets/frontend-loading/agent-history.png)、[窄屏配置加载](../../assets/frontend-loading/configuration-mobile.png)。

## 会话

原生协议先在后端归一化。前端 [agentSession.ts](../../../frontend/src/features/agents/conversation/model/agentSession.ts) 合并 HTTP 快照和 SSE；[conversationProjector.ts](../../../frontend/src/features/agents/conversation/model/conversationProjector.ts) 组织可显示内容。

正文、消息 ID、工具调用 ID 和回合 ID 是合并依据。绝对快照不能被再次当作文本增量追加；较旧 HTTP 响应不能覆盖较新队列、权限和保存状态，同时要能补回缺失旧正文。

Trace 保存有界结果快照，完整 conversationEvents 独立保留。展示折叠不是删除历史，也不应重新组合出供应商本来分开的多次思考。

[useAgentSubmission](../../../frontend/src/features/agents/conversation/useAgentSubmission.ts) 管发送、outbox、失败与排队；视口和消息导航分别有 Hook，避免页面组件承担所有状态。

## 科研修改与翻译

写请求携带观察到的对象版本；409 显式显示并提供载入最新内容，不能用新版本自动重试破坏性操作。审批提交后重新获取当前权限和候选状态。

编辑组件通过 [useUnsavedChanges](../../../frontend/src/shared/ui/useUnsavedChanges.ts) 登记未保存状态。应用的 Hash Data Router 使用单一 [UnsavedNavigationGuard](../../../frontend/src/app/UnsavedNavigationGuard.tsx) 处理站内链接、程序导航和前进后退。取消时保留编辑器和草稿，确认时继续当次导航。浏览器刷新、关闭和离站通过 `beforeunload` 请求系统确认。桌面 Agent 草稿在站内导航时继续保存，退出保护由桌面生命周期接管。

页面内放弃草稿与配置重新载入使用 [ConfirmHost](../../../frontend/src/shared/ui/ConfirmHost.tsx) 显示确认。确认请求绑定到当前操作，重叠请求取消后发起的一项。编辑器负责草稿正文和保存结果。

科研正文、文件名、候选原因保留原文，渲染边界使用 translate=no；按钮与提示通过显式中英文文案。内容组件自身承担保护，不能依赖特定父页面。

## 节点组视图

[组投影](../modules/node-groups/topology-projection.md) 保留稳定组入口、共享成员与可还原的边来源。组核心、成员、角色、主边和关系是服务器领域状态；收起、聚焦、筛选、位置与滚动是按用户/项目隔离的浏览状态。搜索临时揭示路径不提交组修改。

布局元素保留类型化对象引用，投影边保留原始关系与端点；不得把前端生成的代理 ID 用于科研写入。组页、节点页和候选预览复用相同正文能力，提交后按真实影响失效缓存，不把全图及成员全文放进 UI Store。

## 负载与交互

SSE 处理背压，超过有界缓冲后断开并由持久化与 cursor 恢复；前端不能假设连接永不丢失。候选关联使用增量更新及 ETag，避免每个字符触发整份历史扫描。

ELK 使用自身 Worker 协议，在后台布局；搜索防抖，正常更新保留已有节点位置与 pan，显式重置才重新布局。

共用 [SelectMenu](../../../frontend/src/shared/ui/SelectMenu.tsx) 封装 Radix Select 的浮层、选值和键盘操作。组件内部处理表示「全部」的空字符串选项，业务回调仍接收原值。样式以 `foundation` 提供主题变量与基础规则，`primitives` 提供按钮和下拉样式，页面 CSS 与 CSS Modules 定义局部布局。 [控件样式](../../../frontend/src/shared/styles/controls.css)

## 标题与页面展示

界面遵循根目录 [DESIGN.md](../../../DESIGN.md)。页面、区块与弹窗只提供单一主标题，不设置英文或数字眉标，不在标题下解释功能和实现机制。共享 PageHeader 与 ResearchDialog 不接收说明副标题；研究正文、摘要、身份、版本和时间在内容字段中展示，错误、状态与操作影响单独反馈。

全局不限制桌面最小宽度。手机导航在自身容器内横向滚动，表格和科研画布限制在各自容器中，登录和普通表单适应视口。界面字号收敛为 12、14、16、24px，数学与导入研究内容保留其必要排版。

项目协作页只展示真实成员、状态、更新时间与接口允许查看的权限；只有具有成员管理权限时才读取待处理邀请。未提供对应行为的邀请、账号创建及权限编辑占位控件不出现在页面中。

科研历程使用紧凑行列表：操作方、行为、时间与结果在首行，对象、原因、提议版本和不同的发起方在次行；窄屏允许必要换行。长内容仅在列表中截断，不改变详情与归因数据。纪要条目使用短日期区与单行正文预览，避免大块留白和重复角色脚注。

验证入口：[agentSession.spec.ts](../../../frontend/src/features/agents/conversation/model/agentSession.spec.ts)、[ContentBlockEditor.spec.tsx](../../../frontend/src/features/topology/details/ContentBlockEditor.spec.tsx)、[reliability.spec.ts](../../../frontend/e2e/reliability.spec.ts)。
