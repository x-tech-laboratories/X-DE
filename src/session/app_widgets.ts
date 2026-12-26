// The apps' widgets in the widget sidebar. Each app's own window draws its widget, laid over the slot the sidebar's page
// leaves for it: the shell works out which windows it wants, and this hands them to the apps, starting one that is not
// running with no window of its own. What an app offers is told once it runs and kept in
// $XDG_CONFIG_HOME/x-de/app_widgets.json, so the user can add its widgets while it is closed.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import type { WidgetsOffered, WidgetsWanted, WidgetWindowSpec } from "@x-tech-laboratories/x-app/app/widget_windows";
import type { WidgetSpec } from "@x-tech-laboratories/x-app/app/widgets";

import type { AppInfo } from "../shell/bridge.ts";
import type { AppWidget } from "../shell/settings.ts";

/** The widget windows wanted of each app, by its id. */
export type WantedWidgets = Record<string, WidgetWindowSpec[]>;

export function widget_offers_path(environment: NodeJS.ProcessEnv): string {
  return join(environment.XDG_CONFIG_HOME || join(homedir(), ".config"), "x-de", "app_widgets.json");
}

const is_record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const is_widget = (value: unknown): value is WidgetSpec =>
  is_record(value) && typeof value.id === "string" && typeof value.name === "string" && Array.isArray(value.sizes) && value.sizes.length > 0 && Array.isArray(value.places);

/** What one app offers, under the name it goes by. */
export interface WidgetOffer {
  name: string;
  widgets: readonly WidgetSpec[];
}

/** The widgets each app last said it offers. */
export class WidgetOffers {
  readonly path: string;
  #offers: Record<string, WidgetOffer> = {};

  constructor(path: string) {
    this.path = path;
    try {
      const kept: unknown = JSON.parse(readFileSync(path, "utf8"));
      if (is_record(kept)) for (const [app_id, offer] of Object.entries(kept)) if (is_record(offer) && typeof offer.name === "string" && Array.isArray(offer.widgets)) this.#offers[app_id] = { name: offer.name, widgets: offer.widgets.filter(is_widget) };
    } catch {
      // None kept yet, or a damaged file: each app says again what it offers as it runs.
    }
  }

  set(app_id: string, offer: WidgetOffer): void {
    if (JSON.stringify(this.#offers[app_id]) === JSON.stringify(offer)) return;
    this.#offers[app_id] = offer;
    try {
      mkdirSync(dirname(this.path), { recursive: true });
      const partial = `${this.path}.${process.pid}.tmp`;
      writeFileSync(partial, `${JSON.stringify(this.#offers, null, 2)}\n`);
      renameSync(partial, this.path);
    } catch (error) {
      console.error(`[x-de] the apps' widgets could not be kept in ${this.path}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** What the sidebar can add, from the apps X-DE runs. */
  for_sidebar(apps: readonly AppInfo[]): AppWidget[] {
    return apps.flatMap((app) => {
      const offer = this.#offers[app.id];
      if (!offer) return [];
      return offer.widgets
        .filter((widget) => widget.places.includes("sidebar"))
        .map((widget) => ({ app_id: app.id, app_name: offer.name, widget: widget.id, name: widget.name, size: widget.sizes[0]! }));
    });
  }
}

export interface AppWidgetsOptions {
  running(app_id: string): boolean;
  send(app_id: string, message: WidgetsWanted): void;
  /** Starts the app for its widgets alone. */
  start(app_id: string): void;
  /** An app said what it offers. */
  offered(app_id: string, offer: WidgetOffer): void;
}

export class AppWidgets {
  #options: AppWidgetsOptions;
  #wanted: WantedWidgets = {};
  /** The running apps that listen for windows; others are told once they do. */
  #listening = new Set<string>();
  /** The apps the user launched before they listened. */
  #to_open = new Set<string>();

  constructor(options: AppWidgetsOptions) {
    this.#options = options;
  }

  /** The windows the shell wants now, of every app; only the apps whose windows changed hear of it. */
  want(wanted: WantedWidgets): void {
    const before = this.#wanted;
    this.#wanted = wanted;
    for (const app_id of new Set([...Object.keys(before), ...Object.keys(wanted)])) {
      const windows = wanted[app_id] ?? [];
      if (JSON.stringify(before[app_id] ?? []) === JSON.stringify(windows)) continue;
      if (this.#listening.has(app_id)) this.#options.send(app_id, { widget_windows: windows });
      else if (!this.#options.running(app_id) && windows.some((window) => window.shell !== null)) this.#options.start(app_id);
    }
  }

  /** A message from an app's worker; anything but its widgets is not for the sidebar. */
  message(app_id: string, message: unknown): void {
    const { app_name, widgets_offered: widgets } = (message ?? {}) as Partial<WidgetsOffered>;
    if (typeof app_name !== "string" || !Array.isArray(widgets) || !widgets.every(is_widget)) return;
    this.#listening.add(app_id);
    this.#options.offered(app_id, { name: app_name, widgets });
    const windows = this.#wanted[app_id];
    if (windows) this.#options.send(app_id, { widget_windows: windows });
    if (this.#to_open.delete(app_id)) this.#options.send(app_id, { open_app: true });
  }

  /** The user launched an app already running, perhaps for its widgets alone: it opens its own window. */
  open_app(app_id: string): void {
    if (this.#listening.has(app_id)) this.#options.send(app_id, { open_app: true });
    else this.#to_open.add(app_id);
  }

  ended(app_id: string): void {
    this.#listening.delete(app_id);
    this.#to_open.delete(app_id);
  }
}
