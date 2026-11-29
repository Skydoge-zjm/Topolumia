import { test, expect } from "@playwright/test";
import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile, access } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import os from "node:os";
import path from "node:path";
import { startMvpServer } from "../../dist/src/server.js";
import { smokeCredentials, stopSmokeApp } from "./support/smoke-app";

for (const damage of ["complete", "missing", "corrupt"] as const) {
  test(`adopting a ${damage} legacy project copy validates its bound attachment before changing the workspace`, async ({ page }) => {
    const root = await mkdtemp(path.join(os.tmpdir(), "topolumia-browser-adoption-"));
    const stateDirectory = path.join(root, "state");
    const directory = path.join(root, "original-research");
    const workspace = path.join(root, "new-workspace");
    await mkdir(directory);
    await mkdir(workspace);
    const start = () => startMvpServer({
      port: 0, testMode: false, stateDirectory,
      config: {
        project: { workspacesRoot: path.join(root, "workspaces") },
        sourceRefresh: { enabled: false }, curator: { enabled: false }, agentSessions: { profiles: [] },
      },
    });
    let app = await start();
    try {
      const user = app.collaboration.bootstrapAdmin(smokeCredentials);
      expect((await page.request.post(app.url + "/api/auth/login", { data: smokeCredentials })).ok()).toBe(true);
      const created = await page.request.post(app.url + "/api/projects", {
        data: { name: "保留的研究项目", workspace: { kind: "local", directory } },
      });
      expect(created.status(), await created.text()).toBe(201);
      const { project } = await created.json();
      const headers = { "x-rw-project-id": project.id };
      const runtime = await app.getRuntime(project.id);
      const actor = app.collaboration.actorForUser(user.id, project.id);
      const note = runtime.researchNodes.createNode("note", { nodeName: "随项目保留的科研笔记" }, actor).node;
      const bytes = Buffer.from([0, 255, 10, 97, 0, 31]);
      const asset = await runtime.researchCommands.assets.upload((async function* () { yield bytes; })(), {
        originalName: "material.bin", idempotencyKey: "legacy-attachment",
      }, actor);
      const blocks = "/api/research-objects/node/" + encodeURIComponent(note.id) + "/content-blocks";
      const binding = await page.request.post(app.url + blocks, {
        headers,
        data: { type: "file", title: "研究附件", representations: [{ kind: "asset", role: "source", assetId: asset.id }] },
      });
      expect(binding.status(), await binding.text()).toBe(201);
      const { contentBlock } = await binding.json();
      const attachment = runtime.researchCommands.assets.assert(asset.id, actor);
      expect(attachment.bindingState).toBe("attached");
      const dataDirectory = path.dirname(runtime.projectData.filePath);
      const assetPath = path.relative(dataDirectory, runtime.researchCommands.assets.file(attachment));
      const accountsFile = app.collaboration.filePath;

      // Reproduce a registered project from the release that kept data next to its workspace.
      await app.close();
      const legacy = path.join(directory, ".topolumia");
      const backup = path.join(root, "backup");
      await cp(dataDirectory, legacy, { recursive: true });
      await rename(dataDirectory, backup);
      const legacyAsset = path.join(legacy, assetPath);
      if (damage === "missing") await rm(legacyAsset);
      if (damage === "corrupt") await writeFile(legacyAsset, Buffer.alloc(bytes.length));
      const manifestFile = path.join(legacy, "project.json");
      const manifest = await readFile(manifestFile);
      const registry = new DatabaseSync(accountsFile);
      try {
        registry.prepare("UPDATE projects SET data_initialized=0 WHERE id=?").run(project.id);
        registry.prepare("UPDATE project_workspaces SET body=json_set(body,'$.storageVersion',1) WHERE project_id=?").run(project.id);
      } finally {
        registry.close();
      }

      app = await start();
      expect((await page.request.post(app.url + "/api/auth/login", { data: smokeCredentials })).ok()).toBe(true);
      await page.addInitScript(id => localStorage.setItem("research-workbench-project", id), project.id);
      await page.goto(app.url + "/#/settings/workspace");
      const workspacePanel = page.getByRole("region", { name: "项目工作目录", exact: true });
      await expect(workspacePanel).toContainText(directory);
      await workspacePanel.getByRole("button", { name: "更改目录", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "项目工作目录" });
      const field = dialog.getByRole("textbox", { name: "本机目录", exact: true });
      await field.fill(workspace);
      await field.blur();
      await expect(dialog.getByText("目录可访问", { exact: true })).toBeVisible();
      const endpoint = app.url + "/api/project-workspaces";
      const saveWorkspace = async () => {
        const response = page.waitForResponse(item => item.url() === endpoint && item.request().method() === "PATCH");
        await dialog.getByRole("button", { name: "保存工作目录", exact: true }).click();
        return response;
      };

      if (damage !== "complete") {
        const rejected = await saveWorkspace();
        expect(rejected.status()).toBe(422);
        expect((await rejected.json()).error.code).toBe("PROJECT_DATA_ASSET_INVALID");
        await expect(dialog.getByRole("alert")).toContainText(damage === "missing" ? /缺少附件.*material\.bin/ : /内容不完整.*material\.bin/);
        await expect(field).toHaveValue(workspace);
        const retained = await (await page.request.get(endpoint, { headers })).json();
        expect(retained.workspace).toMatchObject({ directory, revision: project.workspace.revision });
        expect(await readFile(manifestFile)).toEqual(manifest);
        expect(await readFile(path.join(backup, assetPath))).toEqual(bytes);
        await expect(access(dataDirectory)).rejects.toMatchObject({ code: "ENOENT" });
        await writeFile(legacyAsset, bytes);
      }
      const adopted = await saveWorkspace();
      expect(adopted.status(), await adopted.text()).toBe(200);
      expect((await adopted.json()).project).toMatchObject({ id: project.id, workspace: { directory: workspace } });
      await expect(dialog).toBeHidden();
      await expect(workspacePanel).toContainText(workspace);
      const result = await page.request.get(app.url + "/api/research-nodes/" + encodeURIComponent(note.id), { headers });
      expect(result.status()).toBe(200);
      expect(await result.text()).toContain("随项目保留的科研笔记");
      const block = await page.request.get(app.url + blocks + "/" + encodeURIComponent(contentBlock.id), { headers });
      expect(block.status()).toBe(200);
      expect((await block.json()).representations).toMatchObject([{ kind: "asset", assetId: asset.id }]);
      const download = await page.request.get(app.url + "/api/research/assets/" + encodeURIComponent(asset.id) + "/content", { headers });
      expect(download.status()).toBe(200);
      expect(await download.body()).toEqual(bytes);
      expect(await readFile(legacyAsset)).toEqual(bytes);
      expect(await readFile(manifestFile)).toEqual(manifest);
    } finally {
      await stopSmokeApp(app, root);
    }
  });
}
