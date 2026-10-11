import { createRoot } from "react-dom/client";
import "../renderer-next/styles/index.css";
// The editor workspace still uses the Folio styles until the S4 reskin replaces them.
import "./styles.css";
import "./studio.css";
import Root from "./shell/Root";
import { connect } from "./store";

// Frameless window: the toolbar becomes the drag region (shell.css). Main tells us via window.chrome.
void window.gargona.windowChrome?.({ theme: document.documentElement.dataset.theme === "light" ? "light" : "dark" }).then((r) => {
  if (r?.chromeless) document.documentElement.dataset.chromeless = "";
});

connect().then(() => {
  createRoot(document.getElementById("root")!).render(<Root />);
});
