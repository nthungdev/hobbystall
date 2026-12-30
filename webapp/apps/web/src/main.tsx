import "@fontsource-variable/inter";
import "./styles/globals.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App, preloadPage } from "./app";
import { APP_NAME } from "./lib/app-name";
import { initTheme } from "./lib/theme";

async function start(): Promise<void> {
  document.title = APP_NAME;
  if (import.meta.env.VITE_API_MOCK === "1") {
    const { startMockWorker } = await import("./mocks/browser");
    await startMockWorker();
  }
  initTheme();
  preloadPage(window.location.pathname);
  const root = document.getElementById("root");
  if (!root) throw new Error("Missing #root");
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void start();
