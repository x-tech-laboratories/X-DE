// A shell surface on X-DE: one part of the shell in a layer surface of its own, named by the page's `surface` query,
// drawn from the state the system process hands it through the preload.

import { createRoot } from "react-dom/client";

import "@x-tech-laboratories/halon/halon-tokens.css";
import "@x-tech-laboratories/halon/halon.css";
import { RemoteBridge, type ShellChannel } from "../remote.ts";
import { Surface, surface_named } from "./Surface.tsx";

const channel = (window as unknown as { x_de_shell?: ShellChannel }).x_de_shell;
const root = document.getElementById("app");
const name = surface_named(new URLSearchParams(location.search).get("surface"));
if (channel && root && name) {
  const bridge = await RemoteBridge.connect(channel);
  createRoot(root).render(<Surface name={name} bridge={bridge} />);
} else if (root) {
  root.textContent = "This page is a part of X-DE's shell, opened by X-DE's system process.";
}
