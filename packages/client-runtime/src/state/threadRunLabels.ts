import type { RunId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import type { M } from "gt-i18n";

import {
  formatCompactRelativeElapsed,
  formatRelativeElapsed,
  relativeTimeElapsedMs,
} from "../relativeTime.ts";
import { formatWorkingDurationLabel, type ThreadRunSummary } from "./models.ts";

/** Claude Code's spinner words, minus those too long for a thread row. Never translated. */
const WORKING_WORDS = (
  "Baking Beaming Billowing Blanching Brewing Cascading Catapulting Channeling Churning " +
  "Clauding Cogitating Composing Concocting Cooking Crafting Cultivating Deciphering Doodling " +
  "Drizzling Ebbing Fermenting Finagling Fluttering Forging Frolicking Frosting Galloping " +
  "Garnishing Germinating Grooving Hatching Honking Ideating Imagining Improvising Incubating " +
  "Infusing Julienning Kneading Leavening Levitating Marinating Meandering Misting Moonwalking " +
  "Moseying Mustering Nesting Noodling Orbiting Percolating Perusing Pondering Pouncing " +
  "Puttering Puzzling Ruminating Scampering Schlepping Scrambling Scurrying Seasoning " +
  "Shimmying Simmering Sketching Slithering Smooshing Spinning Sprouting Stewing Swirling " +
  "Swooping Tempering Thundering Tinkering Twisting Unfurling Vibing Waddling Warping Whirring " +
  "Whisking Wibbling Wrangling Zesting Zigzagging"
).split(" ");
const WORD_MS = 10_000;
/** Jumps through the alphabetical list, so neighboring words do not follow each other. */
const WORD_STEP = 37;

/** The part of `elapsedMs` that picks the word. A ticking word redraws only when this changes. */
export function workingWordShownMs(elapsedMs: number): number {
  return Math.max(0, Math.floor(elapsedMs / WORD_MS)) * WORD_MS;
}

/** The word for work that began at `startedMs`; count on the server's clock so devices agree. */
export function resolveWorkingWord(startedMs: number, elapsedMs: number): string {
  const slot = workingWordShownMs(elapsedMs) / WORD_MS;
  const first = Math.floor(startedMs / 1_000);
  return WORKING_WORDS[(first + slot * WORD_STEP) % WORKING_WORDS.length] ?? "";
}

type RunTimes = Pick<ThreadRunSummary, "startedAt" | "completedAt"> | null | undefined;

/** How long the thread's last run took, or null while it runs or when its times are unknown. */
export function resolveLastRunDurationMs(run: RunTimes): number | null {
  const elapsedMs = Date.parse(run?.completedAt ?? "") - Date.parse(run?.startedAt ?? "");
  return elapsedMs >= 0 ? elapsedMs : null;
}

/** "10m ago · 2m" with the last run's length, or "10m" without one. */
export function formatThreadTimeLabel(
  timestamp: string,
  latestRun: RunTimes,
  resolve: M,
  nowMs: number,
): string {
  const elapsedMs = relativeTimeElapsedMs(timestamp, nowMs);
  return elapsedMs === null
    ? ""
    : formatThreadTimeLabelParts(elapsedMs, resolveLastRunDurationMs(latestRun), resolve);
}

export function formatThreadTimeLabelParts(
  elapsedMs: number,
  runMs: number | null,
  resolve: M,
): string {
  return runMs === null
    ? formatCompactRelativeElapsed(elapsedMs, resolve)
    : `${formatRelativeElapsed(elapsedMs, resolve).label} · ${formatWorkingDurationLabel(runMs, resolve)}`;
}

/** " · 2m" for a finished run of a loaded thread, or "" while it runs or is not loaded. */
export function formatRunLengthSuffix(
  runs: ReadonlyArray<Pick<OrchestrationV2Run, "id" | "startedAt" | "completedAt">> | undefined,
  runId: RunId | null | undefined,
  resolve: M,
): string {
  const run = runId == null ? undefined : runs?.find((candidate) => candidate.id === runId);
  if (!run?.startedAt || !run.completedAt) return "";
  const elapsedMs = DateTime.toEpochMillis(run.completedAt) - DateTime.toEpochMillis(run.startedAt);
  return elapsedMs >= 0 ? ` · ${formatWorkingDurationLabel(elapsedMs, resolve)}` : "";
}
