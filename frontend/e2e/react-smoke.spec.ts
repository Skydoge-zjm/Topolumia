import { test, expect, type Page } from "@playwright/test";
import { smokeCredentials, startSmokeApp, stopSmokeApp } from "./support/smoke-app";

let app: Awaited<ReturnType<typeof startSmokeApp>>;

test.beforeAll(async () => {
  app = await startSmokeApp();
});

test.afterAll(async () => {
  if (app) await stopSmokeApp(app.app, app.root);
});

async function login(page: Page) {
  await page.getByLabel("用户名").fill(smokeCredentials.username);
  await page.getByLabel("密码").fill(smokeCredentials.password);
  await page.getByRole("button", { name: "登录" }).click();
}

async function expectWorkspaceFits(page: Page) {
  const rail = page.getByRole("complementary").filter({
    has: page.getByRole("button", { name: "新建会话", exact: true }),
  });
  const composer = page.getByRole("textbox", { name: "研究消息" });
  await expect(rail).toBeVisible();
  await expect(composer).toBeVisible();
  const railBounds = await rail.boundingBox();
  const composerBounds = await composer.boundingBox();
  expect(railBounds!.x + railBounds!.width).toBeLessThanOrEqual(composerBounds!.x);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test("React frontend renders the authenticated entry boundary", async ({ page }) => {
  await page.goto(`${app.app.url}/#/agents`);
  await expect(page.locator("#root")).toBeVisible();
  await expect(page.getByText("登录研究工作台")).toBeVisible();
});

test("project management opens application preferences outside a project", async ({ page }) => {
  await page.goto(`${app.app.url}/#/projects`);
  await login(page);
  await expect(page.getByRole("heading", { name: "项目" })).toBeVisible({ timeout: 10_000 });
  const application = page.getByRole("navigation", { name: "应用", exact: true });
  await expect(application.getByRole("link")).toHaveCount(2);
  await application.getByRole("link", { name: "设置", exact: true }).click();
  const settings = page.getByRole("main").getByRole("navigation", { name: "设置", exact: true });
  await expect(settings.getByRole("link")).toHaveCount(1);
  await page.getByText("深色", { exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-dark", "");
  await page.reload();
  await expect(page.getByRole("radio", { name: "深色", exact: true })).toBeChecked();
  await expect(page.locator("html")).toHaveAttribute("data-dark", "");
  await application.getByRole("link", { name: "项目列表", exact: true }).click();
  await page.getByRole("link", { name: "项目协作" }).click();
  await expect(page.getByRole("heading", { name: "项目协作" })).toBeVisible({ timeout: 10_000 });
  await expect(page.locator("#workspace-sidebar")).toHaveCount(0);
});

async function enableDesktopShell(page: Page) {
  await page.addInitScript(() => {
    let appearance = "system";
    const preferences: Record<string, string> = {};
    const listeners = new Set<(mode: string) => void>();
    Object.defineProperty(window, "topolumiaDesktop", {
      value: {
        selectServiceDirectory: async () => ({ action: "browse" }),
        getAppearance: async () => appearance,
        getPreferences: async () => ({ ...preferences }),
        getRememberedLogin: async () => ({ available: false }),
        setRememberedLogin: async () => {},
        setPreference: async (key: string, value: string | null) => {
          if (value === null) delete preferences[key];
          else preferences[key] = value;
        },
        setAppearance: async (mode: string) => {
          appearance = mode;
          for (const listener of listeners) listener(mode);
        },
        onAppearanceChanged: (listener: (mode: string) => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
    });
  });
}

test("the desktop shell browses directories through an external service", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await enableDesktopShell(page);
  await page.goto(`${app.app.url}/#/projects`);
  await login(page);
  await expect(page.getByRole("button", { name: "后退", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "创建项目", exact: true }).click();
  await page.getByRole("radio", { name: "服务主机已有目录", exact: true }).check();
  await page.getByRole("textbox", { name: "服务主机目录", exact: true }).fill(app.root);
  const listing = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return url.origin === app.app.url &&
      url.pathname === "/api/project-workspaces/directories" &&
      url.searchParams.get("kind") === "local" &&
      url.searchParams.get("directory") === app.root;
  });
  await page.getByRole("button", { name: "浏览", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "选择目录", exact: true });
  await expect(picker).toBeVisible();
  await listing;

  const pathField = picker.getByRole("textbox", { name: "目录路径", exact: true });
  const lightPanel = await picker.evaluate((element) => getComputedStyle(element).backgroundColor);
  const lightField = await pathField.evaluate((element) => getComputedStyle(element).backgroundColor);
  await page.evaluate(() => window.topolumiaDesktop!.setAppearance("dark"));
  await expect(picker).toHaveCSS("color-scheme", "dark");
  await expect(picker).not.toHaveCSS("background-color", lightPanel);
  await expect(pathField).not.toHaveCSS("background-color", lightField);
  await expect(pathField).toHaveValue(app.root);
  await page.evaluate(() => window.topolumiaDesktop!.setAppearance("light"));
  await expect(picker).toHaveCSS("background-color", lightPanel);
  await expect(pathField).toHaveCSS("background-color", lightField);
});

test("the desktop window bar opens the sidebar and traverses workbench history", async ({ page }) => {
  await enableDesktopShell(page);
  await page.goto(`${app.app.url}/#/projects`);
  await login(page);
  await page.getByRole("button", { name: "Research Project", exact: true }).click();
  await expect(page).toHaveURL(/#\/overview$/);

  const sidebar = page.locator("#workspace-sidebar");
  const back = page.getByRole("button", { name: "后退", exact: true });
  const forward = page.getByRole("button", { name: "前进", exact: true });
  await page.getByRole("button", { name: "收起侧栏", exact: true }).click();
  await expect(sidebar).toBeHidden();
  await page.getByRole("button", { name: "展开侧栏", exact: true }).click();
  await expect(sidebar).toBeVisible();

  await sidebar.getByRole("link", { name: "Agent 会话", exact: true }).click();
  await expect(page).toHaveURL(/#\/agents$/);
  await expect(forward).toBeDisabled();
  await back.click();
  await expect(page).toHaveURL(/#\/overview$/);
  await forward.click();
  await expect(page).toHaveURL(/#\/agents$/);
  await expect(forward).toBeDisabled();

  await page.getByRole("button", { name: "账号菜单", exact: true }).click();
  await expect(page.getByRole("menuitemradio", { name: "中文", exact: true })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("menuitemradio", { name: "English", exact: true }).click();
  await expect(page.getByRole("button", { name: "Account menu", exact: true })).toBeVisible();
});

for (const shell of ["web", "desktop"] as const) {
  test(`the ${shell} sidebar uses icon links and opens the unified settings page`, async ({ page }) => {
    if (shell === "desktop") await enableDesktopShell(page);
    await page.goto(`${app.app.url}/#/projects`);
    await login(page);
    await page.getByRole("button", { name: "Research Project", exact: true }).click();

    const sidebar = page.locator("#workspace-sidebar");
    const main = page.getByRole("main");
    const settings = sidebar.getByRole("link", { name: "设置", exact: true });
    if (shell === "desktop") {
      await expect(page.locator(".desktop-window-title")).toHaveText("Topolumia · Research Project");
      await settings.click();
      await expect(page).toHaveURL(/#\/settings$/);
      await expect(main.getByRole("region", { name: "外观与语言" })).toBeVisible();
      return;
    }
    await expect(sidebar.getByRole("link")).toHaveCount(7);
    await expect(sidebar.getByRole("link").nth(2)).toHaveAccessibleName("Agent 会话");
    await expect(sidebar).toHaveText("");
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    const overview = sidebar.getByRole("link", { name: "研究总览", exact: true });
    await overview.hover();
    await expect(page.getByRole("tooltip")).toHaveText("研究总览");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    await settings.focus();
    await expect(page.getByRole("tooltip")).toHaveText("设置");
    const { y, height } = (await settings.boundingBox())!;
    const sidebarBounds = (await sidebar.boundingBox())!;
    expect(sidebarBounds.y + sidebarBounds.height - y - height).toBeLessThanOrEqual(12);

    for (const name of [
      "研究总览", "科研拓扑", "研究记录", "实验与复核",
      "Agent 会话",
    ]) {
      const link = sidebar.getByRole("link", { name, exact: true });
      await link.click();
      await expect(link).toHaveAttribute("aria-current", "page");
      const heading = main.getByRole("heading", {
        level: 1,
        name: name === "实验与复核" ? "实验" : name,
        exact: true,
      });
      await expect(heading).toHaveCSS("clip-path", "inset(50%)");
    }

    await settings.click();
    await expect(page).toHaveURL(/#\/settings$/);
    const sections = main.getByRole("navigation", { name: "设置", exact: true });
    const preferences = main.getByRole("region", { name: "外观与语言" });
    await expect(sections).toHaveCSS("flex-direction", "column");
    await expect(preferences).toBeVisible();
    const sectionsBounds = (await sections.boundingBox())!;
    expect(sectionsBounds.x).toBeCloseTo(sidebarBounds.x + sidebarBounds.width);
    const contentBounds = (await preferences.getByRole("region", { name: "显示偏好" }).boundingBox())!;
    expect(contentBounds.x).toBeGreaterThan(sectionsBounds.x + sectionsBounds.width);
    expect(contentBounds.width).toBeLessThanOrEqual(800);
    for (const [name, path] of [
      ["外观与语言", "/settings"],
      ["工作区", "/settings/workspace"],
      ["Agent 配置", "/settings/agent"],
      ["科研环境", "/settings/environment"],
      ["数据接入", "/settings/data"],
    ]) {
      const link = sections.getByRole("link", { name, exact: true });
      await link.click();
      expect(new URL(page.url()).hash).toBe("#" + path);
      await expect(settings).toHaveAttribute("aria-current", "page");
      await expect(link).toHaveAttribute("aria-current", "page");
      const heading = main.getByRole("heading", { name, level: 1, exact: true });
      await expect(heading).toHaveCSS("clip-path", "inset(50%)");
      const settingsPage = heading.locator("..");
      await expect(settingsPage.locator(":scope > .wb-page-bar")).toHaveCSS("height", "44px");
      const bounds = (await settingsPage.locator(":scope > .wb-page-bar + div").boundingBox())!;
      expect(bounds.x).toBeCloseTo(contentBounds.x);
      expect(bounds.width).toBeCloseTo(contentBounds.width);
    }
    await expect(main.getByRole("heading", { name: "实验记录采集" })).toBeVisible();
    await expect(main.getByRole("table", { name: "科研环境列表" })).toHaveCount(0);
    await page.getByRole("button", { name: "账号菜单", exact: true }).click();
    await expect(page.getByRole("menuitem", { name: "退出登录" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "工作区" })).toHaveCount(0);
  });
}

test("Agent workspace keeps the desktop three-column layout", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${app.app.url}/#/agents`);
  await login(page);
  await expect(page.getByRole("heading", { name: "项目" })).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: "Research Project", exact: true }).click();
  await page.getByRole("link", { name: "Agent 会话", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Agent 会话", exact: true })).toBeVisible({ timeout: 10_000 });
  await expectWorkspaceFits(page);
  await page.screenshot({ path: "test-results/agent-workspace-1440.png", fullPage: true });
});

test("Agent workspace remains usable at the 1280 desktop width", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${app.app.url}/#/agents`);
  await login(page);
  await expect(page.getByRole("heading", { name: "项目" })).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: "Research Project", exact: true }).click();
  await page.getByRole("link", { name: "Agent 会话", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Agent 会话", exact: true })).toBeVisible({ timeout: 10_000 });
  await expectWorkspaceFits(page);
  await page.screenshot({ path: "test-results/agent-workspace-1280.png", fullPage: true });
});

async function loseFirstCreationResponse(page: Page) {
  const endpoint = app.app.url + "/api/agent-sessions";
  const creationIds: string[] = [];
  await page.route(endpoint, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    creationIds.push(route.request().postDataJSON().clientSessionId);
    if (creationIds.length !== 1) return route.continue();
    expect((await route.fetch()).status()).toBe(201);
    await route.abort("failed");
  });
  return creationIds;
}

test("the first message creates one conversation even when the create response is lost", async ({ page }) => {
  await page.request.post(`${app.app.url}/api/auth/login`, { data: smokeCredentials });
  await page.goto(`${app.app.url}/#/agents`);
  await expect(page.getByRole("heading", { name: "开始新的科研会话", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "搜索当前会话", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: /选择新会话引擎/ }).click();
  await expect(page.getByRole("menuitemradio", { name: /Codex/ })).toBeVisible();
  await page.keyboard.press("Escape");
  const composer = page.getByRole("textbox", { name: "研究消息" });
  const send = page.getByRole("button", { name: "发送消息", exact: true });
  await expect(send).toBeDisabled();
  await page.getByRole("button", { name: "梳理当前研究结构", exact: true }).click();
  await expect(composer).toHaveValue(/梳理当前科研项目/);
  await expect(composer).toBeFocused();
  const sessions = async () => (await (await page.request.get(`${app.app.url}/api/agent-sessions`)).json()).sessions;
  expect(await sessions()).toHaveLength(0);

  const creationIds = await loseFirstCreationResponse(page);
  await composer.fill("Check the current experiment.");
  await send.click();
  await expect(page.getByRole("alert").filter({ hasText: /fetch/i })).toBeVisible();
  await expect(composer).toHaveValue("Check the current experiment.");
  const [session] = await sessions();
  expect(session.turns).toHaveLength(0);

  await page.reload();
  await expect(composer).toHaveValue("Check the current experiment.");
  await send.click();
  await expect(page.getByRole("heading", { name: "研究会话", exact: true })).toBeVisible();
  await expect(page.locator(".message-body").filter({ hasText: "已检查当前实验" })).toBeVisible({ timeout: 60_000 });
  const finalSessions = await sessions();
  expect(finalSessions).toHaveLength(1);
  expect(finalSessions[0].id).toBe(session.id);
  expect(creationIds).toEqual([expect.any(String), creationIds[0]]);
  expect(finalSessions[0].turns).toMatchObject([{ input: [{ text: "Check the current experiment." }], clientMessageId: creationIds[0] }]);
  await page.request.post(`${app.app.url}/api/agent-sessions/${encodeURIComponent(session.id)}/close`);
});

test("an async Agent question survives reload and the answer continues the same session", async ({ page }) => {
  const loginResponse = await page.request.post(app.app.url + "/api/auth/login", { data: smokeCredentials });
  expect(loginResponse.ok()).toBe(true);
  const created = await page.request.post(app.app.url + "/api/projects", { data: { name: "Interactive questions" } });
  expect(created.ok(), await created.text()).toBe(true);
  const { project } = await created.json();
  await page.addInitScript(id => localStorage.setItem("research-workbench-project", id), project.id);
  await page.goto(app.app.url + "/#/agents");
  const composer = page.getByRole("textbox", { name: "研究消息" });
  await composer.fill("fixture-question-async");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  const card = page.getByRole("region", { name: "Agent 提问" });
  await expect(card.getByText("这轮做哪种验证？")).toBeVisible();
  await expect(page.getByRole("button", { name: "停止", exact: true })).toHaveCount(0);
  await page.reload();
  await expect(card.getByRole("button", { name: "提交回答" })).toBeDisabled();
  await card.getByRole("radio", { name: "快速回归" }).check();
  await card.getByRole("button", { name: "提交回答" }).click();
  await expect(page.getByText("收到回答：快速回归", { exact: true })).toBeVisible();
  await expect(card.getByText("已回答", { exact: true })).toBeVisible();
  await page.reload();
  await expect(card.getByText("快速回归", { exact: true })).toBeVisible();
  await expect(card.getByRole("radio")).toHaveCount(0);
});

for (const action of ["retry", "cancel"] as const) {
  test(`the new session dialog handles ${action} after losing the create response`, async ({ page }) => {
    expect((await page.request.post(app.app.url + "/api/auth/login", { data: smokeCredentials })).ok()).toBe(true);
    const created = await page.request.post(app.app.url + "/api/projects", { data: { name: `Session ${action} project` } });
    expect(created.status()).toBe(201);
    const { project } = await created.json();
    await page.addInitScript(id => localStorage.setItem("research-workbench-project", id), project.id);
    await page.goto(app.app.url + "/#/agents");
    const open = page.getByRole("complementary").getByRole("button", { name: "新建会话", exact: true });
    await open.click();
    const dialog = page.getByRole("dialog", { name: "新建 Agent 会话" });
    const title = dialog.getByRole("textbox", { name: "会话标题" });
    const firstTitle = "Original manual conversation";
    const secondTitle = "New conversation after cancellation";
    await title.fill(firstTitle);
    const creationIds = await loseFirstCreationResponse(page);
    const create = dialog.getByRole("button", { name: "创建", exact: true });
    await create.click();
    await expect(dialog.getByRole("alert")).toContainText(/fetch/i);
    await expect(title).toHaveValue(firstTitle);
    const sessions = async () => (await (await page.request.get(app.app.url + "/api/agent-sessions", {
      headers: { "x-rw-project-id": project.id },
    })).json()).sessions;
    const first = await sessions();
    expect(first).toMatchObject([{ title: firstTitle, turns: [], queuedMessages: [] }]);
    if (action === "cancel") {
      await dialog.getByRole("button", { name: "取消", exact: true }).click();
      await expect(dialog).toBeHidden();
      await open.click();
      await title.fill(secondTitle);
    }
    await create.click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("heading", { name: action === "retry" ? firstTitle : secondTitle, exact: true })).toBeVisible();
    expect(creationIds).toEqual([expect.any(String), expect.any(String)]);
    const result = await sessions();
    if (action === "retry") {
      expect(creationIds[1]).toBe(creationIds[0]);
      expect(result).toMatchObject([{ id: first[0].id, turns: [], queuedMessages: [] }]);
    } else {
      expect(creationIds[1]).not.toBe(creationIds[0]);
      expect(result).toHaveLength(2);
      expect(result).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: first[0].id, title: firstTitle }),
        expect.objectContaining({ title: secondTitle, turns: [], queuedMessages: [] }),
      ]));
    }
  });
}
