/**
 * 노브 하나를 바꿔 비교하는 것이 실제로 도는가.
 *
 * 트렌치 예제의 마지막 단계가 증착이고 그 커버리지가 이 예제의 요점이다 —
 * 0.3이면 보이드가 갇히고 1.0이면 안 갇힌다. 딱 비교하고 싶은 노브다.
 */
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
mkdirSync("shots-cmp", { recursive: true });
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1500, height: 1000 }, deviceScaleFactor: 2 });
const p = await ctx.newPage();
const errs = [];
p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
p.on("pageerror", (e) => errs.push(String(e)));
await p.goto(process.argv[2] ?? "http://localhost:5173/", { waitUntil: "domcontentloaded" });
await p.waitForTimeout(2500);
const hint = p.locator(".hintbar button");
if (await hint.count()) await hint.first().click().catch(() => {});

const steps = p.locator(".steps li.step");
const n = await steps.count();
await steps.nth(n - 1).click();
for (let i = 0; i < 180; i++) {
  const t = await p.locator(".stepbar").first().innerText().catch(() => "");
  const m = t.match(/(\d+)\s*\/\s*(\d+)/);
  if (m && Number(m[1]) === n && !t.includes("계산 중")) break;
  await p.waitForTimeout(1000);
}
await p.waitForTimeout(1500);

const btn = p.locator(".right button.cmp");
console.log(`"다른 값과 비교" 단추 ${await btn.count()}개`);
if (!(await btn.count())) { console.log("없음 — 중단"); await b.close(); process.exit(1); }

// 커버리지 노브(마지막 number 노브)에서 비교를 연다
await btn.last().click();
await p.waitForTimeout(500);
const row = p.locator(".right .cmprow").last();
await row.locator('input[type="number"]').fill("1");
const t0 = Date.now();
await row.locator("button", { hasText: "비교" }).first().click();

for (let i = 0; i < 120; i++) {
  if (await p.locator(".right .cmpnote").count()) break;
  await p.waitForTimeout(500);
}
const note = await p.locator(".right .cmpnote").first().innerText().catch(() => "(없음)");
console.log(`결과: ${note.replace(/\s+/g, " ")}  (${((Date.now() - t0) / 1000).toFixed(1)}s)`);

const fold = p.locator(".tabbar button.ghost");
if (await fold.count()) { await fold.first().click(); await p.waitForTimeout(1200); }
await p.waitForTimeout(1500);
await p.locator(".center").screenshot({ path: "shots-cmp/compare.png" });

// 끄면 차이가 사라져야 한다
await p.locator(".right .cmprow button", { hasText: "끄기" }).first().click();
await p.waitForTimeout(2000);
console.log(`끈 뒤 비교줄 ${await p.locator(".right .cmpnote").count()}개`);
console.log(`콘솔 오류 ${errs.length}건`);
errs.slice(0, 3).forEach((e) => console.log("   " + e.slice(0, 140)));
await b.close();
