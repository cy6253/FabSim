/**
 * "이 단계가 어디를 겨누나" 표시가 실제로 맞는 자리를 칠하는지 본다.
 *
 * 전극 단계(탐침 자리)와 노광 단계(마스크) 둘을 찍는다. 전극은 사용자가
 * "이미지에서 소스가 어디야?"라고 물었던 바로 그 자리다.
 */
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
mkdirSync("shots-fp", { recursive: true });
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
await p.locator("header select").first().selectOption("mosfet_iv");
await p.waitForTimeout(2000);

const steps = p.locator(".steps li.step");
async function goto(n, label) {
  await steps.nth(n - 1).click();
  for (let i = 0; i < 180; i++) {
    const t = await p.locator(".stepbar").first().innerText().catch(() => "");
    const m = t.match(/(\d+)\s*\/\s*(\d+)/);
    if (m && Number(m[1]) === n && !t.includes("계산 중")) break;
    await p.waitForTimeout(1000);
  }
  await p.waitForTimeout(1500);
  const fold = p.locator(".tabbar button.ghost");
  if (await fold.count()) { await fold.first().click(); await p.waitForTimeout(1000); }
  const box = p.locator(".viewtools label.toggle", { hasText: label }).locator("input");
  const n2 = await box.count();
  console.log(`${n}단계: "${label}" 토글 ${n2 ? "있음" : "없음"}`);
  if (!n2) return false;
  // 켜는 것이지 뒤집는 것이 아니다. 토글 상태는 단계를 옮겨도 남아 있어서,
  // 앞 단계에서 켜 둔 것을 여기서 클릭하면 꺼진다 — 처음에 그렇게 찍혔다.
  if (!(await box.first().isChecked())) await box.first().click();
  await p.waitForTimeout(2000);
  console.log(`   토글 상태: ${await box.first().isChecked() ? "켜짐" : "꺼짐"}`);
  return true;
}

// 21단계 = 전극 소스
if (await goto(21, "탐침 자리"))
  await p.locator(".center").screenshot({ path: "shots-fp/electrode.png" });
// 7단계 = 노광(게이트 마스크)
if (await goto(7, "마스크"))
  await p.locator(".center").screenshot({ path: "shots-fp/mask.png" });
// 12단계 = 어닐 — 마스크가 없으니 토글이 없어야 한다
await goto(12, "마스크");

console.log(`콘솔 오류 ${errs.length}건`);
await b.close();
