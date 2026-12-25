# 配置、部署与备份

当前支持本机运行，以及单服务器上的远程浏览器和 Electron 客户端。服务器仍默认监听回环地址，公网入口可以由 TLS 反向代理提供。服务端 Agent 使用服务器工作区和已安装的 Agent CLI。Electron 还支持通过本机系统 OpenSSH 连接只开放 SSH 的服务器，用户无需手动维护端口转发终端。

## 运行与配置

账号、登录、全局配置和服务管理的项目数据默认位于用户主目录的 `~/.topolumia/`。全局配置文件为 `topolumia.config.json`。`TOPOLUMIA_CONFIG` 可以指定配置文件，后端入口的 `--state-dir` 可以指定实例状态目录。 [开发指南](development.md) · [配置样例](../../config/topolumia.config.example.json)

同一状态目录、项目数据根或账号数据库由一个服务进程持有。服务启动时检查写入锁。已有进程使用该目录时，后启动的服务会收到 `SERVICE_STATE_IN_USE`。

## 服务器与远程客户端

为服务创建专属 Linux 系统用户和持久化 HOME，将源码或发布构建安装到服务用户有权读取的程序目录。服务数据、项目数据和工作区位于该账号可写的独立位置。安装 Node.js [支持版本](../../.node-version)，在发布目录执行 `npm ci --omit=dev`、`npm run build` 和 `npm start`。不要把项目数据目录用于代码部署或清理。

服务保持回环监听。在 `~/.topolumia/topolumia.config.json` 配置独立项目和数据根，并设置 `collaboration.secureCookies` 为 `true`。TLS 证书由面向用户的反向代理管理。启动服务之前设置该选项，再访问域名完成首个管理员账号初始化。

Nginx 示例将整份同源工作台及 API 转发到本机服务。证书路径按服务器上的证书调整。

```nginx
server {
    listen 443 ssl;
    server_name research.example.org;

    ssl_certificate /etc/letsencrypt/live/research.example.org/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/research.example.org/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:5510;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header Connection "";
        proxy_buffering off;
        proxy_read_timeout 3600s;
        client_max_body_size 25m;
    }
}
```

客户端连接 `https://research.example.org`。浏览器和 Electron 都从该来源读取页面并调用 API，Agent 事件由 SSE 持续推送。Electron 可从登录页、账号菜单或托盘连接服务器，重启后恢复选定的服务器；返回本机模式会启动独立本地服务。

Electron 也支持 SSH 连接。可以使用本机 OpenSSH 配置别名，也可以直接填写 SSH 主机、SSH 端口和用户名，并选择 SSH Agent/默认密钥、密码或私钥文件认证。私钥文件可带口令。密码和私钥口令只在本次运行内存中使用，不写入桌面连接配置。Electron 启动系统 `ssh` 进程创建 `127.0.0.1` 回环转发，等待 `/api/health` 就绪后加载工作台，并在切换服务或退出时回收 SSH 进程。用户不需要手动执行或保持 `ssh -N -L` 终端。

本机 SSH 仍使用系统 OpenSSH、SSH Agent 和 `known_hosts`。首次连接的服务器主机密钥必须先经系统 OpenSSH 确认。服务器上的 Topolumia 服务应监听 `127.0.0.1`，并允许 SSH 本地端口转发。远程 HTTPS 模式需使用有效 HTTPS 证书。远程页面不获得本机工作目录选择、登录密码记忆或桌面更新 IPC。桌面连接资料按本机 Electron 用户资料保存。

本机 SSH 配置可以使用类似下面的内容，路径和地址按实际服务器调整。

```sshconfig
Host research-server
    HostName server.example.org
    User researcher
    IdentityFile ~/.ssh/id_ed25519
    IdentitiesOnly yes
```

使用配置别名时，可以先在系统终端验证 `ssh -o BatchMode=yes research-server true`。不使用别名时，在 Electron 里填写主机、SSH 端口和用户名并选择认证方式。首次使用的主机应先通过系统 OpenSSH 完成主机密钥确认。服务器部署与故障排查仍通过 `/api/health` 和服务日志进行。

