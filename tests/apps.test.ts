import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { resolve_app, worker_environment } from "../src/apps.ts";

const report_app = fileURLToPath(new URL("./fixtures/report_app", import.meta.url));

// Lays out a package as X-WebView's wrap_app does: bin/<name>, lib/<name> and, if asked, share/x-webview/preloads.
function packaged_app(with_preloads: boolean): string {
  const root = mkdtempSync(join(tmpdir(), "x-de-packaged-"));
  mkdirSync(join(root, "bin"));
  mkdirSync(join(root, "lib", "x-sample-desktop"), { recursive: true });
  writeFileSync(join(root, "bin", "x-sample-desktop"), "#!/bin/sh\n");
  writeFileSync(join(root, "lib", "x-sample-desktop", "package.json"), JSON.stringify({ name: "x-sample", productName: "X-Sample", main: "main.js" }));
  if (with_preloads) mkdirSync(join(root, "share", "x-webview", "preloads"), { recursive: true });
  return root;
}

describe("resolve_app", () => {
  it("runs an app folder as the x-webview command would, named by its package", () => {
    const launch = resolve_app(report_app);
    expect(launch).toEqual({ id: "report-app", name: "report-app", app_path: report_app, args: [report_app], environment: { X_WEBVIEW_APP_PATH: report_app } });
  });

  it("finds a packaged app's folder, launcher and prebuilt preloads from its launcher", () => {
    const root = packaged_app(true);
    const launch = resolve_app(join(root, "bin", "x-sample-desktop"));
    const app_path = join(root, "lib", "x-sample-desktop");
    expect(launch).toEqual({
      id: "X-Sample",
      name: "X-Sample",
      app_path,
      args: [],
      environment: {
        X_WEBVIEW_PACKAGED_APP: app_path,
        X_WEBVIEW_APP_PATH: app_path,
        X_WEBVIEW_LAUNCHER: join(root, "bin", "x-sample-desktop"),
        X_WEBVIEW_PRELOADS: join(root, "share", "x-webview", "preloads"),
      },
    });
  });

  it("leaves the preloads out when the package has none", () => {
    const root = packaged_app(false);
    expect(resolve_app(join(root, "bin", "x-sample-desktop")).environment.X_WEBVIEW_PRELOADS).toBeUndefined();
  });

  it("takes a file outside a package's bin as the app's main", () => {
    const main = join(report_app, "main.mjs");
    expect(resolve_app(main)).toMatchObject({ app_path: report_app, args: [main] });
  });
});

describe("worker_environment", () => {
  it("gives the app X-DE's variables, without the ones that would make it take itself for X-DE or another app", () => {
    const base = { PATH: "/bin", ELECTRON_RUN_AS_NODE: "1", X_WEBVIEW_PACKAGED_APP: "/other", X_WEBVIEW_PRELOADS: "/other/preloads", UNSET: undefined };
    const environment = worker_environment(base, resolve_app(report_app));
    expect(environment).toEqual({ PATH: "/bin", X_WEBVIEW_APP_PATH: report_app });
  });
});
