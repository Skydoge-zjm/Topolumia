import { runtimeArtifact } from "./support/runtime-artifacts";
import { test, expect } from "@playwright/test";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startMvpServer } from "../../dist/src/server.js";
import { parseNativeConfig } from "../../dist/src/services/agents/configuration/native-format.js";
let app: Awaited<ReturnType<typeof startMvpServer>>, root: string;
const password = "Native-Config-Browser-2026!";
test.beforeAll(async () => {
  root = await mkdtemp(
    path.join(os.tmpdir(), "topolumia-native-config-browser-"),
  );
  const databaseFile = path.join(root, "db.sqlite");
  app = await startMvpServer({
    port: 0,
    testMode: false,
    collaborationFile: databaseFile,
    userSettingsFile: path.join(root, "settings.json"),
    config: {
      sourceRefresh: { enabled: false },
      agentSessions: {
        profiles: ["codex", "claude", "opencode"].map((provider, index) => ({
          id: provider,
          label: ["Codex", "Claude Code", "OpenCode 2"][index],
          provider,
          ...(provider === "opencode" ? { driver: "opencode-server-v2" } : {}),
          command: process.execPath,
          versionArgs: ["--version"],
          model: "gpt-6-luna",
          models: [{ id: "gpt-6-luna", label: "Luna" }],
        })),
      },
    },
  });
  app.collaboration.bootstrapAdmin({
    username: "native-config-browser",
    password,
  });
});
test.afterAll(async () => {
  await app.close();
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
});
test.beforeEach(async ({ page }) => {
  await page.request.post(app.url + "/api/auth/login", {
    data: { username: "native-config-browser", password },
  });
  await page.goto(app.url + "/#/settings/agent");
});
for (const [provider, label] of [
  ["codex", "Codex"],
  ["claude", "Claude Code"],
  ["opencode", "OpenCode 2"],
])
  test(`${label} edits its full native configuration and reloads the actual data file`, async ({
    page,
  }) => {
    const engine = page.getByRole("region", { name: "可用引擎" }).getByRole("button", { name: label, exact: true });
    await engine.click();
    const settings = page.getByTestId("agent-configuration-page");
    await expect(settings.getByRole("tab", { name: "完整配置项" })).toBeVisible();
    if (provider === "codex") {
      const engineList = settings.getByRole("region", { name: "可用引擎" });
      const desktop = await engineList.boundingBox();
      await page.setViewportSize({ width: 1920, height: 960 });
      const wide = await engineList.boundingBox();
      const canvas = (await settings.boundingBox())!;
      expect(wide!.width).toBeGreaterThanOrEqual(desktop!.width);
      expect(wide!.width).toBe(800);
      const leftGap = wide!.x - canvas.x;
      const rightGap = canvas.x + canvas.width - wide!.x - wide!.width;
      expect(leftGap).toBeGreaterThan(32);
      expect(Math.abs(leftGap - rightGap)).toBeLessThan(2);
    }
    await settings.getByRole("tab", { name: /^原生文件/ }).click();
    const content =
      provider === "codex"
        ? '# Native browser configuration\nmodel = "gpt-6-luna"\nmodel_reasoning_effort = "high"\n[features]\nresearch_custom_flag = true\n'
        : provider === "claude"
          ? JSON.stringify(
              {
                model: "gpt-6-luna",
                effortLevel: "high",
                permissions: { allow: ["Read"], deny: ["Read(.env)"] },
                env: { CUSTOM_PROVIDER: "lab" },
              },
              null,
              2,
            )
          : '// JSONC native config\n{"model":{"providerID":"lab","model":"gpt-6-luna"},"permission":[{"action":"bash","resource":"*","effect":"ask"}],}\n';
    await settings.getByLabel("配置文件内容", { exact: true }).fill(content);
    await settings.getByRole("button", { name: "保存配置", exact: true }).click();
    await expect(settings.getByText(/原生配置已保存/)).toBeVisible();
    await expect(engine).toContainText(provider === "opencode" ? "lab/gpt-6-luna" : "gpt-6-luna");
    if (provider === "codex") await expect(engine).toContainText("高推理");
    const saved = await (
      await page.request.get(
        app.url + `/api/agent-configuration/profiles/${provider}/native-config`,
      )
    ).json();
    expect(saved.content).toBe(content);
    expect(await readFile(saved.path, "utf8")).toBe(content);
    expect(saved.path).toContain("agent-config");
    await page.reload();
    await engine.click();
    await settings.getByRole("tab", { name: /^原生文件/ }).click();
    await expect(page.getByLabel("配置文件内容", { exact: true })).toHaveValue(
      content,
    );
    expect(
      await page
        .getByLabel("配置文件内容", { exact: true })
        .evaluate((element) => getComputedStyle(element).fontFamily),
    ).toMatch(/monospace/i);
    await page.screenshot({
      path: runtimeArtifact(`agent-native-${provider}.png`),
      fullPage: true,
    });
  });
