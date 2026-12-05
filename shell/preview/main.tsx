// The shell's preview: every part drawn on the stand-in system in one browser page. `npm run shell` serves it.

import { createRoot } from "react-dom/client";

import "@x-tech-laboratories/halon/halon-tokens.css";
import "@x-tech-laboratories/halon/halon.css";
import { Preview } from "./Preview.tsx";
import "./preview.css";

const root = document.getElementById("app");
if (root) createRoot(root).render(<Preview />);
