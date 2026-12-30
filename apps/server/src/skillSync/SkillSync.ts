// oxlint-disable-next-line effecttsgo/node-builtin-import -- Effect's symlink has no type argument, and Windows needs a junction to link without elevation.
import * as NodeFSP from "node:fs/promises";

import {
  SkillSyncError,
  type SkillSyncFile,
  type SkillSyncStatus,
} from "@t3tools/contracts/skillSync";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";

const RULES_FILE = "AGENTS.md";

/** Where each agent reads its own files. An agent counts as installed when `home` exists. */
const AGENTS = [
  { name: "Claude", home: ".claude", skills: ".claude/skills", rules: ".claude/CLAUDE.md" },
  { name: "Codex", home: ".codex", skills: ".agents/skills", rules: ".codex/AGENTS.md" },
  { name: "Mistral Vibe", home: ".vibe", skills: ".vibe/skills", rules: ".vibe/AGENTS.md" },
] as const;

type Synced = Omit<SkillSyncStatus, "files">;

export class SkillSync extends Context.Service<
  SkillSync,
  {
    readonly status: Effect.Effect<SkillSyncStatus>;
    /** Pulls the repo and relinks. Problems are reported in the status. */
    readonly run: Effect.Effect<SkillSyncStatus>;
    readonly saveFile: (file: SkillSyncFile) => Effect.Effect<SkillSyncStatus, SkillSyncError>;
    readonly deleteFile: (path: string) => Effect.Effect<SkillSyncStatus, SkillSyncError>;
  }
>()("t3/skillSync/SkillSync") {}

