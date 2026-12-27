// An Electron app for X-DE's tests: shows a notification with a button, a count on its icon and a tray item with a menu,
// writes to REPORT_FILE what the desktop told it of them, and quits once the menu's Quit is chosen.
import { app, Menu, Notification, Tray } from "electron";
import { writeFileSync } from "node:fs";

const heard = [];
const report = (what) => {
  heard.push(what);
  writeFileSync(process.env.REPORT_FILE, JSON.stringify(heard));
};

app.whenReady().then(() => {
  const notice = new Notification({ title: "Review X-DE docs", body: "Due at 22:00", actions: [{ type: "button", text: "Snooze" }] });
  notice.on("show", () => report("shown"));
  notice.on("action", (_event, index) => report(`action ${index}`));
  notice.on("click", () => report("clicked"));
  notice.on("close", () => report("closed"));
  notice.show();

  app.setBadgeCount(3);

  const tray = new Tray(process.env.TRAY_ICON);
  tray.setToolTip("Notify app");
  tray.on("click", () => report("tray click"));
  tray.setContextMenu(Menu.buildFromTemplate([{ label: "Quit", click: () => { report("quit"); app.quit(); } }]));
});
