import { _electron, expect, test, type ElectronApplication } from "@playwright/test";
import { once } from "node:events";
import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const credentials = { username: "desktop-regression", password: "Desktop-Fixture-Only-2026!" };

test.skip(process.platform !== "win32" || process.arch !== "x64", "Requires the Windows x64 desktop app");

test("desktop quit protects drafts and preferences survive a new loopback port", async () => {
  test.setTimeout(45_000);
  const state = await mkdtemp(path.join(os.tmpdir(), "topolumia-desktop-lifecycle-"));
  const config = path.join(state, "topolumia.config.json");
  const previousPort = createServer();
  let desktop: ElectronApplication | undefined;

  async function launch() {
    desktop = await _electron.launch({
      args: [".", "--state-dir", state],
      cwd: repository,
      env: { ...process.env, TOPOLUMIA_CONFIG: config, TOPOLUMIA_DESKTOP_NODE: process.execPath, MVP_ADMIN_PASSWORD: "" },
    });
    return desktop.firstWindow();
  }

  async function quit(application: ElectronApplication) {
    const [exit] = await Promise.all([
      once(application.process(), "exit", { signal: AbortSignal.timeout(10_000) }),
      application.evaluate(({ app }) => { setTimeout(() => app.quit(), 50); }),
    ]);
    expect(exit).toEqual([0, null]);
    desktop = undefined;
  }

  try {
    const icon = path.join(repository, "artifacts", "desktop", "icon.png");
    await access(icon).catch(async (error) => {
      if (error.code !== "ENOENT") throw error;
      await mkdir(path.dirname(icon), { recursive: true });
      await sharp(path.join(repository, "frontend", "public", "favicon.svg"), { density: 288 })
        .resize(512, 512).png().toFile(icon);
    });
    await writeFile(config, JSON.stringify({ sourceRefresh: { enabled: false }, curator: { enabled: false }, agentSessions: { profiles: [] } }));

    let page = await launch();
    await expect(page.getByRole("heading", { name: "创建本机账号" })).toBeVisible();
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

    await page.goto(origin + "/#/records/new");
    const draft = page.getByRole("textbox", { name: "Record title", exact: true });
    await draft.click();
    await draft.fill("Unsaved desktop regression draft");
    await page.getByRole("textbox", { name: "Record body", exact: true }).fill("Keep this text when cancelling.");

    // Supply the two responses while exercising Electron's actual beforeunload and quit events.
    const prompts = await desktop!.evaluateHandle(({ dialog }) => {
      const opened: { message: string; defaultId?: number; cancelId?: number }[] = [];
      dialog.showMessageBoxSync = (_window, options) => {
        if (options) opened.push({ message: options.message, defaultId: options.defaultId, cancelId: options.cancelId });
        return opened.length === 1 ? 0 : 1;
      };
      return opened;
    });
    await desktop!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    expect(await desktop!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible())).toBe(false);
    await desktop!.evaluate(({ app }) => { setTimeout(() => app.quit(), 50); });
    await expect.poll(() => prompts.jsonValue()).toEqual([
      { message: "Quit and discard unsaved changes?", defaultId: 0, cancelId: 0 },
    ]);
    expect(await desktop!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible())).toBe(true);
    await expect(draft).toHaveValue("Unsaved desktop regression draft");
    await expect(page.getByRole("textbox", { name: "Record body", exact: true })).toHaveValue("Keep this text when cancelling.");
    expect((await page.request.get(origin + "/api/health")).ok()).toBe(true);

    await quit(desktop!);
    expect(await fetch(origin + "/api/health", { signal: AbortSignal.timeout(1000) }).then(() => true, () => false)).toBe(false);

    // Occupy the old port so preferences really have to cross origins.
    previousPort.listen(Number(new URL(origin).port), "127.0.0.1");
    await once(previousPort, "listening");
    page = await launch();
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
    await page.goto(restartedOrigin + "/#/topology");
    await expect(page.getByRole("button", { name: "Show outline", exact: true })).toBeVisible();
    await quit(desktop!);
  } finally {
    if (desktop && desktop.process().exitCode === null) {
      const child = desktop.process();
      await Promise.allSettled([
        once(child, "exit", { signal: AbortSignal.timeout(5_000) }).catch(() => child.kill()),
        desktop.evaluate(({ app }) => { setTimeout(() => app.exit(1), 50); }),
      ]);
    }
    if (previousPort.listening) await new Promise<void>((resolve) => previousPort.close(() => resolve()));
    await rm(state, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch((error) => console.error(error.message));
  }
});
