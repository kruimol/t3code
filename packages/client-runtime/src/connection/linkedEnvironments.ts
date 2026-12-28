import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as Persistence from "../platform/persistence.ts";
import type { RpcSession } from "../rpc/session.ts";
import * as ConnectionOnboarding from "./onboarding.ts";
import * as EnvironmentRegistry from "./registry.ts";
import * as EnvironmentSupervisor from "./supervisor.ts";
import * as ConnectionWakeups from "./wakeups.ts";

/**
 * Pairs this client with the machines a connected environment holds full-access links to, while
 * that environment has `shareLinkedEnvironments` on. A machine removed on this device stays removed.
 */
export const adoptLinkedEnvironments = Effect.fn("connection.adoptLinkedEnvironments")(
  function* () {
    const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
    const onboarding = yield* ConnectionOnboarding.ConnectionOnboarding;
    const targets = yield* Persistence.ConnectionTargetStore;
    const wakeups = yield* ConnectionWakeups.ConnectionWakeups;
    // Two environments can link to the same machine, which should be paired once.
    const oneAtATime = yield* Semaphore.make(1);

    const connect = Effect.fnUntraced(function* (
      session: RpcSession,
      environmentId: EnvironmentId,
    ) {
      // Checked before asking, since every answer creates a one-time code on the linked machine.
      if ((yield* SubscriptionRef.get(registry.entries)).has(environmentId)) return;
      if ((yield* targets.listRemoved).includes(environmentId)) return;
      const pairing = yield* session.client[WS_METHODS.peerLinksPairClient]({ environmentId });
      if (pairing.type !== "credential") return;
      const reached = yield* Effect.forEach(
        pairing.urls,
        (host) => onboarding.reaches({ host, environmentId }),
        { concurrency: "unbounded" },
      );
      const host = pairing.urls.find((_url, index) => reached[index]);
      if (host === undefined) return;
      yield* onboarding.registerPairing({
        host,
        pairingCode: pairing.credential,
        expectedEnvironmentId: environmentId,
      });
    });

    const connectAll = Effect.fnUntraced(function* (session: RpcSession) {
      const { links } = yield* session.client[WS_METHODS.peerLinksNames]({});
      yield* Effect.forEach(
        links,
        ({ environmentId }) =>
          connect(session, environmentId).pipe(
            oneAtATime.withPermits(1),
            Effect.catch((error) =>
              Effect.logWarning("Could not connect to a linked environment.", {
                environmentId,
                error,
              }),
            ),
          ),
        { discard: true },
      );
    });

    // Links are not pushed to clients, so new ones are looked for now and then.
    const checks = Stream.merge(
      Stream.tick("5 minutes"),
      wakeups.changes.pipe(Stream.filter(ConnectionWakeups.shouldRelistAccountAfterWakeup)),
    );

    const followSession = (session: RpcSession) =>
      session.subscribeServerConfig().pipe(
        Stream.map((event) =>
          event.type === "snapshot"
            ? event.config.settings.shareLinkedEnvironments
            : event.type === "settingsUpdated"
              ? event.payload.settings.shareLinkedEnvironments
              : undefined,
        ),
        Stream.filter((shares) => shares !== undefined),
        Stream.changes,
        Stream.switchMap((shares) => (shares ? checks : Stream.empty)),
        Stream.mapEffect(() =>
          connectAll(session).pipe(
            Effect.catch((error) =>
              Effect.logWarning("Could not list linked environments.", { error }),
            ),
          ),
        ),
        // The next session starts over.
        Stream.catchCause(() => Stream.empty),
      );

    const follow = (environmentId: EnvironmentId) =>
      registry.followStream(
        environmentId,
        Stream.unwrap(
          EnvironmentSupervisor.EnvironmentSupervisor.pipe(
            Effect.map((supervisor) =>
              SubscriptionRef.changes(supervisor.session).pipe(
                Stream.switchMap(
                  Option.match({ onNone: () => Stream.empty, onSome: followSession }),
                ),
              ),
            ),
          ),
        ),
      );

    const followed = new Set<EnvironmentId>();
    const scope = yield* Effect.scope;
    yield* SubscriptionRef.changes(registry.entries).pipe(
      Stream.runForEach((entries) =>
        Effect.forEach(
          [...entries.keys()].filter((id) => !followed.has(id)),
          (environmentId) => {
            followed.add(environmentId);
            return follow(environmentId).pipe(Stream.runDrain, Effect.forkIn(scope));
          },
          { discard: true },
        ),
      ),
    );
  },
);