浏览器和 Electron 分别保存登录会话，但都连接到同一服务。拥有项目权限的成员可从不同客户端访问同一项目数据。单台服务器只启动一个持有相同实例数据目录的服务进程。该部署方式不提供横向多实例写入协调。


后端同时服务前端构建，生产式本机运行使用 5510；5610 用于 Vite 开发。修改端口后同时检查代理 apiUrl，并重启受影响服务。

[静态资源服务](../../src/http/static.ts) 对可压缩文本协商 Brotli/gzip，按内容生成表示对应的 ETag，并支持条件 GET/HEAD。Vite assets 中带内容哈希的文件使用一年 immutable 缓存，HTML 和非哈希入口必须验证；内存缓存同时限制条数和字节体积。前端更新通过 HTML 引用的新哈希文件生效。

当前 [config.ts](../../src/config.ts) 仍有部分历史环境变量覆盖入口。排查配置不生效时检查进程是否带有覆盖，但用户常规配置采用文件，不继续扩展旧环境变量命名。

Agent 原生配置在各项目应用数据目录编辑与保存，使用配置页或 [配置模块](../technical/modules/agent-workbench/configuration.md) 的机制，不能替换为改用户主目录全局文件。

默认工作区和项目数据位置在创建页分别显示。修改默认工作区设置影响之后创建的默认工作区。已有项目在「设置」的「工作区」查看数据位置并更新目录绑定。 [存储架构](../technical/architecture/data-and-storage.md)

## 健康检查与排障

访问 /api/health 检查后端；同时确认页面实际来自构建版还是 Vite。排查前确定进程 PID、端口、工作目录与配置来源，避免把旧 dist 或另一个服务误认为当前实现。

浏览器登录默认 8 小时并采用活跃续期；如果长时间没有请求，过期后需要重新登录。可在用户配置的 collaboration.sessionTtlMs 调整绝对会话时长，修改后重启后端生效。Agent token 不复用浏览器 cookie。

日志放用户缓存目录或显式指定的忽略目录，避免写入请求凭据或完整原生配置。Agent 问题按 [排障方法](agent-debugging.md) 沿原生事件、统一投影、存储和前端定位。

## 备份

备份覆盖实例登记、账号库、全局配置及服务管理的项目数据。外部工作区、科研文件和训练机未发送队列单独备份。 [存储架构](../technical/architecture/data-and-storage.md)

最简单可靠的本机操作是：

1. 记录实际数据路径并让应用正常关闭，确保检查点与数据库连接结束。
2. 将实例目录与主动配置到其他位置的数据目录复制到独立备份位置。记录时间和代码版本。
3. 校验文件完整性，恢复到隔离位置检查，再用于真实恢复。

运行中不能只复制一个 .sqlite 文件并忽略 WAL；如需在线备份，应使用 SQLite 正规备份机制。不要把候选、媒体或历史当作可随意重建的缓存。

手动恢复整个实例时，将备份放回实例目录和相应的数据路径，启动后用原项目 ID 核对记录。工作区换位置时，在项目内重新绑定。单项目的备份导入界面待交付。

## 源码发布与文档版本

`npm run release:source` 从当前源码导出 `artifacts/github/topolumia/`，并在同级生成 `source-manifest.json`。分发范围包含常驻开发入口、正式文档及其配图、官网源码和程序使用的运行脚本。任务记录、第三方参考材料、本机数据和 Git 历史留在原工作区。 [导出器](../../scripts/release/export-source.mjs) · [设计约定](../../DESIGN.md) · [版本发布](releasing.md)

首次公开发布可从导出目录建立新的 Git 仓库。现有仓库过去跟踪过的文件即使已经删除或加入忽略清单，仍可从提交历史读取；推送原仓库还会公开提交作者和邮箱。`.gitignore`、`.gitattributes` 与源码导出只影响当前文件或归档，不清理旧提交。

正式文档和代码在同一仓库提交与追溯，克隆项目即可取得必要背景。被忽略的任务记录和参考资料如需长期保留，应单独备份；它们不属于公开文档的依赖。具体方法见 [文档维护](documentation.md)。
