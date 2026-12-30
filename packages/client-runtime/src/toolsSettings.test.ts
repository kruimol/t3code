import {
  suggestMcpServerName,
  type AgentMcpServer,
  type McpServerConfig,
} from "@t3tools/contracts/agentTools";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { mSource } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import { applySkillSync, isAgentMcpServerInT3, skillsOverview } from "./toolsSettings.ts";

const transport = { type: "http", url: "https://tracker.example/mcp", headers: [] } as const;
const agentServer = (
  name: string,
  serverTransport: AgentMcpServer["transport"] = transport,
): AgentMcpServer => ({
  name,
  transport: serverTransport,
  valuesToEnter: [],
  dropped: [],
  sources: [],
});
const saved: McpServerConfig = { enabled: true, transport };

describe("isAgentMcpServerInT3", () => {
  it("recognizes the numbered name an import picks for a long or reserved name", () => {
    for (const [name, taken] of [
      ["a".repeat(60), new Set(["a".repeat(48)])],
      ["t3-code", new Set(["t3-code-2"])],
    ] as const) {
      const server = agentServer(name);
      const imported = suggestMcpServerName(name, taken);
      expect(isAgentMcpServerInT3(server, { [imported]: saved })).toBe(true);
      expect(
        isAgentMcpServerInT3(server, {
          [imported]: { ...saved, transport: { ...transport, url: "https://other.example/mcp" } },
        }),
      ).toBe(false);
    }
  });

  it("pairs each variable once, ignoring case only in HTTP header names", () => {
    type Variable = { name: string; value: string; sensitive: boolean };
    const http = (headers: ReadonlyArray<Variable>) => ({
      type: "http" as const,
      url: transport.url,
      headers,
    });
    const stdio = (env: ReadonlyArray<Variable>) => ({
      type: "stdio" as const,
      command: "node",
      args: [],
      env,
    });
    const v = (name: string, value: string, sensitive = false) => ({ name, value, sensitive });
    const cases = [
      [
        http([v("Authorization", "", true), v("X-Key", "${KEY}")]),
        http([v("authorization", "", true), v("x-key", "${KEY}")]),
        true,
      ],
      [http([v("X-Key", "${KEY}")]), http([v("x-key", "${OTHER}")]), false],
      [http([v("X", "one"), v("x", "one")]), http([v("x", "one"), v("X", "two")]), false],
      [http([v("X", "", true), v("x", "two")]), http([v("X", "one"), v("x", "two")]), true],
      [stdio([v("API_KEY", "${API_KEY}")]), stdio([v("api_key", "${API_KEY}")]), false],
    ] as const;
    for (const [found, own, expected] of cases) {
      expect(
        isAgentMcpServerInT3(agentServer("s", found), { s: { enabled: true, transport: own } }),
      ).toBe(expected);
    }
  });
});

describe("applySkillSync", () => {
  const environment = (id: string) => ({
    environmentId: EnvironmentId.make(id),
    label: id,
    machine: "desktop" as const,
    online: true,
  });
  const skillSync = { enabled: true, repoUrl: "https://example.com/skills.git" };
  const status = { syncedAt: 1, commit: null, error: null, agents: [], files: [] };

  it("syncs each machine, and names the ones that lack the feature or could not sync", async () => {
    const ran: string[] = [];
    const outcome = await applySkillSync(["good", "old", "broken"].map(environment), skillSync, {
      // An older server drops the setting it doesn't know, so the default comes back.
      updateSettings: async ({ environmentId, input }) =>
        AsyncResult.success({
          ...DEFAULT_SERVER_SETTINGS,
          ...(environmentId === "old" ? {} : { skillSync: input.patch.skillSync }),
        }),
      run: async ({ environmentId }) => {
        ran.push(environmentId);
        return AsyncResult.success({
          ...status,
          error: environmentId === "broken" ? "Sign in to git." : null,
        });
      },
    });
    expect(ran).toEqual(["good", "broken"]);
    expect(outcome.saved.map(({ label }) => label)).toEqual(["good"]);
    expect(outcome.failed.map((entry) => [entry.environment.label, entry.reason(mSource)])).toEqual(
      [
        ["old", "This T3 Code version can't sync skills. Install the fork's build there."],
        ["broken", "Sign in to git."],
      ],
    );
  });
});

describe("skillsOverview", () => {
  const claude = ProviderInstanceId.make("claudeAgent");
  const vibe = ProviderInstanceId.make("vibe");
  const skill = (name: string, providers: ReadonlyArray<ProviderInstanceId>, scope?: string) => ({
    name,
    providers,
    settingsEnabled: true,
    enabled: true,
    ...(scope === undefined ? {} : { scope }),
  });
  const sync = {
    agents: [{ name: "Claude", linked: ["shared", "mine", "broken", "AGENTS.md"], conflicts: [] }],
    files: [{ path: "skills/mine/SKILL.md", content: "" }],
  };

  it("names each skill's source", () => {
    const rows = skillsOverview(
      [
        skill("shared", [vibe, claude], "agent"),
        skill("mine", [claude], "user"),
        skill("audit-suite:full-audit", [claude], "user"),
        skill("review", [claude], "project"),
        skill("own", [claude], "user"),
        skill("vibe:import", [vibe], "agent"),
      ],
      sync,
      [claude, vibe],
    );
    expect(Object.fromEntries(rows.map(({ name, source }) => [name, source]))).toEqual({
      shared: "repository",
      mine: "custom",
      "audit-suite:full-audit": "plugin",
      review: "project",
      own: "personal",
      "vibe:import": "agent",
      broken: "repository",
    });
  });

  it("finds active agents that lack a synced skill, also when every agent does", () => {
    const rows = skillsOverview([skill("shared", [claude]), skill("own", [claude])], sync, [
      claude,
      vibe,
    ]);
    expect(rows.map(({ name, providers, missing }) => [name, providers, missing])).toEqual([
      ["broken", [], [claude, vibe]],
      ["mine", [], [claude, vibe]],
      ["own", [claude], []],
      ["shared", [claude], [vibe]],
    ]);
  });

  it("leaves out agents that are not active", () => {
    const rows = skillsOverview([skill("shared", [claude, vibe]), skill("own", [vibe])], null, [
      claude,
    ]);
    expect(rows.map(({ name, providers }) => [name, providers])).toEqual([["shared", [claude]]]);
  });
});
