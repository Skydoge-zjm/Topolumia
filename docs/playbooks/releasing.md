# 版本迭代与发布

## 管理本轮迭代

日常变更沿用短期任务分支和 PR。用 GitHub 里程碑列出本轮要交付的功能、需要修复的问题，以及必须完成的验收。进入候选版后，集中处理影响交付的缺陷，其余功能移到下一轮。较大的 PR 先用 Draft 组织验证，核对可安装的产物，再由维护者审阅合并。 [贡献指南](../../CONTRIBUTING.md#分支与合并)

版本号由 `package.json` 定义，`package-lock.json` 同步。用 `npm version <版本号> --no-git-tag-version` 在发版准备 PR 中更新两者。Git 标签使用 `v` 前缀，编译和验收始终使用标签对应的提交。

| 版本 | 什么时候用 |
| --- | --- |
| `0.1.0-rc.1` | 第一轮候选版。追加修复后用 `0.1.0-rc.2` 继续试装。 |
| `0.1.0` | 第一版公开正式发行。候选版通过验收后，用正式版本号构建并验收。 |
| `0.1.1` | 修复 `0.1.0` 的问题。优先把修复合入 `main`。 |
| `0.2.0` | 下一批面向用户的功能、兼容性或数据机制变化。在发布说明中交代升级影响。 |

`0.x` 表示项目仍在演进。已公开的版本与安装包保留原样，修正通过新版本交付。确需同时维护旧版本线时，从相应发布标签建立维护分支，移植已经合入 `main` 的修复。当前自动发版从 `main` 的提交建立版本，启用旧版本线时再扩展工作流。 [语义化版本](https://semver.org/lang/zh-CN/)

## PR 试装包

PR 的 CI 检查 Ubuntu 上的构建和浏览器行为，并在 Windows 上打包、静默安装、启动装好的应用。Windows 任务通过后，从同一次运行的 Artifacts 下载 `windows-x64-installer-<构建提交 SHA>`。压缩包包含品牌安装器、NSIS 更新内核、`latest.yml` 和 `SHA256SUMS.txt`。退出恢复和 XLSX 导出的验收证据位于 `desktop-acceptance`。 [CI](../../.github/workflows/ci.yml) · [Windows 打包任务](../../.github/workflows/desktop-package.yml)

仓库首次启用这套流程时，先让同一个 PR 跑通 `check` 和 `desktop / package`。维护者随后可在 `main` 的规则集中将这两个状态设为必需检查，并限制发布标签 `v*` 的更新和删除。使用仓库运行记录里显示的检查名称。 [分支规则](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets)

## 发候选版和正式版

1. 合并版本准备 PR，等该提交在 `main` 上的推送 CI 通过。维护者为该提交创建并推送对应标签。以首次候选版为例，从更新后的本地 `main` 执行下面的命令。

   ```sh
   git tag -a v0.1.0-rc.1 -m "Topolumia 0.1.0-rc.1"
   git push origin refs/tags/v0.1.0-rc.1
   ```

2. Release 工作流核对标签、版本和 `main` 上同一提交的 CI，同时检查源码导出和导出副本里的文档。它用同一个 Windows 任务生成、安装和测试安装包，并把校验后的安装器、更新内核、`latest.yml` 和 `SHA256SUMS.txt` 放入 GitHub Release 草稿。`-rc.N` 标为 Pre-release。 [Release 工作流](../../.github/workflows/release.yml)
3. 确认工作流成功，下载草稿中的安装器，核对文件名和 SHA-256。Windows 可用 `Get-FileHash -Algorithm SHA256` 读取安装器摘要。首次桌面发行验收交互安装、使用真实 Agent CLI 完成一轮会话，以及在隔离的旧项目副本上接管并下载附件。正式版发布前，用候选版生成的测试资料覆盖升级，检查项目、会话与草稿是否保留。后续发行按改动选择对应验收。 [备份与恢复](operations.md#备份)
4. 维护者在草稿中补上这轮能做什么、安装或升级步骤、已知限制和数据影响，核对下载附件后发布。GitHub 自动生成的 PR 清单放在说明之后。官网和 README 的正式下载入口指向已发布版本。 [自动生成发布说明](https://docs.github.com/en/repositories/releasing-projects-on-github/automatically-generated-release-notes)

工作流上传失败时，从原运行重跑失败任务，以复用通过验收的安装包。若草稿已经有产物，重试会核对其摘要并补传缺少的文件。发现已公开版本有问题时，用新的候选版或补丁版交付修复。 [Release 工作流](../../.github/workflows/release.yml)

## Windows 应用内更新

用户手动安装时下载外层 `setup.exe`。应用内更新使用完整的 `core-setup.exe`，由 `latest.yml` 提供版本和 SHA-512 摘要。两种安装方式共用原安装目录的登记信息。 [桌面开发](development.md#windows-桌面版)

通过 Release 工作流的 `WIN_CSC_LINK`、`WIN_CSC_KEY_PASSWORD` 传入 Windows 签名配置。构建使用该配置签署内核和外层安装器，并将发布者写入客户端的 `app-update.yml`。客户端应用更新前会校验下载包的摘要与发布者。未配置受信任发布者的构建可以检查、下载更新，并通过发布页手动覆盖安装。

当用户当前版本没有更新功能或受信任发布者信息时，先手动覆盖安装一版支持应用内安装的包。验收安装一份已签名的较低版本，再通过应用升级到已签名的较高版本。核对自选路径、快捷方式、草稿及科研数据，验证取消退出和保存失败均可继续工作。 [Windows 更新代码](../../desktop/updates.mjs) · [桌面测试](testing.md#浏览器与真实集成)
