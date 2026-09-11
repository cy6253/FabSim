import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./ui/App";
import { lang, t } from "./i18n";

document.documentElement.lang = lang;
document.title = t("FabSim3D — 반도체 공정 시뮬레이터");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
