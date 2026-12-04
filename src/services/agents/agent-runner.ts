import type {
  AgentAdapterContract,
  AgentDriverOptions,
  AgentProcess,
  AgentResearchAccess,
  AgentRuntimeIdentity,
  AgentStartInput,
  AgentStartResult,
} from "../../domain/agents/agent-types.js";
import path from "node:path";
import { stat } from "node:fs/promises";
import { buildResearchMcpBinding } from "../../agent/research-mcp-binding.js";
import { ACADEMIC_DISCUSSION_GUIDANCE } from "../../domain/agents/session-prompt.js";
import { verifyResearchMcp } from "../../mcp/research-probe.js";
import type { AgentProfileRegistry } from "./agent-profile-registry.js";
import { AppError } from "../../lib/errors.js";

type ProfileRegistry = Pick<AgentProfileRegistry, "createAdapter" | "descriptors">;
type StartInput = {
  profileId: string;
  identity: AgentRuntimeIdentity;
  researchAccess?: AgentResearchAccess;
  driver: AgentDriverOptions;
  session: Omit<AgentStartInput, "researchMcp">;
  checkActive: () => void;
  signal: AbortSignal;
  onProcess: (process: AgentProcess, profile: AgentAdapterContract["profile"]) => void;
};

export interface AgentRunner {
  descriptors: ProfileRegistry["descriptors"];
  start(input: StartInput): Promise<AgentStartResult>;
  readSnapshot(profileId: string, driver: AgentDriverOptions, nativeSessionId: string | null): Promise<unknown>;
}

export class LocalAgentRunner implements AgentRunner {
  constructor(
    private registry?: ProfileRegistry,
    private locations?: { cwd: string; filesRoot: string },
  ) {}

  descriptors(options?: { refresh?: boolean }) {
    return this.registry?.descriptors(options) ?? Promise.resolve([]);
  }

  private createAdapter(profileId: string, driver: AgentDriverOptions) {
    if (!this.registry) throw new AppError("AGENT_PROFILE_NOT_FOUND", "没有找到指定的 Agent profile。", { status: 404 });
    return this.registry.createAdapter(profileId, driver);
  }

  private binding(access: AgentResearchAccess, identity: AgentRuntimeIdentity, transfersRoot?: string) {
    if (!this.locations) throw new Error("Agent runner workspace and files directory are required.");
    return buildResearchMcpBinding({ ...access, ...identity, ...this.locations, transfersRoot });
  }

  probeResearch(access: AgentResearchAccess, identity: AgentRuntimeIdentity) {
    return verifyResearchMcp(this.binding(access, identity));
  }

  async start({ profileId, identity, researchAccess, driver, session, checkActive, onProcess, signal }: StartInput) {
    const cwd = this.locations?.cwd ?? session.cwd;
    if (cwd && !(await stat(cwd).catch(() => null))?.isDirectory())
      throw new AppError("AGENT_WORKSPACE_UNAVAILABLE", "Agent 工作区不可用，请检查目录或重新绑定。", { status: 409 });
    checkActive();
    const transfersRoot = this.locations && path.join(this.locations.cwd, ".topolumia-transfer");
    const researchMcp = researchAccess ? this.binding(researchAccess, identity, transfersRoot) : null;
    if (researchMcp) await verifyResearchMcp(researchMcp, signal);
    checkActive();
    const adapter = await this.createAdapter(profileId, driver);
    try {
      checkActive();
      onProcess(adapter, adapter.profile);
      const started = await adapter.start({
        ...session,
        cwd,
        developerInstructions: [researchMcp?.instructions ?? ACADEMIC_DISCUSSION_GUIDANCE, session.developerInstructions].filter(Boolean).join("\n\n"),
        researchMcp,
      });
      checkActive();
      const commands = started.commands ?? await adapter.listCommands?.() ?? [];
      checkActive();
      return {
        ...started,
        capabilities: {
          ...started.capabilities,
          commands,
          ...(researchMcp?.skillDelivery ? { researchSkill: researchMcp.skillDelivery } : {}),
        },
      };
    } catch (error) {
      await adapter.close().catch(() => {});
      throw error;
    }
  }

  async readSnapshot(profileId: string, driver: AgentDriverOptions, nativeSessionId: string | null) {
    const adapter = await this.createAdapter(profileId, driver);
    try {
      return await adapter.readSnapshot!({ nativeSessionId });
    } finally {
      await adapter.close().catch(() => {});
    }
  }
}
