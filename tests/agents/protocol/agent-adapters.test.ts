import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { CodexAgentAdapter } from "../../../src/adapters/agents/codex/codex-agent-adapter.js";
import { ClaudeCodeAgentAdapter } from "../../../src/adapters/agents/claude/claude-code-agent-adapter.js";
import { AgentProfileRegistry } from "../../../src/services/agents/agent-profile-registry.js";
import { buildResearchMcpBinding } from "../../../src/agent/research-mcp-binding.js";
import { ACADEMIC_DISCUSSION_GUIDANCE } from "../../../src/domain/agents/session-prompt.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const codexFixture = path.join(root, "fixtures", "native", "codex-app-server.js");
const claudeFixture = path.join(root, "fixtures", "native", "claude-cli.js");

test("the research binding delivers the reading Skill through a usable hash-free path", async t => {
  const filesRoot = await mkdtemp(path.join(os.tmpdir(), "topolumia-reading-skill-"));
  t.after(() => rm(filesRoot, { recursive: true, force: true }));
  const binding = buildResearchMcpBinding({
    baseUrl: "http://127.0.0.1", projectId: "sample", sessionToken: "fixture",
    filesRoot, cwd: filesRoot, runtimeInstanceId: "reading-test",
  });
  const entry = path.join(filesRoot, "agent-skills", "reading-test", "topolumia-paper-reading", "SKILL.md");
  assert.ok(binding.instructions.includes(entry));
  assert.deepEqual(await readFile(entry), await readFile(path.join(root, "src/agent/skills/topolumia-paper-reading/SKILL.md")));
  assert.match(binding.skillDelivery.bundleHash, /^[a-f0-9]{64}$/);
  assert.doesNotMatch(binding.instructions, /[a-f0-9]{64}/i);
  assert.equal(binding.instructions.split(ACADEMIC_DISCUSSION_GUIDANCE).length, 2);
});

test("AgentProfileRegistry selects separate product adapters by profile driver", async () => {
  const registry = new AgentProfileRegistry({
    agentSessions: {
      requestTimeoutMs: 2_000,
      managedWrappersRoot: path.join(root, "managed-wrappers"),
      profiles: [
        { id: "codex", label: "Codex", provider: "codex", driver: "codex-app-server", command: process.execPath, args: [codexFixture] },
        { id: "claude", label: "Claude Code", provider: "claude", driver: "claude-cli-stream", command: process.execPath, launcherArgs: [claudeFixture] },
      ],
    },
  });
  const codex = await registry.createAdapter("codex", { onEvent: () => {} });
  const claude = await registry.createAdapter("claude", { onEvent: () => {} });
  assert.ok(codex instanceof CodexAgentAdapter);
  assert.ok(claude instanceof ClaudeCodeAgentAdapter);
});

test("profile descriptors include a configured custom default model in session choices", async () => {
  const registry = new AgentProfileRegistry({ agentSessions: { profiles: [{ id: "custom-codex", label: "Codex", provider: "codex", command: process.execPath,
    model: "fixture-project-model", models: [{ id: "gpt-6-luna", label: "6 Luna" }] }] } });
  const [profile] = await registry.descriptors();
  assert.equal(profile.model, "fixture-project-model");
  assert.ok(profile.models.some(model => model.id === "fixture-project-model"));
});

test("CodexAgentAdapter wraps the Codex driver and preserves normalized events", async () => {
  const events = [];
  const adapter = new CodexAgentAdapter({
    id: "fixture-codex",
    label: "Fixture Codex",
    provider: "codex",
    command: process.execPath,
    args: [codexFixture],
    model: "gpt-5.6-luna",
  }, { requestTimeoutMs: 2_000, onEvent: (event) => events.push(event) });
  const started = await adapter.start({ cwd: root });
  assert.equal(started.nativeSessionId, "fixture-codex-thread");
  const result = await adapter.prompt({ turnId: "turn-adapter-codex", content: [{ type: "text", text: "检查当前实验" }] });
  assert.equal(result.stopReason, "end_turn");
  assert.ok(events.some((event) => event.type === "assistant.message.delta"));
  await adapter.close();
});

test("ClaudeCodeAgentAdapter wraps Claude Code and supports a resumed native id", async () => {
  const events = [];
  const nativeSessionId = "fixture-claude-resumed";
  const adapter = new ClaudeCodeAgentAdapter({
    id: "fixture-claude",
    label: "Fixture Claude",
    provider: "claude",
    command: process.execPath,
    launcherArgs: [claudeFixture],
    allowedTools: ["Read"],
  }, { requestTimeoutMs: 2_000, onEvent: (event) => events.push(event) });
  const started = await adapter.start({ cwd: root, resumeThreadId: nativeSessionId });
  assert.equal(started.nativeSessionId, nativeSessionId);
  const result = await adapter.prompt({ turnId: "turn-adapter-claude", content: [{ type: "text", text: "继续检查" }] });
  assert.equal(result.stopReason, "end_turn");
  assert.ok(events.some((event) => event.type === "assistant.message.delta"));
  await adapter.close();
});