const toSyncError = (cause: { readonly message: string }) =>
  new SkillSyncError({ detail: cause.message });

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner.ProcessRunner;
  const settings = yield* ServerSettings.ServerSettingsService;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const home = yield* HostProcess.HomeDirectory;
  const isWindows = yield* HostProcess.isWindows;
  const lock = yield* Semaphore.make(1);

  const root = path.join(stateDir, "skill-sync");
  const customDir = path.join(root, "custom");
  let last: Synced = { syncedAt: null, commit: null, error: null, agents: [] };

  const git = Effect.fn("SkillSync.git")(function* (args: ReadonlyArray<string>) {
    const result = yield* runner
      .run({
        command: "git",
        args,
        timeout: "2 minutes",
        env: {
          GIT_TERMINAL_PROMPT: "0",
          GIT_ALLOW_PROTOCOL: "https:ssh:file",
          GIT_SSH_COMMAND: "ssh -o BatchMode=yes",
        },
      })
      .pipe(Effect.mapError(toSyncError));
    if (result.code !== 0) {
      return yield* new SkillSyncError({
        detail: result.stderr.trim().slice(-1000) || `git ${args[0]} failed.`,
      });
    }
    return result.stdout.trim();
  });

  const pull = Effect.fn("SkillSync.pull")(function* (repoUrl: string, repoDir: string) {
    if (yield* fs.exists(repoDir)) {
      yield* git(["-C", repoDir, "fetch", "--quiet", "origin"]);
      // Fast-forward only: agents can edit skills through the links, and a reset would drop that.
      yield* git(["-C", repoDir, "merge", "--ff-only", "--quiet", "@{upstream}"]);
      return;
    }
    const partial = `${repoDir}.partial`;
    yield* fs.remove(partial, { recursive: true, force: true });
    yield* fs.makeDirectory(root, { recursive: true });
    yield* git(["clone", "--quiet", "--", repoUrl, partial]);
    yield* fs.rename(partial, repoDir);
  });

  /** False when the file is missing or a link leads out of `source`. */
  const within = Effect.fnUntraced(
    function* (source: string, file: string) {
      const real = yield* fs.realPath(path.join(source, file));
      return real.startsWith((yield* fs.realPath(source)) + path.sep);
    },
    Effect.orElseSucceed(() => false),
  );

  const linkTarget = (file: string) =>
    fs.readLink(file).pipe(
      // Windows ends a junction's target with a separator.
      Effect.map((target): string | undefined => path.resolve(path.dirname(file), target)),
      Effect.orElseSucceed(() => undefined),
    );
  const isOurs = (target: string | undefined) => target?.startsWith(root + path.sep) === true;

  const removeOurs = Effect.fnUntraced(function* (file: string) {
    if (isOurs(yield* linkTarget(file))) yield* fs.remove(file);
  });

  /** False when something else is in the way. */
  const link = Effect.fnUntraced(function* (from: string, to: string, type: "junction" | "file") {
    const target = yield* linkTarget(to);
    if (target === from) return true;
    if (isOurs(target)) yield* fs.remove(to);
    else if (target !== undefined || (yield* fs.exists(to))) return false;
    yield* fs.makeDirectory(path.dirname(to), { recursive: true });
    yield* Effect.tryPromise({
      // Windows refuses symlinks without Developer Mode, but allows a junction to a folder.
      try: () => NodeFSP.symlink(from, to, type),
      catch: (cause) =>
        new SkillSyncError({
          detail:
            isWindows && type === "file"
              ? "Windows didn't allow this link. Turn on Developer Mode in Windows, then sync again."
              : cause instanceof Error
                ? cause.message
                : String(cause),
        }),
    });
    return true;
  });

  const linkAgents = Effect.fn("SkillSync.linkAgents")(function* (
    sources: ReadonlyArray<string>,
    prune: boolean,
  ) {
    const skills = new Map<string, string>();
    let rules: string | undefined;
    // Later sources win, so a custom file replaces the repo's.
    for (const source of sources) {
      const names = yield* fs
        .readDirectory(path.join(source, "skills"))
        .pipe(Effect.orElseSucceed((): Array<string> => []));
      for (const name of names.toSorted()) {
        if (yield* within(source, path.join("skills", name, "SKILL.md"))) {
          skills.set(name, path.join(source, "skills", name));
        }
      }
      if (yield* within(source, RULES_FILE)) rules = path.join(source, RULES_FILE);
    }

    const agents: Array<SkillSyncStatus["agents"][number]> = [];
    const problems: Array<string> = [];
    for (const agent of AGENTS) {
      if (!(yield* fs.exists(path.join(home, agent.home)))) continue;
      const linked: Array<string> = [];
      const conflicts: Array<string> = [];
      const place = Effect.fnUntraced(
        function* (name: string, from: string, to: string, type: "junction" | "file") {
          if (yield* link(from, to, type)) linked.push(name);
          else conflicts.push(to);
        },
        (effect, _name, _from, to) =>
          effect.pipe(
            Effect.catch((cause) =>
              Effect.sync(() => {
                problems.push(`${to}: ${cause.message}`);
              }),
            ),
          ),
      );

      const skillsDir = path.join(home, agent.skills);
      const rulesFile = path.join(home, agent.rules);
      if (prune) {
        const present = yield* fs
          .readDirectory(skillsDir)
          .pipe(Effect.orElseSucceed((): Array<string> => []));
        for (const name of present) {
          if (!skills.has(name)) yield* removeOurs(path.join(skillsDir, name));
        }
        if (rules === undefined) yield* removeOurs(rulesFile);
      }
      for (const [name, from] of skills) {
        yield* place(name, from, path.join(skillsDir, name), "junction");
      }
      if (rules !== undefined) yield* place(RULES_FILE, rules, rulesFile, "file");
      if (linked.length + conflicts.length > 0) {
        agents.push({ name: agent.name, linked, conflicts });
      }
    }
    return { agents, error: problems.length === 0 ? null : problems.join("\n") };
  });

  const sync = Effect.fn("SkillSync.sync")(function* () {
    const { enabled, repoUrl } = (yield* settings.getSettings).skillSync;
    if (!enabled) {
      last = { syncedAt: null, commit: null, ...(yield* linkAgents([], true)) };
      return;
    }
    if (repoUrl === "") {
      const links = yield* linkAgents([customDir], true);
      last = { syncedAt: yield* Clock.currentTimeMillis, commit: null, ...links };
      return;
    }
    const repoDir = path.join(root, `repo-${encodeURIComponent(repoUrl)}`);
    const pullError = yield* pull(repoUrl, repoDir).pipe(
      Effect.as(null),
      Effect.catch((cause) => Effect.succeed(cause.message)),
    );
    const cloned = yield* fs.exists(repoDir);
    // Without a clone the wanted skills are unknown, so links from an earlier repo stay.
    const links = yield* linkAgents([repoDir, customDir], cloned);
    last = {
      syncedAt: pullError === null ? yield* Clock.currentTimeMillis : last.syncedAt,
      commit: cloned ? yield* git(["-C", repoDir, "rev-parse", "--short", "HEAD"]) : null,
      agents: links.agents,
      error: pullError ?? links.error,
    };
  });

  const files = Effect.fn("SkillSync.files")(function* () {
    const entries = yield* fs
      .readDirectory(customDir, { recursive: true })
      .pipe(Effect.orElseSucceed((): Array<string> => []));
    const found = yield* Effect.forEach(entries.toSorted(), (entry) =>
      fs.readFileString(path.join(customDir, entry)).pipe(
        Effect.map((content): SkillSyncFile => ({
          path: entry.replaceAll(path.sep, "/"),
          content,
        })),
        Effect.option,
      ),
    );
    return found.filter(Option.isSome).map(({ value }) => value);
  });

  const status = files().pipe(
    Effect.map((custom): SkillSyncStatus => ({ ...last, files: custom })),
  );

  const run = sync().pipe(
    Effect.catch((cause) =>
      Effect.sync(() => {
        last = { ...last, error: cause.message };
      }),
    ),
    lock.withPermits(1),
    Effect.andThen(status),
  );

  const saveFile: SkillSync["Service"]["saveFile"] = Effect.fn("SkillSync.saveFile")(
    function* (file) {
      const target = path.join(customDir, file.path);
      yield* fs
        .makeDirectory(path.dirname(target), { recursive: true })
        .pipe(
          Effect.andThen(fs.writeFileString(target, file.content)),
          Effect.mapError(toSyncError),
        );
      return yield* run;
    },
  );

  const deleteFile: SkillSync["Service"]["deleteFile"] = Effect.fn("SkillSync.deleteFile")(
    function* (file) {
      yield* fs
        .remove(path.join(customDir, file), { force: true })
        .pipe(Effect.mapError(toSyncError));
      return yield* run;
    },
  );

  yield* forkParked(run.pipe(Effect.andThen(Effect.sleep("15 minutes")), Effect.forever));
  yield* forkParked(
    settings.streamChanges.pipe(
      Stream.map(({ skillSync }) => JSON.stringify(skillSync)),
      Stream.changes,
      Stream.runForEach(() => run),
    ),
  );

  return SkillSync.of({ status, run, saveFile, deleteFile });
});

export const layer = Layer.effect(SkillSync, make);
