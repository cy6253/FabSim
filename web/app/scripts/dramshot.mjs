/**
 * DRAM 예제를 눈으로 본다.
 *
 * 숫자로는 이미 확인했다(dram.test.ts). 여기서 보는 것은 그림이다 — 트렌치가
 * 보이는가, 이음매가 보이드로 뜨는가, 마지막에 커패시터-트랜지스터-플러그-
 * 비트라인이 한 줄로 읽히는가.
 */
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
mkdirSync("shots-dram", { recursive: true });
const url = process.argv[2] ?? "http://localhost:5173/";
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1500, height: 1000 }, deviceScaleFactor: 2 });
const p = await ctx.newPage();
const errs = [];
p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
p.on("pageerror", (e) => errs.push(String(e)));

await p.goto(url, { waitUntil: "domcontentloaded" });
await p.waitForTimeout(2500);
// 안내 카드가 떠 있으면 닫는다
const w = p.locator(".modal-box.welcome");
if (await w.count()) await w.locator("button").last().click();
await p.waitForTimeout(400);

await p.selectOption("header select", "dram");
console.log("DRAM 예제 열기");

const steps = p.locator(".steps li.step");
const settle = async () => {
  for (let i = 0; i < 200; i++) {
    const t = await p.locator(".stepbar").first().innerText().catch(() => "");
    if (t && !t.includes("계산 중") && !(await p.locator("header .meta").count())) break;
    await p.waitForTimeout(500);
  }
  await p.waitForTimeout(1200);
};
await p.waitForTimeout(1500);
console.log(`단계 ${await steps.count()}개`);

for (const [k, tag] of [[11, "12-이음매"], [17, "18-커패시터"], [43, "44-완성"]]) {
  await steps.nth(k).click();
  await settle();
  const bar = await p.locator(".stepbar").first().innerText();
  const leg = await p.locator(".legend").first().innerText();
  console.log(`${tag}: ${bar.split("\n").join(" ").slice(0, 90)}`);
  console.log(`   범례: ${leg.split("\n").join(" ")}`);
  await p.screenshot({ path: `shots-dram/${tag}.png` });
}
console.log(`콘솔 오류 ${errs.length}건${errs.length ? ": " + errs.slice(0, 3).join(" | ") : ""}`);
await b.close();
