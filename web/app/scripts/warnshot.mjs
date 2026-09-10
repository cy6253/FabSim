/** MOS 커패시터를 열어 측정하고, 경고가 실제로 화면에 뜨는지 본다. */
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
const here = dirname(fileURLToPath(import.meta.url));
mkdirSync("shots-warn", { recursive: true });
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1500, height: 1000 }, deviceScaleFactor: 2 });
const p = await ctx.newPage();
const errs = [];
p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
p.on("pageerror", (e) => errs.push(String(e)));
await p.goto(process.argv[2] ?? "http://localhost:5173/", { waitUntil: "domcontentloaded" });
await p.waitForTimeout(2200);
// 처음 온 브라우저에는 안내 카드가 먼저 뜬다. 이걸 안 닫으면 그 뒤 클릭이
// 전부 카드에 막힌다 — 카드는 이 스크립트보다 나중에 생겼다.
const card = p.locator(".modal-box.welcome");
if (await card.count()) await card.locator("button").last().click().catch(() => {});
await p.waitForTimeout(400);
const hint = p.locator(".hintbar button");
if (await hint.count()) await hint.first().click().catch(() => {});
await p.locator('input[type="file"]').first()
  .setInputFiles(resolve(here, "../recipes/checks/03-moscap.fabsim.json"));
await p.waitForTimeout(2000);
const steps = p.locator(".steps li.step");
await steps.nth((await steps.count()) - 1).click();
for (let i = 0; i < 120; i++) {
  const t = await p.locator(".stepbar").first().innerText().catch(() => "");
  const m = t.match(/(\d+)\s*\/\s*(\d+)/);
  if (m && m[1] === m[2] && !t.includes("계산 중")) break;
  await p.waitForTimeout(1000);
}
await p.waitForTimeout(1200);
await p.locator(".tabbar button", { hasText: "측정" }).first().click();
await p.waitForTimeout(600);
await p.locator(".sweeprow button.primary").click();
for (let i = 0; i < 120; i++) {
  if (!(await p.locator(".sweeprow button.primary").innerText()).includes("푸는 중")) break;
  await p.waitForTimeout(500);
}
await p.waitForTimeout(1500);
const alarms = await p.locator(".measure .alarm").allInnerTexts();
console.log(`경고 ${alarms.length}건`);
alarms.forEach((a) => console.log("  · " + a.replace(/\s+/g, " ").slice(0, 130)));
console.log("전극 표: " + (await p.locator(".measure .els").innerText()).replace(/\n/g, " | "));
console.log(`콘솔 오류 ${errs.length}건`);
await p.locator(".details").screenshot({ path: "shots-warn/moscap-warn.png" });
await b.close();
