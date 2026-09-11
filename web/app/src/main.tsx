import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./ui/App";
import { lang, t } from "./i18n";

document.documentElement.lang = lang;
document.title = t("FabSim3D — 반도체 공정 시뮬레이터");
document.querySelector('meta[name="description"]')
  ?.setAttribute("content", t("공정 순서를 자유롭게 설계하고 그 결과를 단면으로 보는 교육용 시뮬레이터"));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
