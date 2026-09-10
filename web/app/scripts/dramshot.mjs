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
/**
 * 그 단계가 **실제로 계산돼 화면에 올라올 때까지** 기다린다.
 *
 * "n / n"만 보고 넘어가면 안 된다 — 그건 고른 단계이지 계산된 단계가 아니다.
 * 예전에 그렇게 찍었다가 6단계를 그려 놓고 44단계라고 적힌 그림을 얻었다.
 */
const settle = async (want) => {
  /*
   * 한 번 깨끗하게 읽혔다고 끝난 것이 아니다. 단계를 누른 직후에는 워커가
   * 아직 대답을 안 해 "계산 중"이 안 떠 있고, 그 틈에 빠져나가면 8단계를
   * 그려 놓고 44단계라고 적힌 그림을 얻는다. 연달아 세 번 깨끗해야 인정한다.
   */
  let clean = 0;
  for (let i = 0; i < 600; i++) {
    const t = await p.locator(".stepbar").first().innerText().catch(() => "");
    clean = t.includes(`${want} / `) && !t.includes("계산 중") ? clean + 1 : 0;
    if (clean >= 3) break;
    await p.waitForTimeout(500);
  }
  await p.waitForTimeout(1500);
};
await p.waitForTimeout(1500);
console.log(`단계 ${await steps.count()}개`);

for (const [k, tag] of [[43, "44-완성"]]) {
  await steps.nth(k).click();
  await settle(k + 1);
  const bar = await p.locator(".stepbar").first().innerText();
  const leg = await p.locator(".legend").first().innerText();
  console.log(`${tag}: ${bar.split("\n").join(" ").slice(0, 90)}`);
  console.log(`   범례: ${leg.split("\n").join(" ")}`);
  await p.screenshot({ path: `shots-dram/${tag}.png` });
}
console.log(`콘솔 오류 ${errs.length}건${errs.length ? ": " + errs.slice(0, 3).join(" | ") : ""}`);
await b.close();
