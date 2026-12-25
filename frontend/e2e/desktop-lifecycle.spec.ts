import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import sharp from "sharp";
import { startMvpServer } from "../../dist/src/server.js";
import { parseXlsxTable } from "../../dist/src/services/topology/table-importers.js";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const credentials = { username: "desktop-regression", password: "Desktop-Fixture-Only-2026!" };
const execFileAsync = promisify(execFile);
const desktopStartupTimeout = 75_000;
const desktopShutdownTimeout = 15_000;

async function waitForDesktopReady(page: Page) {
  try {
    await page.waitForURL(/\/#\/login$/, { timeout: desktopStartupTimeout });
  } catch (error) {
    const detail = await page.getByRole("alert").textContent().catch(() => null);
    const status = await page.getByRole("status").textContent().catch(() => null);
    const state = detail?.trim() || status?.trim() || "没有可用的启动状态";
    throw new Error(
      `桌面应用未在 ${desktopStartupTimeout / 1000} 秒内进入登录页。当前状态：${state}`,
      { cause: error },
    );
  }
  await expect(page.getByRole("heading", { name: "创建工作台管理员账号" })).toBeVisible({ timeout: 10_000 });
}

async function waitForDesktopExit(child: ReturnType<ElectronApplication["process"]>, timeout: number) {
  if (child.exitCode !== null) return [child.exitCode, child.signalCode] as const;
  return once(child, "exit", { signal: AbortSignal.timeout(timeout) }).catch(() => undefined);
}

async function forceTerminateDesktop(child: ReturnType<ElectronApplication["process"]>) {
  if (child.exitCode !== null) return;
  if (process.platform === "win32" && child.pid) {
    await execFileAsync("taskkill", ["/PID", String(child.pid), "/T", "/F"]).catch(() => child.kill());
  } else {
    child.kill();
  }
  await waitForDesktopExit(child, 5_000);
}

test.skip(process.platform !== "win32" || process.arch !== "x64", "Requires the Windows x64 desktop app");

const desktopTest = test.extend<{ localDesktop: {
  launch: () => Promise<ElectronApplication>;
  quit: (application: ElectronApplication) => Promise<void>;
} }>({
  localDesktop: async ({ playwright }, runTest) => {
    const state = await mkdtemp(path.join(os.tmpdir(), "topolumia-desktop-e2e-"));
    const config = path.join(state, "topolumia.config.json");
    const executablePath = process.env.TOPOLUMIA_E2E_DESKTOP_EXE;
    let desktop: ElectronApplication | undefined;

    async function launch() {
      desktop = await playwright._electron.launch({
        ...(executablePath ? { executablePath } : {}),
        args: [...(executablePath ? [] : ["."]), "--state-dir", state],
        cwd: repository,
        env: { ...process.env, TOPOLUMIA_CONFIG: config, TOPOLUMIA_DESKTOP_NODE: process.execPath, MVP_ADMIN_PASSWORD: "" },
      });
      return desktop;
    }

    async function quit(application: ElectronApplication) {
      const child = application.process();
      await application.evaluate(({ app, dialog }) => {
        dialog.showMessageBoxSync = () => 1;
        setTimeout(() => app.quit(), 50);
      }).catch(() => {});
      const exit = await waitForDesktopExit(child, desktopShutdownTimeout);
      if (!exit) {
        await forceTerminateDesktop(child);
        desktop = undefined;
        throw new Error(`桌面应用未在 ${desktopShutdownTimeout / 1000} 秒内退出。`);
      }
      expect(exit).toEqual([0, null]);
      desktop = undefined;
    }

    try {
      if (!executablePath) {
        const icon = path.join(repository, "artifacts", "desktop", "icon.png");
        await access(icon).catch(async (error) => {
          if (error.code !== "ENOENT") throw error;
          await mkdir(path.dirname(icon), { recursive: true });
          await sharp(path.join(repository, "frontend", "public", "favicon.svg"), { density: 288 })
            .resize(512, 512).png().toFile(icon);
        });
      }
      await writeFile(config, JSON.stringify({
        sourceRefresh: { enabled: false }, curator: { enabled: false },
        agentSessions: { profiles: [{
          id: "desktop-fixture", label: "Codex", provider: "codex", driver: "codex-app-server", command: process.execPath,
          args: [path.join(repository, "dist", "fixtures", "native", "codex-app-server.js")],
        }] },
      }));
      await runTest({ launch, quit });
    } finally {
      if (desktop && desktop.process().exitCode === null) {
        const child = desktop.process();
        await desktop.evaluate(({ app, dialog }) => {
          dialog.showMessageBoxSync = () => 1;
          setTimeout(() => app.quit(), 50);
        }).catch(() => {});
        if (!(await waitForDesktopExit(child, desktopShutdownTimeout))) await forceTerminateDesktop(child);
      }
      await rm(state, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  },
});

desktopTest("desktop connects to a remote service, reopens it, and returns to local mode", async ({ localDesktop }, testInfo) => {
  test.setTimeout(120_000);
  const remoteState = await mkdtemp(path.join(os.tmpdir(), "topolumia-remote-desktop-e2e-"));
  const remote = await startMvpServer({
    port: 0,
    stateDirectory: remoteState,
    testMode: false,
    config: {
      collaboration: { allowDevIdentity: false },
      sourceRefresh: { enabled: false },
      curator: { enabled: false },
    },
  });
  let desktop: ElectronApplication | undefined;

  try {
    desktop = await localDesktop.launch();
    const page = await desktop.firstWindow();
    await waitForDesktopReady(page);

    await page.getByRole("button", { name: "连接其他 Topolumia 服务" }).click();
    await expect(page.getByRole("button", { name: "使用本机服务" })).toBeHidden();
    await expect(page.getByRole("button", { name: "取消" })).toBeVisible();
    await page.emulateMedia({ colorScheme: "dark" });
    await page.screenshot({ path: testInfo.outputPath("connection-methods.png") });
    await page.getByRole("tab", { name: "服务地址" }).click();
    await page.getByRole("textbox", { name: "服务地址" }).fill(remote.url);
    const remotePageOpening = desktop.waitForEvent("window");
    await page.getByRole("button", { name: "连接服务器", exact: true }).click();
    const remotePage = await remotePageOpening;
    await remotePage.waitForURL(remote.url + "/#/login", { timeout: desktopStartupTimeout });
    await setupRemoteWorkbench(remotePage);
    await localDesktop.quit(desktop);
    desktop = await localDesktop.launch();
    const reopened = await desktop.firstWindow();
    await reopened.waitForURL(url => url.origin === remote.url, { timeout: desktopStartupTimeout });
    await expectOverview(reopened);
    await switchToLocal(desktop, reopened);
    await localDesktop.quit(desktop);
  } finally {
    await remote.close();
    await rm(remoteState, { recursive: true, force: true, maxRetries: 5 });
  }
});

async function expectOverview(page: Page) {
  // The page title alone also renders when project lookup fails.
  await expect(page.getByRole("heading", { name: "研究结构" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("未能读取最新的研究总览", { exact: false })).toHaveCount(0);
}

async function setupRemoteWorkbench(page: Page) {
  await expect(page.getByRole("heading", { name: "创建工作台管理员账号" })).toBeVisible({ timeout: 15_000 });
  await page.getByLabel("显示名称").fill("Remote Owner");
  await page.getByLabel("用户名").fill("remote-owner");
  await page.getByLabel("密码", { exact: true }).fill(randomUUID() + "Aa1!");
  await page.getByRole("button", { name: "创建并继续" }).click();
  await page.getByRole("button", { name: "先跳过，仅整理文献与笔记" }).click();
  await page.getByRole("button", { name: "进入工作台" }).click();
  await expectOverview(page);
  expect(await page.evaluate(async () => {
    const desktop = window.topolumiaDesktop!;
    return {
      loginBlocked: await desktop.getRememberedLogin().then(() => false, () => true),
      updates: Boolean(desktop.updates),
      directory: await desktop.selectServiceDirectory(""),
    };
  })).toEqual({ loginBlocked: true, updates: false, directory: { action: "browse" } });
}

async function switchToLocal(desktop: ElectronApplication, page: Page) {
  await page.getByRole("button", { name: "账号菜单" }).click();
  await page.getByRole("menuitem", { name: "切换 Topolumia 服务" }).click();
  const opened = desktop.waitForEvent("window", { timeout: 20_000 });
  await page.getByRole("button", { name: "使用本机服务" }).click();
  const local = await opened;
  await waitForDesktopReady(local);
  return local;
}

// Only target a child of this test's Electron process with the exact forward we observed.
async function sshChild(desktop: ElectronApplication, url: string, remotePort: number) {
  const parent = await desktop.evaluate(() => process.pid);
  const forward = `127.0.0.1:${new URL(url).port}:127.0.0.1:${remotePort}`;
  const { stdout } = await execFileAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
    `Get-CimInstance Win32_Process -Filter "Name='ssh.exe' AND ParentProcessId=${parent}" ` +
    `| Where-Object { $_.CommandLine -like '*-L ${forward} *' } | Select-Object -ExpandProperty ProcessId`,
  ], { windowsHide: true });
  expect(stdout.trim()).toMatch(/^[1-9]\d*$/);
  return Number(stdout.trim());
}

async function expectClosed(url: string, pid: number) {
  await expect.poll(() => {
    try { process.kill(pid, 0); return false; } catch { return true; }
  }).toBe(true);
  const health = new URL("/api/health", url);
  expect(await fetch(health, { signal: AbortSignal.timeout(1500) }).then(() => true, () => false)).toBe(false);
}

desktopTest("desktop manages system OpenSSH through restart, disconnect, retry and switching", async ({ localDesktop }, testInfo) => {
  const alias = process.env.TOPOLUMIA_E2E_SSH_ALIAS;
  const host = process.env.TOPOLUMIA_E2E_SSH_DIRECT_HOST;
  const username = process.env.TOPOLUMIA_E2E_SSH_DIRECT_USER ?? "";
  const sshPort = Number(process.env.TOPOLUMIA_E2E_SSH_PORT ?? "22");
  const port = Number(process.env.TOPOLUMIA_E2E_SSH_EMPTY_PORT);
  test.skip((!alias && !host) || !port, "Requires a disposable, uninitialized Topolumia server reachable over SSH");
  test.setTimeout(120_000);
  let desktop = await localDesktop.launch();
  const login = await desktop.firstWindow();
  await waitForDesktopReady(login);
  const preference = "topolumia:agent:v1:desktop-test";
  await login.evaluate(key => window.topolumiaDesktop!.setPreference(key, "local only"), preference);
  await login.getByRole("button", { name: "连接其他 Topolumia 服务" }).click();
  await expect(login.getByRole("button", { name: "使用本机服务" })).toBeHidden();
  await expect(login.getByRole("button", { name: "取消" })).toBeVisible();
  await login.getByRole("button", { name: "主机和账号" }).click();
  await expect(login.getByLabel("SSH 主机")).toBeVisible();
  await expect(login.getByLabel("用户名")).toBeVisible();
  await login.getByLabel("认证方式").selectOption("password");
  await expect(login.getByRole("textbox", { name: "SSH 密码" })).toBeVisible();
  await login.getByLabel("认证方式").selectOption("private-key");
  await expect(login.getByRole("button", { name: "选择文件" })).toBeVisible();
  await expect(login.getByRole("textbox", { name: "私钥口令" })).toBeVisible();
  if (host) {
    await login.getByLabel("认证方式").selectOption("agent");
    await login.getByLabel("SSH 主机").fill(host);
    await login.getByLabel("SSH 端口").fill(String(sshPort));
    if (username) await login.getByLabel("用户名").fill(username);
    await login.locator("#ssh-direct-service-port").fill(String(port));
  } else {
    await login.getByRole("button", { name: "配置别名" }).click();
    await login.getByLabel("SSH 配置别名").fill(alias!);
    await login.locator("#ssh-config-service-port").fill(String(port));
  }
  await login.screenshot({ path: testInfo.outputPath("connections.png") });
  const opening = desktop.waitForEvent("window", { timeout: 30_000 });
  await login.getByRole("button", { name: "连接服务器", exact: true }).click();
  const remote = await opening;
  await setupRemoteWorkbench(remote);
  expect(await remote.evaluate(async key => (await window.topolumiaDesktop!.getPreferences())[key], preference)).toBeUndefined();
  await remote.evaluate(key => window.topolumiaDesktop!.setPreference(key, "remote only"), preference);
  const first = remote.url();
  const pid = await sshChild(desktop, first, port);
  await localDesktop.quit(desktop);
  await expectClosed(first, pid);

  const occupied = createServer(socket => socket.destroy());
  occupied.listen(Number(new URL(first).port), "127.0.0.1");
  await once(occupied, "listening");
  try {
    desktop = await localDesktop.launch();
    const restored = await desktop.firstWindow();
    await expectOverview(restored);
    expect(new URL(restored.url()).origin).not.toBe(new URL(first).origin);
    expect(await restored.evaluate(async key => (await window.topolumiaDesktop!.getPreferences())[key], preference)).toBe("remote only");
    const second = restored.url();
    const secondPid = await sshChild(desktop, second, port);
    process.kill(secondPid);
    await expect(restored.getByRole("alert")).toContainText("SSH 连接已断开");
    await expectClosed(second, secondPid);
    await restored.getByRole("button", { name: "重试", exact: true }).click();
    await expectOverview(restored);
    const third = restored.url();
    const thirdPid = await sshChild(desktop, third, port);
    const local = await switchToLocal(desktop, restored);
    await expectClosed(third, thirdPid);
    expect(await local.evaluate(async key => (await window.topolumiaDesktop!.getPreferences())[key], preference)).toBe("local only");
    await localDesktop.quit(desktop);
  } finally {
    await new Promise<void>(resolve => occupied.close(() => resolve()));
  }
});

async function cancelFirstQuit(desktop: ElectronApplication) {
  return desktop.evaluateHandle(({ dialog }) => {
    const opened: { message: string; defaultId?: number; cancelId?: number }[] = [];
    dialog.showMessageBoxSync = (_window, options) => {
      if (options) opened.push({ message: options.message, defaultId: options.defaultId, cancelId: options.cancelId });
      return opened.length === 1 ? 0 : 1;
    };
    return opened;
  });
}

desktopTest("desktop remembers a successful sign-in across ports and forgets it on request", async ({ localDesktop, request }) => {
  test.setTimeout(120_000);
  const previousPort = createServer();
  const rememberName = "记住账号密码";
  try {
    let desktop = await localDesktop.launch();
    let page = await desktop.firstWindow();
    await waitForDesktopReady(page);
    const origin = new URL(page.url()).origin;
    const credentialsFile = path.join(await desktop.evaluate(({ app }) => app.getPath("userData")), "login-credentials.bin");
    expect((await request.post(origin + "/api/auth/bootstrap", { data: credentials })).status()).toBe(201);
    await page.reload();

    const remember = page.getByRole("checkbox", { name: rememberName });
    const password = page.getByLabel("密码", { exact: true });
    const signIn = page.getByRole("button", { name: "登录", exact: true });
    await expect(remember).toBeVisible();
    await expect(remember).not.toBeChecked();
    await page.getByLabel("用户名").fill(credentials.username);
    await password.fill("Incorrect-Fixture-Password!");
    await remember.check();
    await signIn.click();
    await expect(page.getByRole("alert")).toHaveText("用户名或密码不正确。");
    await expect(access(credentialsFile)).rejects.toMatchObject({ code: "ENOENT" });

    await password.fill(credentials.password);
    await signIn.click();
    await expect(page.getByRole("heading", { name: "项目列表" })).toBeVisible();
    const encrypted = await readFile(credentialsFile);
    expect(encrypted.includes(Buffer.from(credentials.username))).toBe(false);
    expect(encrypted.includes(Buffer.from(credentials.password))).toBe(false);
    expect(await page.evaluate(async () => {
      return window.topolumiaDesktop!.getRememberedLogin().then(() => false, () => true);
    })).toBe(true);

    expect((await page.request.post(origin + "/api/auth/logout")).ok()).toBe(true);
    await localDesktop.quit(desktop);

    previousPort.listen(Number(new URL(origin).port), "127.0.0.1");
    await once(previousPort, "listening");
    desktop = await localDesktop.launch();
    page = await desktop.firstWindow();
    const remembered = page.getByRole("checkbox", { name: rememberName });
    await expect(remembered).toBeChecked();
    expect(new URL(page.url()).origin).not.toBe(origin);
    await expect(page.getByLabel("用户名")).toHaveValue(credentials.username);
    await expect(page.getByLabel("密码", { exact: true })).toHaveValue(credentials.password);
    await remembered.uncheck();
    await expect(remembered).toBeEnabled();
    await expect(access(credentialsFile)).rejects.toMatchObject({ code: "ENOENT" });
    await page.reload();
    await expect(remembered).toBeVisible();
    await expect(remembered).not.toBeChecked();
    await expect(page.getByLabel("用户名")).toBeEmpty();
    await expect(page.getByLabel("密码", { exact: true })).toBeEmpty();
    await localDesktop.quit(desktop);
  } finally {
    if (previousPort.listening) await new Promise<void>((resolve) => previousPort.close(() => resolve()));
  }
});

desktopTest("desktop quit protects drafts and preferences survive a new loopback port", async ({ localDesktop }) => {
  test.setTimeout(120_000);
  const previousPort = createServer();
  const expectedPrompt = { message: "Quit with unfinished edits?", defaultId: 0, cancelId: 0 };
  try {
    let desktop = await localDesktop.launch();
    let page = await desktop.firstWindow();

    await waitForDesktopReady(page);
    const origin = new URL(page.url()).origin;
    expect((await page.request.post(origin + "/api/auth/bootstrap", { data: credentials })).status()).toBe(201);
    await page.reload();
    const windowTitle = page.locator(".desktop-window-title");
    await expect(windowTitle).toHaveText("Topolumia");
    await page.getByRole("button", { name: "Research Project", exact: true }).click();
    await expect(windowTitle).toHaveText("Topolumia · Research Project");
    await page.getByRole("button", { name: "账号菜单", exact: true }).click();
    await page.getByRole("menuitemradio", { name: "English", exact: true }).click();

    await page.getByRole("link", { name: "Research topology", exact: true }).click();
    await page.getByRole("button", { name: "Hide outline", exact: true }).click();
    await expect(windowTitle).toHaveText("Topolumia · Research Project");
    await page.getByRole("link", { name: "Agent sessions", exact: true }).click();
    await expect(windowTitle).toHaveText("Topolumia · Research Project");
    await page.getByRole("button", { name: "Collapse sessions", exact: true }).click();
    await page.getByRole("button", { name: "Hide sidebar", exact: true }).click();

    const composer = page.getByRole("textbox", { name: "Research message", exact: true });
    await composer.click();
    await composer.fill("Agent draft before quit");
    const agentPrompts = await cancelFirstQuit(desktop);
    await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    expect(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible())).toBe(false);
    await desktop.evaluate(({ app }) => { setTimeout(() => app.quit(), 50); });
    await expect.poll(() => agentPrompts.jsonValue()).toEqual([expectedPrompt]);
    expect(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible())).toBe(true);
    await expect(composer).toHaveValue("Agent draft before quit");
    await composer.fill("Agent draft edited after cancelling quit");
    expect((await page.request.get(origin + "/api/health")).ok()).toBe(true);

    await localDesktop.quit(desktop);
    expect(await fetch(origin + "/api/health", { signal: AbortSignal.timeout(1000) }).then(() => true, () => false)).toBe(false);

    // Occupy the old port so preferences really have to cross origins.
    previousPort.listen(Number(new URL(origin).port), "127.0.0.1");
    await once(previousPort, "listening");
    desktop = await localDesktop.launch();
    page = await desktop.firstWindow();
    const account = page.getByRole("button", { name: "Account menu", exact: true });
    const signIn = page.getByRole("heading", { name: "Sign in to the research workbench", exact: true });
    await expect(account.or(signIn)).toBeVisible();
    const restartedOrigin = new URL(page.url()).origin;
    expect(restartedOrigin).not.toBe(origin);
    if (await signIn.isVisible()) {
      expect((await page.request.post(restartedOrigin + "/api/auth/login", { data: credentials })).ok()).toBe(true);
      await page.reload();
    }
    await page.getByRole("button", { name: "Research Project", exact: true }).click();
    await expect(page.getByRole("button", { name: "Show sidebar", exact: true })).toBeVisible();
    await page.goto(restartedOrigin + "/#/agents");
    await expect(page.getByRole("button", { name: "Expand sessions", exact: true })).toBeVisible();
    const restoredDraft = page.getByRole("textbox", { name: "Research message", exact: true });
    await expect(restoredDraft).toHaveValue("Agent draft edited after cancelling quit");
    await restoredDraft.fill("");
    await page.goto(restartedOrigin + "/#/topology");
    await expect(page.getByRole("button", { name: "Show outline", exact: true })).toBeVisible();

    await page.goto(restartedOrigin + "/#/records/new");
    const recordTitle = page.getByRole("textbox", { name: "Record title", exact: true });
    await recordTitle.click();
    await recordTitle.fill("Unsaved desktop regression draft");
    const recordBody = page.getByRole("textbox", { name: "Record body", exact: true });
    await recordBody.fill("Keep this text when cancelling.");
    const recordPrompts = await cancelFirstQuit(desktop);
    await desktop.evaluate(({ app }) => { setTimeout(() => app.quit(), 50); });
    await expect.poll(() => recordPrompts.jsonValue()).toEqual([expectedPrompt]);
    await expect(recordTitle).toHaveValue("Unsaved desktop regression draft");
    await expect(recordBody).toHaveValue("Keep this text when cancelling.");
    await localDesktop.quit(desktop);
  } finally {
    if (previousPort.listening) await new Promise<void>((resolve) => previousPort.close(() => resolve()));
  }
});

desktopTest("desktop onboarding and node group export download an XLSX with the imported rows", async ({ localDesktop }, testInfo) => {
  test.setTimeout(120_000);
  const desktop = await localDesktop.launch();
  const page = await desktop.firstWindow();
  await waitForDesktopReady(page);
  await page.getByRole("combobox", { name: "外观", exact: true }).click();
  await page.getByRole("option", { name: "深色", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-dark", "");
  await page.getByLabel("显示名称").fill("Desktop export tester");
  await page.getByLabel("用户名").fill(credentials.username);
  await page.getByLabel("密码", { exact: true }).fill(credentials.password);
  await page.getByRole("button", { name: "创建并继续" }).click();
  await page.getByRole("button", { name: "先跳过，仅整理文献与笔记" }).click();
  await page.getByRole("checkbox", { name: "放入示例文献、实验和一条待审候选" }).uncheck();
  await page.getByRole("button", { name: "进入工作台" }).click();
  await expect(page.locator(".desktop-window-title")).toHaveText("Topolumia · Research Project");
  await page.getByRole("link", { name: "设置", exact: true }).click();
  await expect(page.getByRole("radio", { name: "深色", exact: true })).toBeChecked();
  await page.getByRole("link", { name: "关于与更新", exact: true }).click();
  await expect(page.getByRole("heading", { name: "关于与更新", exact: true })).toBeAttached();
  await expect(page.getByRole("status")).toContainText("当前版本不提供应用内更新");
  const installedVersion = await desktop.evaluate(({ app }) => {
    if (app.isPackaged) {
      const { createRequire } = process.getBuiltinModule("node:module");
      createRequire(app.getAppPath() + "/package.json").resolve("electron-updater");
    }
    return app.getVersion();
  });
  await expect(page.getByText(installedVersion, { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "科研拓扑", exact: true }).click();
  await page.getByRole("button", { name: "新建节点组", exact: true }).click();
  const group = page.getByRole("dialog");
  await group.getByLabel("组名称", { exact: true }).fill("Desktop CSV comparison");
  await group.getByRole("button", { name: "保存节点组", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Desktop CSV comparison", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "添加内容块", exact: true }).click();
  await page.getByLabel("内容块标题", { exact: true }).fill("模型比较表");
  await page.getByRole("combobox", { name: "内容类型", exact: true }).click();
  await page.getByRole("option", { name: "表格", exact: true }).click();
  await page.getByLabel("或导入 TeX / XLSX / CSV 表格", { exact: true }).setInputFiles({
    name: "desktop-comparison.csv", mimeType: "text/csv", buffer: Buffer.from("Method,Accuracy\nBaseline,0.81\nVariant,0.86\n"),
  });
  await page.getByRole("button", { name: "保存内容块", exact: true }).click();
  const card = page.locator(".content-block-card").filter({ has: page.getByRole("heading", { name: "模型比较表", exact: true }) });
  await expect(card.getByRole("cell", { name: "0.86", exact: true })).toBeVisible();
  const file = testInfo.outputPath("desktop-comparison.xlsx");
  const download = await desktop.evaluateHandle(({ BrowserWindow }, destination) => {
    const result: { state?: string; filename?: string } = {};
    BrowserWindow.getAllWindows()[0].webContents.session.once("will-download", (_event, item) => {
      result.filename = item.getFilename();
      item.setSavePath(destination);
      item.once("done", (_event, state) => { result.state = state; });
    });
    return result;
  }, file);
  await card.getByRole("button", { name: "XLSX", exact: true }).click();
  await expect.poll(() => download.jsonValue()).toEqual({ state: "completed", filename: expect.stringMatching(/\.xlsx$/) });
  const workbook = await parseXlsxTable(await readFile(file), { range: { offset: 0, limit: 3 } });
  expect(workbook.availableRows).toBe(3);
  expect(workbook.grid?.cells.map(row => row.map(cell => cell.value))).toEqual([
    ["Method", "Accuracy"], ["Baseline", "0.81"], ["Variant", "0.86"],
  ]);
  await testInfo.attach("desktop-comparison.xlsx", { path: file, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  await localDesktop.quit(desktop);
});
