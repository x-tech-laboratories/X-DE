import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

import { trust_command } from "../../src/cli.ts";
import type { DriverEvent, NotificationSpec } from "../../src/driver/protocol.ts";
import type { ShellNews } from "../../src/session/shell_main.ts";
import type { TrustOffer } from "../../src/shell/bridge.ts";
import { trust_path, TrustOffers, TrustStore } from "../../src/session/trust.ts";

const report_app = fileURLToPath(new URL("../fixtures/report_app", import.meta.url));
const notify_app = fileURLToPath(new URL("../fixtures/notify_app", import.meta.url));

const store_in = () => new TrustStore(join(mkdtempSync(join(tmpdir(), "x-de-trust-")), "x-de", "trusted.json"));

describe("trust_path", () => {
  it("keeps the list in X-DE's configuration folder", () => {
    expect(trust_path({ XDG_CONFIG_HOME: "/config" })).toBe("/config/x-de/trusted.json");
    expect(trust_path({}).endsWith(join(".config", "x-de", "trusted.json"))).toBe(true);
  });
});

describe("TrustStore", () => {
  it("keeps the apps the user trusts by where they are installed, one per id", () => {
    const store = store_in();
    expect(store.list()).toEqual([]);
    expect(store.add(report_app).id).toBe("report-app");
    store.add(notify_app);
    store.add(report_app);
    expect(store.list()).toEqual([{ id: "notify-app", target: notify_app }, { id: "report-app", target: report_app }]);
    expect(store.launches().map((launch) => launch.app_path)).toEqual([notify_app, report_app]);
    expect(store.remove("report-app")).toBe(true);
    expect(store.remove("report-app")).toBe(false);
    expect(JSON.parse(readFileSync(store.path, "utf8"))).toEqual({ apps: [{ id: "notify-app", target: notify_app }] });
    expect(() => store.add("/no/such/app")).toThrow();
  });

  it("reads past a broken file, and keeps an app that has gone without running it", () => {
    const store = store_in();
    store.add(report_app);
    writeFileSync(store.path, "not json");
    expect(store.list()).toEqual([]);
    writeFileSync(store.path, JSON.stringify({ apps: [{ id: "gone", target: "/no/such/app" }, { id: 3 }, null] }));
    expect(store.list()).toEqual([{ id: "gone", target: "/no/such/app" }]);
    expect(store.launches()).toEqual([]);
    writeFileSync(store.path, JSON.stringify({ apps: "none" }));
    expect(store.list()).toEqual([]);
  });
});

describe("TrustOffers", () => {
  const make = () => {
    const store = store_in();
    const shown: NotificationSpec[] = [];
    const closed: number[] = [];
    const trusted: string[] = [];
    let waiting: TrustOffer[] = [];
    const tell = (news: ShellNews) => {
      if ("app_request" in news && "notification" in news.app_request.request) {
        expect(news.app_request).toMatchObject({ app_id: "X-DE", client: "x-de:trust" });
        const request = news.app_request.request;
        if (request.notification === "show") shown.push(request.spec);
        else closed.push(request.id);
      } else if ("apps" in news) trusted.push(...news.apps.map((app) => app.id));
      else if ("trust_offers" in news) waiting = news.trust_offers;
    };
    const offers = new TrustOffers(store, tell, () => tell({ apps: store.list().map((app) => ({ id: app.id, name: app.id, home: null, input: [], system: false })) }));
    return { store, shown, closed, trusted, offers, waiting: () => waiting };
  };

  it("asks once a session whether to trust an app that ran on its own, and trusts it on the button", () => {
    const { store, shown, closed, trusted, offers, waiting } = make();
    offers.offer("/no/such/app");
    offers.offer(report_app);
    offers.offer(report_app);
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatchObject({ id: 1, title: "Run report-app inside X-DE?", actions: ["Trust", "Reject"] });
    expect(waiting()).toEqual([{ id: 1, name: "report-app", target: report_app }]);
    offers.event({ tray: 1, event: "click" } as DriverEvent);
    offers.event({ notification: 9, event: "action", index: 0 });
    offers.event({ notification: 1, event: "clicked" });
    expect(trusted).toEqual([]);
    offers.event({ notification: 1, event: "action", index: 0 });
    expect(trusted).toEqual(["report-app"]);
    expect(store.list().map((app) => app.id)).toEqual(["report-app"]);
    expect(closed).toEqual([1]);
    expect(waiting()).toEqual([]);
  });

  it("keeps an offer whose notification was dismissed, for Settings to answer", () => {
    const { store, trusted, offers, waiting } = make();
    offers.offer(notify_app);
    offers.event({ notification: 1, event: "closed" });
    expect(waiting()).toHaveLength(1);
    offers.answer(1, true);
    expect(trusted).toHaveLength(1);
    expect(store.list()).toHaveLength(1);
    offers.answer(1, true);
    expect(trusted).toHaveLength(1);
  });

  it("rejects from the notification or Settings, and says when an app could not be trusted", () => {
    const { shown, trusted, offers, waiting } = make();
    offers.offer(notify_app);
    offers.event({ notification: 1, event: "action", index: 1 });
    expect(waiting()).toEqual([]);
    expect(trusted).toEqual([]);

    // An app removed between the question and the answer is reported, not trusted.
    const copy = join(mkdtempSync(join(tmpdir(), "x-de-trust-app-")), "app");
    cpSync(report_app, copy, { recursive: true });
    offers.offer(copy);
    rmSync(copy, { recursive: true });
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    offers.event({ notification: shown.length, event: "action", index: 0 });
    expect(String(errors.mock.calls[0]?.[0])).toContain("could not trust");
    errors.mockRestore();
    expect(trusted).toEqual([]);
  });
});

describe("x-de trust, untrust and trusted", () => {
  it("adds, lists and removes the apps X-DE trusts", () => {
    const store = store_in();
    const printed: string[] = [];
    const print = (line: string) => printed.push(line);
    expect(trust_command("trust", [report_app], store, print)).toBe(0);
    expect(trust_command("trusted", [], store, print)).toBe(0);
    expect(trust_command("untrust", ["report-app"], store, print)).toBe(0);
    expect(trust_command("untrust", ["report-app"], store, print)).toBe(1);
    expect(printed).toEqual(["report-app now runs inside X-DE when launched.", `report-app\t${report_app}`, "report-app now runs on its own.", "report-app was not trusted."]);
    expect(() => trust_command("trust", [], store, print)).toThrow("usage");
    expect(() => trust_command("untrust", ["a", "b"], store, print)).toThrow("usage");
  });
});

describe("TrustStore.infos", () => {
  it("names each trusted app as its app does, and marks one no longer installed", () => {
    const store = store_in();
    store.add(report_app);
    const kept = JSON.parse(readFileSync(store.path, "utf8")) as { apps: unknown[] };
    writeFileSync(store.path, JSON.stringify({ apps: [...kept.apps, { id: "gone", target: "/no/such/app" }] }));
    expect(store.infos()).toEqual([
      { id: "report-app", name: "report-app", target: report_app, installed: true },
      { id: "gone", name: "gone", target: "/no/such/app", installed: false },
    ]);
  });
});
