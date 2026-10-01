/**
 * 오프라인 점검 — 한 번 열어 본 뒤 서버가 사라져도 앱이 끝까지 도는가.
 *
 * 브라우저의 "오프라인 흉내"(context.setOffline)를 안 쓰고 **서버를 진짜로
 * 죽인다.** 흉내는 서비스 워커가 내보내는 요청까지 막는다는 보장이 없어서,
 * 캐시가 비어 있어도 네트워크로 받아 와 통과해 버릴 수 있다. 서버가 없으면
 * 캐시 말고는 받을 데가 없다.
 *
 * 보는 것:
 *  ① 첫 방문에서 서비스 워커가 이 탭을 맡는가
 *  ② 서버를 끈 뒤 새로고침한 페이지가 서비스 워커에서 왔는가
 *  ③ 시뮬레이션 워커까지 떠서 계산이 끝나는가 — 페이지만 뜨고 계산이 안 돌면
 *     오프라인이 된 것이 아니다
 *
 *   npm run build && node scripts/offline.mjs
 *
 * 하위 경로(/FabSim/)에 올려서 본다. 서비스 워커의 범위와 캐시 경로가 상대
 * 경로라 거기서 깨지기 쉽다 — CI 스모크와 같은 이유다.
 */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { open, settled, toLastStep, errLine } from "./lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.argv[2] ?? 5202);
const URL = `http://localhost:${PORT}/FabSim/`;

const server = spawn(process.execPath, [resolve(here, "serve-dist.mjs"), resolve(here, "../dist"), String(PORT), "FabSim"], {
  stdio: "ignore",
});
const up = async () => fetch(URL).then((r) => r.ok, () => false);
for (let i = 0; i < 30 && !(await up()); i++) await new Promise((r) => setTimeout(r, 300));
if (!(await up())) throw new Error(`서버가 안 떴다 — ${URL}`);

let bad = 0;
const check = (ok, msg) => {
  console.log(`${ok ? "  ✓" : "  ✗"} ${msg}`);
  if (!ok) bad++;
};

const { b, p, errs } = await open({ url: URL });
try {
  console.log("1) 온라인 첫 방문");
  // 끝 단계까지 계산시켜 둔다. 그 자리가 저장돼 새로고침 뒤에도 끝 단계에서 시작하므로,
  // 오프라인에서 시뮬레이션 워커가 처음부터 끝까지 다시 도는 것을 보게 된다.
  await toLastStep(p);
  await settled(p);
  // 첫 설치는 load 뒤에 시작하고, 파일을 다 받아야 끝난다. 맡을 때까지 기다린다.
  const controlled = await p
    .waitForFunction(() => navigator.serviceWorker?.controller != null, null, { timeout: 30000 })
    .then(() => true, () => false);
  check(controlled, "서비스 워커가 이 탭을 맡았다");

  console.log("2) 서버를 끈다");
  server.kill();
  for (let i = 0; i < 20 && (await up()); i++) await new Promise((r) => setTimeout(r, 200));
  check(!(await up()), "서버가 응답하지 않는다");

  console.log("3) 오프라인 새로고침");
  const res = await p.reload({ waitUntil: "domcontentloaded" });
  check(res?.fromServiceWorker() === true, "페이지가 서비스 워커 캐시에서 왔다");
  await p.waitForSelector(".view3d canvas", { timeout: 60000 });
  const secs = await settled(p, undefined, 120000).catch(() => null);
  check(secs !== null, `시뮬레이션이 끝까지 돌았다${secs ? ` (${secs}초)` : ""}`);
  // 끝났다는 표시만으로는 모자란다 — 결과가 실제로 왔는지 본다. 3D 표면의
  // 삼각형 수(△)는 시뮬레이션 워커가 만든 메시가 도착해야 뜬다. 서버가 없으니
  // 워커 스크립트도 캐시에서밖에 올 데가 없다.
  const bar = await p.locator(".stepbar").first().innerText();
  const tris = Number(bar.match(/△\s*([\d,]+)/)?.[1].replace(/,/g, "") ?? 0);
  check(tris > 0, `3D 표면이 그려졌다 (△ ${tris.toLocaleString()})`);
  check(errs.length === 0, errLine(errs));
} finally {
  server.kill();
  await b.close();
}

console.log(bad ? `\n실패 ${bad}건` : "\n오프라인 통과");
process.exit(bad ? 1 : 0);
