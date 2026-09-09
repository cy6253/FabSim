/**
 * 둘러보기가 실제로 짚는가.
 *
 * 확인하는 것: 대목마다 테두리가 **실제 자리에 생기는가**(못 찾으면 화면
 * 가운데로 도망간다), 설명 상자가 그 자리를 가리지는 않는가, 대목이 요구하는
 * 단계로 화면이 따라오는가.
 */
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
mkdirSync("shots-tour", { recursive: true });
const url = process.argv[2] ?? "http://localhost:5173/";
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1500, height: 1000 }, deviceScaleFactor: 2 });
const p = await ctx.newPage();
const errs = [];
p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
p.on("pageerror", (e) => errs.push(String(e)));

await p.goto(url, { waitUntil: "domcontentloaded" });
await p.waitForTimeout(2500);
const card = p.locator(".modal-box.welcome");
if (await card.count()) await card.locator("button.primary").click();
else {
  // 이미 본 사람: 메뉴로 연다
  await p.locator("header .menuwrap button").first().click();
  await p.waitForTimeout(300);
  await p.locator("text=사용법 둘러보기").first().click();
}
await p.waitForTimeout(1500);

const overlap = (a, b) =>
  a && b && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

let i = 0;
for (;;) {
  const t = p.locator(".tourcard");
  if (!(await t.count())) break;
  const title = await t.locator("b").innerText();
  const count = await t.locator(".count").innerText();
  // 계산이 끝나야 나타나는 자리가 있다. 잠깐 기다렸다 잰다.
  await p.waitForTimeout(1200);
  const hole = p.locator(".tourhole");
  const has = await hole.count();
  const hb = has ? await hole.boundingBox() : null;
  const cb = await t.boundingBox();
  const step = await p.locator(".stepbar").first().innerText().catch(() => "");
  const m = step.match(/(\d+)\s*\/\s*(\d+)/);
  console.log(
    `${count} ${title} — 테두리 ${has ? `${Math.round(hb.width)}×${Math.round(hb.height)}` : "없음(가운데)"}` +
      `${overlap(hb, cb) ? " ⚠설명이 가림" : ""} · 단계 ${m ? m[1] + "/" + m[2] : "?"}`,
  );
  await p.screenshot({ path: `shots-tour/${String(++i).padStart(2, "0")}.png` });
  const nextBtn = t.locator("button.primary");
  const label = await nextBtn.innerText();
  await nextBtn.click();
  await p.waitForTimeout(700);
  if (label === "끝") break;
}
console.log(`끝난 뒤 투어 ${await p.locator(".tourcard").count()}개 (0이어야 함)`);
console.log(`콘솔 오류 ${errs.length}건${errs.length ? ": " + errs.slice(0, 3).join(" | ") : ""}`);
await b.close();
