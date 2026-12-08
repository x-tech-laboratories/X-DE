// Glass's shell alone, full screen on the stand-in system: the first thing X-DE shows on a real Glass, run by
// scripts/glass-demo before the session runs there. The apps and their data are the stand-in's.

import { createRoot } from "react-dom/client";

import "@x-tech-laboratories/halon/halon-tokens.css";
import "@x-tech-laboratories/halon/halon.css";
import { GlassShell } from "../glass/GlassShell.tsx";
import { StandInBridge } from "../stand_in.ts";

const root = document.getElementById("app");
// With ?log, the touchpad is logged to the console (WPE_NODE_CONSOLE=1 shows it).
const log = new URLSearchParams(location.search).has("log") ? (line: string) => console.log(`glass: ${line}`) : undefined;
if (root) createRoot(root).render(<GlassShell bridge={new StandInBridge({ device: "glass" })} log={log} />);
