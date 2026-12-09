// The apps the user trusts to run inside X-DE's own process, as workers, kept in $XDG_CONFIG_HOME/x-de/trusted.json.
// Each is kept by the target it was launched by, an app folder or a packaged app's launcher, and matched again by where
// it is installed, so another app of the same name elsewhere is not trusted with it. Apps the session offers are
// trusted too; this list adds the ones the user marks, from the shell's question when an app first runs on its own, or
// with `x-de trust`.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { resolve_app, type AppLaunch } from "../apps.ts";
import type { DriverEvent, DriverRequest, NotificationSpec } from "../driver/protocol.ts";
import type { TrustedAppInfo, TrustOffer } from "../shell/bridge.ts";
import type { ShellNews } from "./shell_main.ts";

export interface TrustedApp {
  id: string;
  /** The app folder or packaged app launcher it was trusted by. */
  target: string;
}

export function trust_path(environment: NodeJS.ProcessEnv): string {
  return join(environment.XDG_CONFIG_HOME || join(homedir(), ".config"), "x-de", "trusted.json");
}

export class TrustStore {
  readonly path: string;

  constructor(path: string) {
    this.path = path;
  }

  /** The trusted apps, read afresh each time, so a change from `x-de trust` counts at once. */
  list(): TrustedApp[] {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(this.path, "utf8"));
    } catch {
      return [];
    }
    const apps = (parsed as { apps?: unknown } | null)?.apps;
    if (!Array.isArray(apps)) return [];
    return apps.filter((app): app is TrustedApp => typeof app === "object" && app !== null && typeof (app as TrustedApp).id === "string" && typeof (app as TrustedApp).target === "string");
  }

  /** The trusted apps as the Settings app lists them, each named as its app is, or by its id when it is gone. */
  infos(): TrustedAppInfo[] {
    return this.list().map((app) => {
      try {
        return { id: app.id, name: resolve_app(app.target).name, target: app.target, installed: true };
      } catch {
        return { id: app.id, name: app.id, target: app.target, installed: false };
      }
    });
  }

  /** The trusted apps that are still installed, resolved for running. */
  launches(): AppLaunch[] {
    const found: AppLaunch[] = [];
    for (const app of this.list()) {
      try {
        found.push(resolve_app(app.target));
      } catch {
        // Gone or broken since it was trusted; it is kept, in case it comes back.
      }
    }
    return found;
  }

  /** Trusts the app a target names, in place of any app of the same id; answers it. Throws when it names no app. */
  add(target: string): AppLaunch {
    const launch = resolve_app(target);
    const absolute = resolve(target);
    this.#write([...this.list().filter((app) => app.id !== launch.id), { id: launch.id, target: absolute }]);
    return launch;
  }

  /** Stops trusting an app, by its id; answers whether it was trusted. */
  remove(id: string): boolean {
    const apps = this.list();
    const kept = apps.filter((app) => app.id !== id);
    if (kept.length === apps.length) return false;
    this.#write(kept);
    return true;
  }

  #write(apps: TrustedApp[]): void {
    mkdirSync(dirname(this.path), { recursive: true });
    const partial = `${this.path}.${process.pid}.tmp`;
    writeFileSync(partial, `${JSON.stringify({ apps }, null, 2)}\n`);
    renameSync(partial, this.path);
  }
}

/** The client name the shell keeps X-DE's own questions about trust under. */
export const trust_client = "x-de:trust";

/** Asks the user, once a session, whether to trust an app a launcher ran on its own, as a notification the shell shows
 *  with a Trust button; trusting it keeps it in the store and calls `changed`, so the shell lists it and the next launch
 *  runs it inside X-DE. */
export class TrustOffers {
  #store: TrustStore;
  #tell: (news: ShellNews) => void;
  #changed: () => void;
  #asked = new Set<string>();
  #pending = new Map<number, TrustOffer>();
  #next = 1;

  constructor(store: TrustStore, tell: (news: ShellNews) => void, changed: () => void) {
    this.#store = store;
    this.#tell = tell;
    this.#changed = changed;
  }

  /** A launcher ran the target's app on its own; a target that names no app is left alone. */
  offer(target: string): void {
    let launch: AppLaunch;
    try {
      launch = resolve_app(target);
    } catch {
      return;
    }
    if (this.#asked.has(launch.id)) return;
    this.#asked.add(launch.id);
    const id = this.#next++;
    this.#pending.set(id, { id, name: launch.name, target });
    const spec: NotificationSpec = {
      id,
      title: `Run ${launch.name} inside X-DE?`,
      body: `It ran on its own this time. A trusted app starts faster and uses less memory, but can reach all that X-DE can, so trust only apps you know. Settings keeps asking until you answer.`,
      silent: false,
      urgency: "normal",
      actions: ["Trust", "Reject"],
    };
    this.#notify({ notification: "show", spec });
    this.#offers_changed();
  }

  /** Trusts the offer's app or not, from its notification's buttons or Settings; the question goes away either way. */
  answer(offer: number, trust: boolean): void {
    const pending = this.#pending.get(offer);
    if (!pending) return;
    this.#pending.delete(offer);
    this.#notify({ notification: "close", id: offer });
    this.#offers_changed();
    if (!trust) return;
    try {
      this.#store.add(pending.target);
      this.#changed();
    } catch (error) {
      console.error(`[x-de] could not trust ${pending.target}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** The apps still waiting for an answer, as Settings lists them. */
  offers(): TrustOffer[] {
    return [...this.#pending.values()];
  }

  /** What became of an offer's notification: its buttons answer it; dismissed, the question stays in Settings. */
  readonly event = (event: DriverEvent): void => {
    if (!("notification" in event) || event.event !== "action") return;
    if (event.index === 0 || event.index === 1) this.answer(event.notification, event.index === 0);
  };

  #notify(request: DriverRequest): void {
    this.#tell({ app_request: { app_id: "X-DE", request, client: trust_client } });
  }

  #offers_changed(): void {
    this.#tell({ trust_offers: this.offers() });
  }
}
