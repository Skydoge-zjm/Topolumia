import { test, expect } from "@playwright/test";
import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile, access } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import os from "node:os";
import path from "node:path";
import { startMvpServer } from "../../dist/src/server.js";
import { smokeCredentials, stopSmokeApp } from "./support/smoke-app";

for (const damage of [
  "complete", "missing", "corrupt", "block-metadata", "candidate-metadata", "node-metadata", "group-metadata",
] as const) {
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
      const bytes = Buffer.from([0, 255, 10, 97, 0, 31]);
      const asset = await runtime.researchCommands.assets.upload((async function* () { yield bytes; })(), {
        originalName: "material.bin", idempotencyKey: "legacy-attachment",
      }, actor);
      const sourceRef = { kind: "file", value: asset.id, assetId: asset.id };
      const noteTitle = "随项目保留的科研笔记";
      const noteResponse = await page.request.post(app.url + "/api/research-nodes", {
        headers,
        data: { kind: "note", core: { nodeName: noteTitle }, sourceRefs: damage === "node-metadata" ? [sourceRef] : [] },
      });
      expect(noteResponse.status(), await noteResponse.text()).toBe(201);
      const { node: note } = await noteResponse.json();
      const blocks = "/api/research-objects/node/" + encodeURIComponent(note.id) + "/content-blocks";
      let blockId: string | undefined;
      let candidateId: string | undefined;
      let groupId: string | undefined;
      const groupTitle = "随项目保留的节点组";
      if (damage === "candidate-metadata") {
        const candidate = runtime.researchCommands.changes.createCompiled({
          idempotencyKey: "legacy-candidate-attachment", reason: "保留候选附件",
          operations: [{
            op: "addNode", kind: "note", clientRef: "candidate-note", core: { nodeName: "含附件的待审笔记" },
            sourceRefs: [sourceRef],
          }],
        }, actor);
        expect(candidate.assetIds).toEqual([asset.id]);
        candidateId = candidate.id;
      } else if (damage === "group-metadata") {
        const group = await page.request.post(app.url + "/api/research-groups", {
          headers,
          data: { core: { nodeName: groupTitle }, sourceRefs: [sourceRef] },
        });
        expect(group.status(), await group.text()).toBe(201);
        groupId = (await group.json()).group.id;
      } else if (damage !== "node-metadata") {
        const binding = await page.request.post(app.url + blocks, {
          headers,
          data: { type: "file", title: "研究附件", representations: [{ kind: "asset", role: "source", assetId: asset.id }] },
        });
        expect(binding.status(), await binding.text()).toBe(201);
        blockId = (await binding.json()).contentBlock.id;
      }
      const attachment = runtime.researchCommands.assets.assert(asset.id, actor);
      expect(attachment.bindingState).toBe(candidateId ? "pinned" : "attached");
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
      const legacyDatabase = path.join(legacy, "research.sqlite");
      let removedAsset: string | undefined;
      if (damage.endsWith("-metadata")) {
        const copy = new DatabaseSync(legacyDatabase);
        try {
          removedAsset = String(copy.prepare("SELECT body FROM research_assets WHERE project_id=? AND id=?").get(project.id, asset.id)?.body);
          expect(copy.prepare("DELETE FROM research_assets WHERE project_id=? AND id=?").run(project.id, asset.id).changes).toBe(1);
          expect(copy.prepare("PRAGMA integrity_check").get()?.integrity_check).toBe("ok");
          expect(await readFile(legacyAsset)).toEqual(bytes);
        } finally {
          copy.close();
        }
      }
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
      const field = dialog.getByRole("textbox", { name: "服务主机目录", exact: true });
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
        const alert = dialog.getByRole("alert");
        if (removedAsset) {
          await expect(alert).toContainText("缺少附件记录");
          await expect(alert).toContainText(asset.id);
          if (damage === "node-metadata") await expect(alert).toContainText(`节点「${noteTitle}」`);
          if (damage === "group-metadata") await expect(alert).toContainText(`节点组「${groupTitle}」`);
        } else {
          await expect(alert).toContainText(damage === "missing" ? /缺少附件.*material\.bin/ : /内容不完整.*material\.bin/);
        }
        await expect(field).toHaveValue(workspace);
        const retained = await (await page.request.get(endpoint, { headers })).json();
        expect(retained.workspace).toMatchObject({ directory, revision: project.workspace.revision });
        expect(await readFile(manifestFile)).toEqual(manifest);
        expect(await readFile(path.join(backup, assetPath))).toEqual(bytes);
        await expect(access(dataDirectory)).rejects.toMatchObject({ code: "ENOENT" });
        if (removedAsset) {
          expect(await readFile(legacyAsset)).toEqual(bytes);
          const copy = new DatabaseSync(legacyDatabase);
          try {
            copy.prepare("INSERT INTO research_assets(project_id,id,body) VALUES(?,?,?)").run(project.id, asset.id, removedAsset);
          } finally {
            copy.close();
          }
        } else await writeFile(legacyAsset, bytes);
      }
      const adopted = await saveWorkspace();
      expect(adopted.status(), await adopted.text()).toBe(200);
      expect((await adopted.json()).project).toMatchObject({ id: project.id, workspace: { directory: workspace } });
      await expect(dialog).toBeHidden();
      await expect(workspacePanel).toContainText(workspace);
      const result = await page.request.get(app.url + "/api/research-nodes/" + encodeURIComponent(note.id), { headers });
      expect(result.status()).toBe(200);
      const nodeDetail = await result.json();
      expect(nodeDetail.core.nodeName).toBe(noteTitle);
      if (damage === "node-metadata") expect(nodeDetail.sourceRefs).toMatchObject([sourceRef]);
      if (groupId) {
        const group = await page.request.get(app.url + "/api/research-groups/" + encodeURIComponent(groupId), { headers });
        expect(group.status()).toBe(200);
        expect((await group.json()).sourceRefs).toMatchObject([sourceRef]);
      }
      if (blockId) {
        const block = await page.request.get(app.url + blocks + "/" + encodeURIComponent(blockId), { headers });
        expect(block.status()).toBe(200);
        expect((await block.json()).representations).toMatchObject([{ kind: "asset", assetId: asset.id }]);
      }
      if (candidateId) {
        const adoptedRuntime = await app.getRuntime(project.id);
        expect(adoptedRuntime.researchCommands.store.get("candidates", candidateId)?.assetIds).toEqual([asset.id]);
      }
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
