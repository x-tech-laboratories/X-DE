// An Electron app for X-DE's tests: opens a window, and once its page loads writes what it saw to REPORT_FILE (one file
// per app, named by the app) and quits.
import { app, BrowserWindow } from "electron";
import { writeFileSync } from "node:fs";
import { isMainThread } from "node:worker_threads";

app.whenReady().then(() => {
  const window = new BrowserWindow({ width: 300, height: 200 });
  window.webContents.on("did-finish-load", async () => {
    const run = (code) => window.webContents.executeJavaScript(code);
    const report = {
      name: app.getName(),
      in_worker: !isMainThread,
      run_as_node: process.env.ELECTRON_RUN_AS_NODE ?? null,
      app_path: process.env.WPE_NODE_APP_PATH,
      daemon_runner: process.env.X_APP_DAEMON_RUNNER ?? null,
      cwd: process.cwd(),
      launcher_note: process.env.LAUNCHER_NOTE ?? null,
      title: await run("document.title"),
      // Each app has a WebKit context of its own, so none sees what another stored.
      stored_before: await run(`const before = localStorage.getItem("owner"); localStorage.setItem("owner", ${JSON.stringify(app.getName())}); before`),
    };
    writeFileSync(process.env.REPORT_FILE.replace("%name", app.getName()), JSON.stringify(report));
    if (process.env.REPORT_STAY !== "1") app.quit();
  });
  void window.loadFile("page.html");
});
