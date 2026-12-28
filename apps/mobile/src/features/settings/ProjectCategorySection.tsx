import {
  projectCategories,
  projectGroupCategory,
} from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { PROJECT_CATEGORY_MAX_LENGTH } from "@t3tools/contracts/settings";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { useProjectCategories } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentsWithScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "./components/SettingsSection";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";

export function ProjectCategorySection({
  members,
}: {
  readonly members: readonly EnvironmentProject[];
}) {
  const gt = useGT();
  const categories = useProjectCategories();
  const { projectGroups } = useSettingsEnvironmentFilter();
  const saved = projectGroupCategory(members, categories) ?? "";
  const others = projectCategories(
    projectGroups.map((group) => ({
      projectKey: group.key,
      memberProjects: group.members.map((member) => member.project),
    })),
    categories,
  ).filter(({ name }) => name.toLowerCase() !== saved.toLowerCase());
  const editableIds = useEnvironmentsWithScope(members, AuthSettingsWriteScope);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "project category update",
    reportFailure: true,
  });
  const [draft, setDraft] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const editable = !isSaving && members.every((member) => editableIds.has(member.environmentId));
  const next = (draft ?? saved).trim();
  const canSave = editable && next !== saved;

  const save = async (category: string) => {
    if (!editable || category === saved) return;
    const patches = new Map<EnvironmentId, Record<ProjectId, string | null>>();
    for (const member of members) {
      patches.set(member.environmentId, {
        ...patches.get(member.environmentId),
        [member.id]: category || null,
      });
    }
    setIsSaving(true);
    const results = await Promise.all(
      Array.from(patches, ([environmentId, projectCategories]) =>
        updateSettings({ environmentId, input: { patch: { projectCategories } } }),
      ),
    );
    setIsSaving(false);
    if (results.every((result) => result._tag !== "Failure")) setDraft(null);
  };

  return (
    <SettingsSection title={gt`Category`}>
      <View className="gap-3 p-4">
        <Text className="text-sm text-foreground-muted">
          {gt`Filter the thread list by category in its Project filter.`}
        </Text>
        <View className="flex-row items-center gap-3">
          <AppTextInput
            accessibilityLabel={gt`Project category`}
            className="min-h-11 min-w-0 flex-1 rounded-xl border-continuous bg-card px-3 text-base text-foreground"
            value={draft ?? saved}
            placeholder={gt`None`}
            maxLength={PROJECT_CATEGORY_MAX_LENGTH}
            onChangeText={setDraft}
            onSubmitEditing={() => void save(next)}
            returnKeyType="done"
            editable={editable}
          />
          {canSave ? (
            <Button
              label={gt`Save`}
              accessibilityHint={gt`Save project category`}
              tone="secondary"
              onPress={() => void save(next)}
            />
          ) : null}
        </View>
        {others.length > 0 ? (
          <View className="flex-row flex-wrap gap-2">
            {others.map(({ name }) => (
              <Chip
                key={name}
                label={name}
                icon="tag"
                accessibilityLabel={gt`Set category to ${{ category: name }}`}
                disabled={!editable}
                onPress={() => void save(name)}
              />
            ))}
          </View>
        ) : null}
      </View>
    </SettingsSection>
  );
}
