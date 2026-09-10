/**
 * FinFET 레시피를 열어 흐름의 고비마다 찍는다.
 *
 * 이 구조는 앞의 예제들과 달리 x·y·z 셋 다 바뀌므로 3D로 봐야 뜻이 통한다.
 * 그래서 단계 몇 개를 골라 같은 시점에서 나란히 찍는다 — 핀이 서고, STI가
 * 덮고, 리세스가 옆면을 드러내고, 게이트가 그 위를 감싸는 네 장면이다.
 */
import { chromium } from "playwright";
import { mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const URL = process.argv[2] ?? "http://localhost:5173/";
const here = dirname(fileURLToPath(import.meta.url));
const RECIPE = resolve(here, "../recipes/finfet.fabsim.json");
mkdirSync("shots", { recursive: true });

const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1500, height: 1000 }, deviceScaleFactor: 2 });
const p = await ctx.newPage();
const errs = [];
p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
p.on("pageerror", (e) => errs.push(String(e)));
const log = (m) => console.log(m);

await p.goto(URL, { waitUntil: "domcontentloaded" });
await p.waitForTimeout(2500);
// 처음 온 브라우저에는 안내 카드가 먼저 뜬다. 이걸 안 닫으면 그 뒤 클릭이
// 전부 카드에 막힌다 — 카드는 이 스크립트보다 나중에 생겼다.
const card = p.locator(".modal-box.welcome");
if (await card.count()) await card.locator("button").last().click().catch(() => {});
await p.waitForTimeout(400);
const hint = p.locator(".hintbar button");
if (await hint.count()) await hint.first().click().catch(() => {});

// 파일 열기 — 숨은 input에 직접 넣는다.
log("레시피 여는 중…");
await p.locator('input[type="file"]').first().setInputFiles(RECIPE);
await p.waitForTimeout(3000);

const steps = p.locator(".steps li.step");
const total = await steps.count();
log(`  단계 ${total}개`);
if (total === 0) throw new Error("레시피가 안 열렸다");

/**
 * 그 단계의 계산이 **끝날 때까지** 기다린다.
 *
 * 처음에는 단계바의 "n / n"만 봤는데, 그건 **고른** 단계지 계산이 닿은
 * 단계가 아니다. 25단계를 누르면 바는 곧바로 25/25가 되고 옆에 "계산 중
 * 21/25"가 따로 뜬다 — 그 사이에 찍어서 덜 된 구조가 나왔다.
 */
async function waitDone(want, timeout = 300000) {
  const t0 = Date.now();
  for (;;) {
    const txt = await p.locator(".stepbar").first().innerText().catch(() => "");
    const m = txt.match(/(\d+)\s*\/\s*(\d+)/);
    if (m && Number(m[1]) === want && !txt.includes("계산 중"))
      return ((Date.now() - t0) / 1000).toFixed(0);
    if (Date.now() - t0 > timeout) throw new Error(`${want}단계 시간 초과 — ${txt}`);
    await p.waitForTimeout(1000);
  }
}

/** 아래 탭을 접어 3D가 세로를 다 쓰게 한다. */
async function fold() {
  const f = p.locator(".tabbar button.ghost");
  if (await f.count()) { await f.first().click(); await p.waitForTimeout(1200); }
}

async function cut(axis, v) {
  const sel = p.locator(".viewtools select").nth(1);
  await sel.selectOption(String(axis));
  await p.waitForTimeout(400);
  await p.locator(".viewtools input[type=range]").last().fill(String(v));
  await p.waitForTimeout(1800);
}

/** 그 단계로 가서 계산을 기다린 뒤 찍는다. */
async function shot(n, file, label) {
  await steps.nth(n - 1).click();
  await p.waitForTimeout(1200);
  const s = await waitDone(n);
  await fold();
  await p.waitForTimeout(1200);
  await p.locator(".center").screenshot({ path: `shots/${file}.png` });
  const note = await p.locator(".stepbar").first().innerText().catch(() => "");
  log(`  ${n}단계 ${label} (${s}s) → ${file}`);
  log(`     ${note.replace(/\n/g, " · ").slice(0, 150)}`);
}

// 고비 넷. 번호는 recipes/finfet.fabsim.json 의 단계 순서다.
await shot(8, "fin-1-etch", "핀 식각 — 세 줄이 선다");
await shot(10, "fin-2-cmp", "STI 채우고 CMP");
await shot(12, "fin-3-recess", "STI 리세스 — 핀 옆면이 드러난다");
await shot(14, "fin-4-gate", "게이트 폴리가 핀을 감싼다");
await shot(25, "fin-5-final", "완성");

// 마지막은 잘라서 속을 한 번 더
log("단면…");
await cut(1, 60);
await p.locator(".center").screenshot({ path: "shots/fin-6-cut.png" });

log(`오류 ${errs.length}건`);
errs.slice(0, 5).forEach((e) => log("   " + e));
await b.close();