test("native text supports nested options, syntax errors and stale-save recovery", async ({
  page,
}) => {
  await page.getByRole("region", { name: "可用引擎" }).getByRole("button", { name: "Codex", exact: true }).click();
  const settings = page.getByTestId("agent-configuration-page");
  await settings.getByRole("tab", { name: /^原生文件/ }).click();
  await settings
    .getByLabel("配置文件内容", { exact: true })
    .fill(
      'model = "gpt-6-luna"\n[mcp_servers.papers]\ncommand = "python"\nargs = ["-m", "paper_server"]\n',
    );
  await settings.getByRole("tab", { name: "常用设置", exact: true }).click();
  await settings
    .getByRole("combobox", { name: "默认模型", exact: true })
    .fill("custom-model");
  await settings.getByRole("tab", { name: /^原生文件/ }).click();
  const text = await settings
    .getByLabel("配置文件内容", { exact: true })
    .inputValue();
  expect(parseNativeConfig("codex", text)).toMatchObject({
    model: "custom-model",
    mcp_servers: {
      papers: { command: "python", args: ["-m", "paper_server"] },
    },
  });
  const stale = await (
    await page.request.get(
      app.url + "/api/agent-configuration/profiles/codex/native-config",
    )
  ).json();
  await page.request.put(
    app.url + "/api/agent-configuration/profiles/codex/native-config",
    {
      data: {
        content: stale.content + "\n# Another writer\n",
        expectedRevision: stale.revision,
      },
    },
  );
  await settings.getByRole("button", { name: "保存配置", exact: true }).click();
  await expect(settings.getByRole("alert")).toContainText("配置已被修改");
  await settings.getByRole("button", { name: "重新载入", exact: true }).click();
  await page.getByRole("alertdialog", { name: "重新载入并放弃修改？" }).getByRole("button", { name: "重新载入" }).click();
  await expect(settings.getByLabel("配置文件内容", { exact: true })).toHaveValue(
    /Another writer/,
  );
  await settings
    .getByLabel("配置文件内容", { exact: true })
    .fill('model = "unterminated');
  await expect(
    settings.getByRole("button", { name: "保存配置", exact: true }),
  ).toBeDisabled();
});

