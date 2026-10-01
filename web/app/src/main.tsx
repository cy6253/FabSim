/// <reference types="vite/client" />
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

/*
 * 오프라인 — 한 번 열어 본 브라우저는 네트워크 없이도 연다 (sw/sw.js).
 *
 * 빌드에서만 등록한다. 개발 서버에는 sw.js가 없고, 있더라도 캐시가 방금 고친
 * 코드를 가리면 무엇을 보고 있는지 알 수 없게 된다. 등록이 실패해도(사생활
 * 보호 모드 등) 앱은 그대로 돈다 — 오프라인만 안 될 뿐이다.
 */
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}
