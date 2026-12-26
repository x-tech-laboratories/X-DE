// An app that offers a widget over its worker's port, as X-App's desktop code does: it writes what it was started with
// and the first windows wanted of it to REPORT_FILE, then quits.
import { app } from "electron";
import { writeFileSync } from "node:fs";
import { parentPort } from "node:worker_threads";

app.whenReady().then(() => {
  parentPort.on("message", (message) => {
    writeFileSync(process.env.REPORT_FILE, JSON.stringify({ argv: process.argv.slice(2), message }));
    app.quit();
  });
  parentPort.postMessage({ app_name: "Widget app", widgets_offered: [{ id: "today", name: "Today", sizes: ["fill"], places: ["sidebar"] }] });
});
