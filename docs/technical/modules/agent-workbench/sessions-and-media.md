# 会话历史、事件流与媒体

跨域数据归属见 [存储架构](../../architecture/data-and-storage.md)，事件语义见 [Trace 适配](trace-adapters.md)。

## 历史检查点

[AgentHistoryStore](../../../../src/services/agents/agent-history-store.ts) 使用每项目 SQLite，将会话元信息、回合、Trace 和 conversationEvents 分记录保存，只更新变化记录。历史不接受 maxSessions，也不按置顶、归档或年龄自动删除。

初始化时恢复历史；会话摘要轮询复用已恢复的运行/历史对象，只为缺失身份读取完整历史，不重复反序列化全部消息。摘要响应不包含消息正文。

[sessionCheckpoint](../../../../src/services/agents/session-checkpoint.ts) 定义保存快照；[AgentSessionPersistence](../../../../src/services/agents/agent-session-persistence.ts) 调度周期检查点和结束落盘。持续 delta 不能无限推迟保存；失败通过 persistence 状态暴露并允许重试，不能让一次错误永久破坏保存队列。

Trace 的 maxEventsPerSession 只控制诊断快照数量，完整会话正文独立保留。启动任务按会话登记，MCP 绑定、driver 创建和启动的异步边界均检查关闭状态与运行实例；关闭/停机先阻止新任务，清理并等待尚未完成的启动，随后停止驱动、等待正在捕获的图像、标记未结束回合，再保存并关闭数据库。晚到的 driver 不得把已关闭的会话恢复为 ready。Agent 的 MCP token 只保存哈希和最小绑定信息，默认有效 8 小时；正常关闭会话或项目会立即撤销，后端异常重启会从账号库恢复未过期绑定，使仍存活的原生 Agent 进程不会因内存清空而收到 AUTH_REQUIRED。会话恢复仍会签发新的运行实例 token。

原生会话检查点保存 nativeDriver。继续、同步及关闭后的临时快照读取都校验该驱动身份；已有 OpenCode 历史缺少此字段时归 V1，不能因 CLI 升级而改用 V2。版本不符时保留本地历史并给出错误。

## SSE 与恢复

[streams.ts](../../../../src/http/streams.ts) 处理当前授权和背压。超过有界队列时断开，通过 cursor 和 HTTP 持久化快照补回；不能无限积压输出。

前端合并要保留较新状态和补回的旧正文，不把绝对文本当增量。切换会话、刷新和继续操作不能让上半段对话消失。

手动新建和发送首条消息共用会话创建请求。手动弹窗在同一次提交重试时沿用创建标识，取消后再次新建使用新标识。发送首条消息的创建标识随草稿保留，可在刷新后重试。首条消息用稳定标识交给会话发送队列，提交失败可以沿用原标识重试。桌面将草稿与待确认的提交按账号、项目和会话保存在客户端资料中，随应用退出一起完成写入。 [会话重试回归](../../../../frontend/e2e/react-smoke.spec.ts) · [桌面回归](../../../../frontend/e2e/desktop-lifecycle.spec.ts)

conversationEvents 与 Trace 按回合、执行方、内容身份建立更新索引，流式片段不逐次扫描完整历史。消息和删除标记仍完整保留；不可变快照分支各自校验索引，不共享错误的位置。共享 JSONL 传输按 stdin 背压顺序发送，写入失败统一拒绝待处理请求并清理子进程，不能以未捕获的流错误结束工作台。

OpenCode 2 的实时 /api/event 是非重放事件流。断线后先使用会话持久日志的 after 游标补回事件，再以完整分页消息修复最终正文、工具和用量。消息分页使用服务端游标，后续页不重复提交排序条件。Prompt 元数据保留 Topolumia 回合身份；停止先取消尚未投递的原生 inbox 项，再中断当前执行，失败时关闭所拥有的运行进程。

上下文窗口占用随 usage.updated 更新并进入会话快照。Codex 使用最近调用的 totalTokens 和原生窗口上限。Claude Code 使用最近主 Agent 响应的输入 Token，含缓存读写，并用同一模型的 contextWindow 作上限。OpenCode 2 使用最近模型步骤的用量及对应模型的窗口上限。只含会话累计量的事件保留已测得的占用。重写上下文的命令完成后等待新用量。 [用量模型](../../../../src/domain/agents/agent-usage.ts)

## 交互问答

问答使用 question.requested 和 question.resolved，借用现有会话 SSE 与历史保存。用户通过项目会话权限提交回答或略过。网关校验题目和选项，按请求标识防止重复提交，保留处理结果。标为保密的回答只传给原生进程，问答卡历史不保存回答值。

Codex 将 App Server 的 item/tool/requestUserInput 映射为表单。带 questions 的异步消息在原回合可运行时通过 turn/steer 回答，原回合已经结束时在同一会话开启后续回合。Claude Code 从 can_use_tool 的 AskUserQuestion 请求读取题目，通过 updatedInput.answers 返回。OpenCode 2 识别 form.created 中的文本和选择字段，通过 session.form.reply 或 cancel 回传，断线重连时从原生表单列表补回未完成题目。 [问答合同](../../../../src/domain/agents/agent-question.ts) · [会话网关](../../../../src/services/agents/agent-session-gateway.ts)

## 会话图像

[AgentAttachmentStore](../../../../src/services/agents/agent-attachment-service.ts) 将上传图片保存到会话专属目录，验证真实类型、可解码性、单图大小、数量与解码像素，并生成实际 WebP 缩略图。界面缩小原图不算生成缩略图。

未发送草稿可以删除；被回合或队列引用的媒体不能误删。过期清理先查引用，不能仅按年龄决定。发送原生 Agent 的仍是原始图像，适配方式见 [prompt-images](../../../../src/adapters/agents/shared/prompt-images.ts)。

imageView 输出按稳定调用身份捕获原件；源文件删除或覆盖不改变历史快照，事件重放复用已有图像。字节不进入事件正文或默认 MCP 上下文。

媒体请求与 ETag/304 均先鉴权。科研资产与会话图片不同；需要成为科研成果时通过领域资产绑定处理，而非直接复用磁盘路径。

## 验证

[history-store.test.ts](../../../../tests/agents/sessions/history-store.test.ts) 验证历史容量与恢复；[reliability.test.ts](../../../../tests/agents/sessions/reliability.test.ts) 验证连续保存、撤权、缩略图、源文件消失与草稿引用；[agent-image-input.spec.ts](../../../../frontend/e2e/agent-image-input.spec.ts) 验证用户附件入口。

[startup-races.test.ts](../../../../tests/agents/sessions/startup-races.test.ts) 覆盖延迟创建/启动期间的关闭与停机；[jsonl-process-cleanup.test.ts](../../../../tests/agents/protocol/jsonl-process-cleanup.test.ts) 覆盖写入退出、背压顺序及 Windows 子进程树清理。