test("Codex model saves preserve TOML and a failed native write leaves the inventory unchanged", async ({ page }) => {
  const route = app.url + "/api/agent-configuration/profiles/codex";
  const native = route + "/native-config";
  const current = await (await page.request.get(native)).json();
  const source = '# Research model\r\n"model" = "gpt-6-luna" # Project default\r\n\r\n[features]\r\nresearch_custom_flag = true # Preserve these options\r\n';
  const seeded = await page.request.put(native, { data: { content: source, expectedRevision: current.revision } });
  expect(seeded.ok(), await seeded.text()).toBe(true);
  await page.reload();
  const runtime = await app.getRuntime(app.config.project.id);
  const originalWrite = runtime.nativeConfigs.atomicWrite;
  const originalUpdate = runtime.userSettings.update;
  const engine = page.getByRole("region", { name: "可用引擎" }).getByRole("button", { name: "Codex", exact: true });
  const settings = page.getByTestId("agent-configuration-page");
  const model = settings.getByRole("combobox", { name: "默认模型", exact: true });
  const save = settings.getByRole("button", { name: "保存配置", exact: true });
  try {
    runtime.userSettings.update = async () => { throw new Error("Injected project settings write failure"); };
    const legacy = await page.request.patch(route, { data: { model: "wrong-path-model", makeDefault: true } });
    expect(legacy.status()).toBe(422);
    expect((await legacy.json()).error.code).toBe("AGENT_NATIVE_CONFIG_REQUIRED");
    await expect(engine).toContainText("gpt-6-luna");
    expect(await readFile(current.path, "utf8")).toBe(source);

    await engine.click();
    await model.fill("saved-codex-model");
    await save.click();
    await expect(engine).toContainText("saved-codex-model");
    const document = await (await page.request.get(native)).json();
    // A textarea normalizes line endings, so the editor's own source must be checked on disk.
    expect(await readFile(document.path, "utf8")).toBe(source.replace("gpt-6-luna", "saved-codex-model"));

    runtime.nativeConfigs.atomicWrite = async () => { throw new Error("Injected native write failure"); };
    await model.fill("unwritten-model");
    const failed = page.waitForResponse(response => response.url() === native && response.request().method() === "PUT");
    await save.click();
    expect((await failed).status()).toBe(500);
    await expect(settings.getByRole("alert")).toBeVisible();
    await expect(model).toHaveValue("unwritten-model");
    await expect(engine).toContainText("saved-codex-model");
    const unchanged = await (await page.request.get(app.url + "/api/agent-configuration")).json();
    expect(unchanged.agents.find((agent: { id: string }) => agent.id === "codex").model).toBe("saved-codex-model");
    expect(await readFile(document.path, "utf8")).toBe(document.content);
  } finally {
    runtime.userSettings.update = originalUpdate;
    runtime.nativeConfigs.atomicWrite = originalWrite;
  }
});
test("common model edits update native files and Agent settings stay out of workspace settings", async ({
  page,
}) => {
  await page.getByRole("region", { name: "可用引擎" }).getByRole("button", { name: "Claude Code", exact: true }).click();
  const settings = page.getByTestId("agent-configuration-page");
  const configPath = settings.locator('code[title$="settings.json"]');
  const copy = settings.getByRole("button", { name: "复制配置文件路径" });
  await expect(copy).toHaveCount(0);
  await settings.getByRole("tab", { name: /^原生文件/ }).click();
  await expect(configPath).toHaveCSS("white-space", "nowrap");
  await expect(configPath.locator("span").first()).toHaveCSS("text-overflow", "ellipsis");
  await expect(copy).toBeVisible();
  const pathBounds = await configPath.boundingBox();
  expect(pathBounds!.width).toBeGreaterThan(200);
  await settings.getByRole("tab", { name: "常用设置", exact: true }).click();
  const save = settings.getByRole("button", { name: "保存配置", exact: true });
  await expect(save).toHaveCount(0);
  await settings
    .getByRole("combobox", { name: "默认模型", exact: true })
    .fill("inline-model");
  await expect(save).toBeEnabled();
  await expect(settings.getByText("有未保存修改", { exact: true })).toBeVisible();
  await save.click();
  await expect(settings.getByText(/原生配置已保存/)).toBeVisible();
  await expect(save).toHaveCount(0);
  const saved = await (
    await page.request.get(
      app.url + "/api/agent-configuration/profiles/claude/native-config",
    )
  ).json();
  expect(
    parseNativeConfig("claude", await readFile(saved.path, "utf8")).model,
  ).toBe("inline-model");
  await page.getByRole("link", { name: "工作区", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Codex 沙箱", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "审批策略", exact: true }),
  ).toHaveCount(0);
});
