import { createFileRoute } from "@tanstack/react-router";
import { BrainSettingsPanel } from "../components/settings/BrainSettingsPanel";

export const Route = createFileRoute("/_chat/settings/brain")({ component: BrainSettingsPanel });
