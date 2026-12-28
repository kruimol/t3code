import {
  projectCategories,
  projectGroupCategory,
} from "@t3tools/client-runtime/state/project-grouping";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { PROJECT_CATEGORY_MAX_LENGTH } from "@t3tools/contracts/settings";
import { useGT } from "gt-react";
import { useRef, useState } from "react";

import type { SidebarProjectGroupMember } from "../../sidebarProjectGrouping";
import { useProjectCategories } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentsWithScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  Autocomplete,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
  AutocompletePopup,
} from "../ui/autocomplete";
import { SettingsRow } from "./settingsLayout";
import { useSettingsProjectGroups } from "./useSettingsProjectGroups";

export function ProjectCategorySetting({
  members,
}: {
  members: ReadonlyArray<SidebarProjectGroupMember>;
}) {
  const gt = useGT();
  const categories = useProjectCategories();
  const names = projectCategories(useSettingsProjectGroups(), categories).map(({ name }) => name);
  const saved = projectGroupCategory(members, categories) ?? "";
  const editableIds = useEnvironmentsWithScope(members, AuthSettingsWriteScope);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings);
  const [draft, setDraft] = useState<string | null>(null);
  const highlightedRef = useRef(false);
  const cancelledRef = useRef(false);

  const save = async (value: string) => {
    const category = value.trim();
    if (category !== saved) {
      const patches = new Map<EnvironmentId, Record<ProjectId, string | null>>();
      for (const member of members) {
        patches.set(member.environmentId, {
          ...patches.get(member.environmentId),
          [member.id]: category || null,
        });
      }
      await Promise.all(
        Array.from(patches, ([environmentId, projectCategories]) =>
          updateSettings({ environmentId, input: { patch: { projectCategories } } }),
        ),
      );
    }
    setDraft(null);
  };

  return (
    <SettingsRow
      title={gt`Category`}
      description={gt`Filter the sidebar by category in its Projects menu.`}
      control={
        <div className="w-full sm:w-64">
          <Autocomplete
            items={names}
            openOnInputClick
            value={draft ?? saved}
            onItemHighlighted={(item) => {
              highlightedRef.current = item !== undefined;
            }}
            onValueChange={(value, details) => {
              setDraft(value);
              if (details.reason === "item-press") void save(value);
            }}
          >
            <AutocompleteInput
              size="sm"
              aria-label={gt`Project category`}
              placeholder={gt`None`}
              maxLength={PROJECT_CATEGORY_MAX_LENGTH}
              disabled={!members.every((member) => editableIds.has(member.environmentId))}
              onBlur={() => {
                if (cancelledRef.current) cancelledRef.current = false;
                else if (draft !== null) void save(draft);
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (event.key === "Enter" && !highlightedRef.current) event.currentTarget.blur();
                if (event.key === "Escape" && draft !== null) {
                  event.preventDefault();
                  event.stopPropagation();
                  cancelledRef.current = true;
                  setDraft(null);
                  event.currentTarget.blur();
                }
              }}
            />
            {names.length > 0 ? (
              <AutocompletePopup>
                <AutocompleteList>
                  {(name: string) => (
                    <AutocompleteItem key={name} value={name}>
                      <span dir="auto" className="min-w-0 truncate">
                        {name}
                      </span>
                    </AutocompleteItem>
                  )}
                </AutocompleteList>
              </AutocompletePopup>
            ) : null}
          </Autocomplete>
        </div>
      }
    />
  );
}
