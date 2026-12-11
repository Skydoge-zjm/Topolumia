import { test, expect, type Page } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startMvpServer } from "../../dist/src/server.js";

const credentials = { username: "overview", password: "Research-Overview-2026!" };
let app: Awaited<ReturnType<typeof startMvpServer>>;
let root: string;

test.beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "topolumia-overview-"));
  app = await startMvpServer({
    port: 0,
    stateDirectory: path.join(root, "state"),
    testMode: false,
    config: {
      project: { root: path.join(root, "project"), workspacesRoot: path.join(root, "workspaces") },
      sourceRefresh: { enabled: false },
      curator: { enabled: false },
      agentSessions: {
        profiles: [{
          id: "overview-fixture", label: "Overview Agent", provider: "fixture", driver: "acp-stdio",
          command: process.execPath, args: [path.resolve("dist/fixtures/acp/research-agent.js")],
        }],
      },
    },
  });
  app.collaboration.bootstrapAdmin(credentials);
});

test.afterEach(async () => {
  await app?.close();
  if (root) await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

async function openOverview(page: Page) {
  await page.goto(app.url + "/#/overview");
  await expect(page.getByRole("heading", { name: "研究总览" })).toBeVisible();
  await expect(page.getByRole("region", { name: "研究目标" })).toBeVisible();
}

async function signIn(page: Page) {
  const response = await page.request.post(app.url + "/api/auth/login", { data: credentials });
  expect(response.ok(), await response.text()).toBe(true);
  await page.addInitScript(id => localStorage.setItem("research-workbench-project", id), app.config.project.id);
}

async function relate(page: Page, from: string, to: string, type: string) {
  const { nodes } = await (await page.request.get(app.url + "/api/topology")).json();
  const revision = (id: string) => Number(nodes.find((node: { id: string }) => node.id === id)?.data?.researchRevision ?? 1);
  const response = await page.request.post(app.url + "/api/research-relations", {
    data: {
      from: { kind: "node", id: from }, to: { kind: "node", id: to }, type,
      expectedEndpointRevisions: [from, to].map(id => ({ object: { kind: "node", id }, revision: revision(id) })),
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
}

test("a fresh project starts from its goal and three research actions", async ({ page }) => {
  await page.goto(app.url + "/#/overview");
  await expect(page.getByRole("heading", { name: "登录研究工作台" })).toBeVisible();
  await page.getByLabel("用户名").fill(credentials.username);
  await page.getByLabel("密码").fill(credentials.password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page.getByRole("heading", { name: "项目列表", exact: true })).toBeVisible();
  await page.getByRole("button", { name: app.config.project.name, exact: true }).click();
  await expect(page.getByRole("region", { name: "研究目标" })).toBeVisible();

  const kickoff = page.getByRole("region", { name: "开始研究" });
  await expect(kickoff.getByRole("link")).toHaveCount(3);
  await expect(page.getByRole("region", { name: "待你拍板" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "下一步计划" })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(kickoff.getByRole("link", { name: "发起 Agent 会话" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);

  await kickoff.getByRole("link", { name: "导入文献" }).click();
  await expect(page).toHaveURL(/\/topology\/new\?kind=paper$/);
  await expect(page.getByRole("textbox", { name: "论文标题" })).toBeVisible();
  await openOverview(page);
  await kickoff.getByRole("link", { name: "新建实验" }).click();
  await expect(page).toHaveURL(/\/topology\/new\?kind=experiment$/);
  await expect(page.getByRole("textbox", { name: "摘要" })).toBeVisible();
  await openOverview(page);
  await kickoff.getByRole("link", { name: "发起 Agent 会话" }).click();
  await expect(page.getByRole("textbox", { name: "研究消息" })).toBeVisible();
});

test("the overview saves a goal, picks up research, and completes a real record action", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const user = app.collaboration.userByUsername(credentials.username);
  const actor = app.collaboration.actorForUser(user!.id, app.config.project.id);
  const runtime = app.runtimes.get(app.config.project.id)!;
  const make = (kind: string, nodeName: string) => runtime.researchNodes.createNode(kind, { nodeName }, actor).node.id;
  const experiment = make("experiment", "Ablation G1");
  const hypothesis = make("note", "Conditioning is the main effect");
  const alternative = make("note", "Seed variance explains the gain");
  make("paper", "Unlinked survey");
  const record = runtime.records.save({
    type: "experimentReview", title: "G1 experiment review", decisions: ["The gain needs another seed."],
    actions: [{ text: "Rerun G1 with three seeds", assignee: "Lin", dueDate: "2020-10-10" }],
  }, actor);
  runtime.records.save({ type: "experimentReview", title: "Blank review", body: "\u3000\n", decisions: ["\t"] }, actor);
  runtime.records.save({ type: "progress", title: "Cancelled work", status: "cancelled", actions: [{ text: "Ignore cancelled work", dueDate: "2020-01-01" }] }, actor);
  const planned = (offset: number, title: string) => runtime.records.save({
    type: "meeting", title, status: "planned", scheduledAt: new Date(Date.now() + offset * 60_000).toISOString(),
  }, actor);
  planned(90, "Third meeting");
  const second = planned(60, "Second meeting");
  const first = planned(30, "First meeting");
  planned(-10, "Past meeting");
  await signIn(page);
  await relate(page, experiment, hypothesis, "depends_on");
  await relate(page, alternative, hypothesis, "contradicts");
  await page.setViewportSize({ width: 1360, height: 980 });
  await openOverview(page);
  const rail = page.getByRole("complementary", { name: "项目概况与动态" });
  const nav = rail.getByRole("navigation", { name: "科研对象与关系" });
  await expect(nav.getByRole("link", { name: "文献 1" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "科研关系 2" })).toBeVisible();
  await page.getByRole("button", { name: "前往2 项待你拍板", exact: true }).click();
  await expect(page.getByRole("region", { name: "项目工作目录" })).toHaveCount(0);
  const inbox = page.getByRole("region", { name: "待你拍板" });
  await expect(inbox).toBeFocused();
  await expect(inbox.getByText("实验前提受质疑")).toBeVisible();
  await expect(inbox.getByText("存在反驳")).toBeVisible();
  const outputs = page.getByRole("region", { name: "关键笔记与实验" });
  await expect(outputs).toContainText("The gain needs another seed.");
  await expect(outputs).toContainText("Seed variance explains the gain");
  await expect(outputs).not.toContainText("Blank review");
  await expect(outputs).not.toContainText(/Conditioning is the main effect|Ablation G1/);
  const activity = rail.getByRole("region", { name: "近期动态" });
  await expect(activity.getByRole("listitem")).toHaveCount(4);
  await expect(activity.getByRole("link", { name: /Conditioning is the main effect/ })).toContainText("调整了科研对象");
  await expect(activity.locator("strong").filter({ hasText: "Conditioning is the main effect" }).first()).toBeVisible();
  expect((await rail.boundingBox())!.x).toBeGreaterThan((await outputs.boundingBox())!.x + (await outputs.boundingBox())!.width);

  await page.getByRole("button", { name: "编辑研究目标" }).click();
  const goal = page.getByRole("textbox", { name: "研究目标" });
  await goal.fill("Check whether conditioning improves precision at low steps.");
  const concurrent = await page.request.patch(app.url + "/api/research-overview/goal", { data: { goal: "A colleague's research question", expectedGoal: "" } });
  expect(concurrent.ok(), await concurrent.text()).toBe(true);
  await page.getByRole("button", { name: "保存目标" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "研究目标在编辑期间更新了" })).toContainText("A colleague's research question");
  await expect(goal).toHaveValue("Check whether conditioning improves precision at low steps.");
  await page.getByRole("button", { name: "保留我的草稿" }).click();
  await page.getByRole("button", { name: "保存目标" }).click();
  await expect(page.getByRole("region", { name: "研究目标" })).toContainText("Check whether conditioning improves precision at low steps.");
  await page.reload();
  await expect(page.getByRole("region", { name: "研究目标" })).toContainText("Check whether conditioning improves precision at low steps.");

  const plan = page.getByRole("region", { name: "下一步计划" });
  await expect(plan.getByText("已逾期")).toBeVisible();
  const overview = await (await page.request.get(app.url + "/api/research-overview")).json();
  expect(overview.upcoming.map((item: { id: string }) => item.id)).toEqual([first.id, second.id]);
  expect(overview.actions.map((item: { text: string }) => item.text)).toEqual(["Rerun G1 with three seeds"]);
  await plan.getByRole("button", { name: "添加下一步" }).click();
  await plan.getByRole("textbox", { name: "添加下一步" }).fill("Check that all seeds use the same checkpoint");
  await plan.getByRole("button", { name: "添加", exact: true }).click();
  await expect(plan.getByRole("checkbox", { name: "完成 Check that all seeds use the same checkpoint" })).toBeVisible();
  await plan.getByRole("checkbox", { name: "完成 Rerun G1 with three seeds" }).click();
  await expect(plan.getByRole("checkbox", { name: "完成 Rerun G1 with three seeds" })).toHaveCount(0);
  expect(runtime.records.get(record.id).actions[0].status).toBe("done");
  await expect(plan.getByRole("link", { name: "Check that all seeds use the same checkpoint" })).toBeVisible();

  await page.getByRole("link", { name: "设置", exact: true }).click();
  await page.getByText("深色", { exact: true }).click();
  await expect(page.getByRole("radio", { name: "深色" })).toBeChecked();
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
  await page.getByRole("link", { name: "研究总览", exact: true }).click();
  await expect(page.getByRole("region", { name: "下一步计划" })).toBeVisible();
  const pageBar = page.locator("main .wb-page-bar");
  await expect(pageBar).toHaveCSS("height", "44px");
  await expect(pageBar).toHaveCSS("padding-inline-start", "24px");
  await expect(pageBar).toHaveCSS("padding-inline-end", "24px");
  const primaryColor = await pageBar.getByRole("link", { name: "发起会话", exact: true })
    .evaluate(button => getComputedStyle(button).backgroundColor);
  await page.getByRole("link", { name: "研究记录", exact: true }).click();
  await expect(pageBar.getByRole("link", { name: "新建记录", exact: true })).toHaveCSS("background-color", primaryColor);
  await openOverview(page);
  await page.setViewportSize({ width: 390, height: 920 });
  await expect(pageBar).toHaveCSS("height", "44px");
  await expect(pageBar).toHaveCSS("padding-inline-start", "14px");
  expect((await rail.boundingBox())!.y).toBeGreaterThan((await outputs.boundingBox())!.y + (await outputs.boundingBox())!.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  await page.setViewportSize({ width: 1360, height: 980 });

  await nav.getByRole("link", { name: "文献 1" }).click();
  const types = page.getByRole("group", { name: "显示的节点类型" });
  await expect(types.getByRole("button", { name: /文献/ })).toHaveAttribute("aria-pressed", "true");
  await expect(types.getByRole("button", { name: /实验/ })).toHaveAttribute("aria-pressed", "false");
  await openOverview(page);
  await nav.getByRole("link", { name: "科研关系 2" }).click();
  await expect(page.getByRole("combobox", { name: "按关联筛选" })).toContainText("有关系的对象");
  await page.getByRole("combobox", { name: "按关联筛选" }).click();
  await page.getByRole("option", { name: "未接入的节点" }).click();
  await expect(page.getByRole("combobox", { name: "按关联筛选" })).toContainText("未接入的节点");
  await expect(page.locator(".research-graph-node-main")).toContainText("Unlinked survey");
  expect(errors).toEqual([]);
});

test("a fifth output remains visible when the four newer notes need decisions", async ({ page }) => {
  const user = app.collaboration.userByUsername(credentials.username)!;
  const actor = app.collaboration.actorForUser(user.id, app.config.project.id);
  const runtime = await app.getRuntime(app.config.project.id);
  const eligible = runtime.researchNodes.createNode("note", { nodeName: "Keep the older confirmed note" }, actor).node;
  const store = runtime.researchCommands.store;
  store.put("nodes", eligible.id, { ...store.get("nodes", eligible.id)!, updatedAt: "2020-01-01T00:00:00.000Z" });
  const source = runtime.researchNodes.createNode("paper", { nodeName: "Contradictory evidence" }, actor).node;
  await signIn(page);
  for (let index = 1; index <= 4; index++) {
    const note = runtime.researchNodes.createNode("note", { nodeName: `Newer note ${index}` }, actor).node;
    await relate(page, source.id, note.id, "contradicts");
  }
  const overview = await (await page.request.get(app.url + "/api/research-overview")).json();
  expect(overview.artifacts.map((item: { id: string }) => item.id)).toEqual([eligible.id]);
  await openOverview(page);
  await expect(page.getByRole("region", { name: "待你拍板" }).getByRole("listitem")).toHaveCount(4);
  const outputs = page.getByRole("region", { name: "关键笔记与实验" });
  await expect(outputs.getByRole("link", { name: /Keep the older confirmed note/ })).toBeVisible();
  await expect(outputs.getByRole("link", { name: /Newer note/ })).toHaveCount(0);
});

test("the decision inbox opens the actual candidate and pending approval", async ({ page }) => {
  await signIn(page);
  const user = app.collaboration.userByUsername(credentials.username);
  const actor = app.collaboration.actorForUser(user!.id, app.config.project.id);
  const runtime = app.runtimes.get(app.config.project.id)!;
  runtime.researchCommands.changes.createCompiled({
    idempotencyKey: "overview-candidate",
    reason: "补充对照实验检查清单",
    operations: [{ op: "addNode", clientRef: "note", kind: "note", core: { nodeName: "Prior run checklist" } }],
  }, actor);
  const endpoint = app.url + "/api/agent-sessions";
  const created = await page.request.post(endpoint, { data: { profileId: "overview-fixture", title: "Check experiment settings" } });
  expect(created.ok(), await created.text()).toBe(true);
  const session = await created.json();
  await openOverview(page);
  const candidateLink = page.getByRole("link", { name: "审阅变更 · 补充对照实验检查清单" });
  await candidateLink.click();
  const drawer = page.getByRole("complementary", { name: "研究面板" });
  await expect(drawer.getByText("补充对照实验检查清单", { exact: true })).toBeVisible();
  await drawer.getByRole("button", { name: "关闭研究面板" }).click();
  const composer = page.getByRole("textbox", { name: "研究消息" });
  await composer.fill("审批 command");
  await composer.press("Enter");
  await expect(page.locator(".agent-approval.is-pending")).toBeVisible();
  await openOverview(page);

  await expect(page.getByRole("region", { name: "待你拍板" })).toContainText("等待审批");
  await expect(page.getByRole("region", { name: "最近会话" }).getByRole("link", { name: /Check experiment settings/ })).toHaveCount(0);
  await page.getByRole("link", { name: "打开会话 · Check experiment settings" }).click();
  await expect(page.locator(".agent-approval.is-pending")).toBeVisible();
  await page.getByRole("button", { name: "允许本次", exact: true }).click();
  await expect(page.locator(".conversation-status")).toHaveAttribute("data-session-status", "ready");
  await expect(page.locator(".message-body").filter({ hasText: "现阶段只能记录" })).toBeVisible();
  const summaries = endpoint + "?view=summary";
  const staleList = await (await page.request.get(summaries)).json();
  await page.route(summaries, route => route.fulfill({ json: staleList }));
  const another = await page.request.post(endpoint, { data: { profileId: "overview-fixture", title: "Another research session" } });
  expect(another.ok(), await another.text()).toBe(true);
  const anotherId = encodeURIComponent((await another.json()).id);
  const detail = endpoint + "/" + anotherId;
  let releaseDetail!: () => void;
  const delay = new Promise<void>(resolve => { releaseDetail = resolve; });
  await page.route(detail, async route => { await delay; await route.continue(); }, { times: 1 });
  const requested = page.waitForRequest(request => request.url() === detail && request.method() === "GET", { timeout: 6000 });
  try {
    await page.goto(app.url + "/#/agents?session=" + anotherId);
    await requested;
    await expect(page).toHaveURL(new RegExp("session=" + anotherId + "$"));
  } finally {
    releaseDetail();
  }
  const anotherHeading = page.getByRole("heading", { name: "Another research session", exact: true });
  const rail = page.locator(".session-rail");
  await expect(anotherHeading).toBeVisible();
  await expect(page).toHaveURL(/#\/agents$/);
  await expect(rail).not.toContainText("Another research session");
  await page.unroute(summaries);
  await expect(rail).toContainText("Another research session", { timeout: 10000 });
  await expect(anotherHeading).toBeVisible();
  await openOverview(page);
  const recent = page.getByRole("region", { name: "最近会话" }).getByRole("link", { name: /Check experiment settings/ });
  await expect(recent).toContainText("现阶段只能记录");
  await expect(recent).toHaveAttribute("href", new RegExp("session=" + session.id + "&message="));
  await recent.click();
  await expect(page.getByRole("heading", { name: "Check experiment settings" })).toBeVisible();
  await expect(page.locator(".message-body").filter({ hasText: "现阶段只能记录" })).toBeInViewport();
  await page.getByRole("link", { name: "研究总览", exact: true }).click();
  await page.getByRole("link", { name: "发起会话", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Check experiment settings" })).toHaveCount(0);
});
