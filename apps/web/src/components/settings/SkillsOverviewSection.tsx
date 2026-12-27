import { useAtomValue } from "@effect/atom-react";
import { SKILL_SOURCE_LABELS, skillsOverview } from "@t3tools/client-runtime/tools-settings";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { Badge } from "../ui/badge";
import { Input } from "../ui/input";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { FoldedSettingsSection } from "./FoldedSettingsSection";
import { SettingsRow } from "./settingsLayout";

interface SkillsScope {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | undefined;
}

/** Folded, as listing the skills makes every agent scan its folders. */
export function SkillsOverviewSection(scope: SkillsScope) {
  const gt = useGT();
  return (
    <FoldedSettingsSection
      id="all-skills"
      title={gt`All skills`}
      summary={gt`What each skill does, where it comes from and which agents have it`}
    >
      <SkillRows {...scope} />
    </FoldedSettingsSection>
  );
}

function SkillRows({ environmentId, projectId }: SkillsScope) {
  const gt = useGT();
  const m = useMessages();
  const [search, setSearch] = useState("");
  const tools = useEnvironmentQuery(
    serverEnvironment.toolsList({ environmentId, input: projectId ? { projectId } : {} }),
    m,
  );
  const sync = useEnvironmentQuery(
    serverEnvironment.skillSyncStatus({ environmentId, input: {} }),
    m,
  );
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));

  const error = tools.error ?? sync.error;
  if (error !== null) {
    return (
      <SettingsRow
        title={gt`Could not load the skills`}
        description={<span role="alert">{error}</span>}
      />
    );
  }
  if (tools.data === null || sync.data === null || providers === null) {
    return <SettingsRow title={gt`Loading skills…`} />;
  }

  const active = providers.filter((provider) => provider.enabled && provider.installed);
  const names = new Map(
    active.map((provider) => [provider.instanceId, provider.displayName ?? provider.driver]),
  );
  const agentNames = (ids: ReadonlyArray<ProviderInstanceId>) =>
    ids.map((id) => names.get(id) ?? id).join(", ");
  const rows = skillsOverview(tools.data.skills, sync.data, [...names.keys()]);
  const needle = search.trim().toLowerCase();
  const shown = rows.filter(({ name, source, description = "" }) =>
    `${name}\n${m(SKILL_SOURCE_LABELS[source])}\n${description}`.toLowerCase().includes(needle),
  );

  return (
    <>
      <SettingsRow
        title={gt`${{ shown: shown.length }} of ${{ total: rows.length }} skills`}
        control={
          <Input
            type="search"
            className="w-full sm:w-80"
            aria-label={gt`Search skills`}
            placeholder={gt`Search skills`}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        }
      />
      {shown.map((skill) => (
        <SettingsRow
          key={skill.name}
          title={
            <span className="flex flex-wrap items-center gap-2">
              <span className="break-all">{skill.name}</span>
              <Badge variant="secondary">{m(SKILL_SOURCE_LABELS[skill.source])}</Badge>
              {skill.enabled ? null : (
                <Badge variant="outline">
                  <T>Hidden</T>
                </Badge>
              )}
            </span>
          }
          description={
            <span className="grid gap-1">
              {skill.description ? (
                <SharedTooltipTrigger
                  render={<span className="line-clamp-2" />}
                  label={<p className="max-w-96 whitespace-pre-wrap">{skill.description}</p>}
                >
                  {skill.description}
                </SharedTooltipTrigger>
              ) : null}
              {skill.providers.length > 0 ? (
                <span className="text-foreground/80">{agentNames(skill.providers)}</span>
              ) : null}
              {skill.missing.length > 0 ? (
                <span className="text-warning-foreground">
                  {gt`Missing in ${{ agents: agentNames(skill.missing) }}`}
                </span>
              ) : null}
            </span>
          }
        />
      ))}
    </>
  );
}
