/**
 * 처음 온 사람이 보는 것을 그대로 본다.
 *
 * 저장된 상태가 없는 새 브라우저여야 뜻이 있다 — 그래서 매번 새 컨텍스트다.
 * 확인하는 것은 셋: 카드가 뜨는가, "예제 돌려 보기"가 정말 돌아가는가,
 * 한 번 닫으면 다시 안 뜨는가.
 */
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
mkdirSync("shots-welcome", { recursive: true });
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
console.log(`안내 카드 ${await card.count()}개`);
if (!(await card.count())) { console.log("안 뜸 — 중단"); await b.close(); process.exit(1); }
console.log(`제목: ${await card.locator("h2").innerText()}`);
await p.screenshot({ path: "shots-welcome/1-card.png" });

// "예제 돌려 보기"
await card.locator("button.primary").click();
await p.waitForTimeout(1200);
console.log(`누른 뒤 카드 ${await p.locator(".modal-box.welcome").count()}개`);

// 자동 진행이 실제로 단계를 넘기는가
const stepOf = async () => {
  const t = await p.locator(".stepbar").first().innerText().catch(() => "");
  const m = t.match(/(\d+)\s*\/\s*(\d+)/);
  return m ? [Number(m[1]), Number(m[2])] : [0, 0];
};
let seen = [];
for (let i = 0; i < 90; i++) {
  const [k, n] = await stepOf();
  if (k && !seen.includes(k)) seen.push(k);
  if (k && k === n) break;
  await p.waitForTimeout(1000);
}
const [k, n] = await stepOf();
console.log(`자동 진행: 거쳐 간 단계 ${seen.join("→")} · 끝 ${k}/${n}`);
await p.screenshot({ path: "shots-welcome/2-played.png" });

// 다시 열면 안 떠야 한다 (같은 컨텍스트 = 같은 localStorage)
const p2 = await ctx.newPage();
await p2.goto(url, { waitUntil: "domcontentloaded" });
await p2.waitForTimeout(2500);
console.log(`다시 열었을 때 카드 ${await p2.locator(".modal-box.welcome").count()}개 (0이어야 함)`);
console.log(`힌트줄 ${await p2.locator(".hintbar").count()}개`);

// ⋯ 메뉴에서 다시 보기
await p2.locator("header .more, header button").last().click();
await p2.waitForTimeout(300);
const again = p2.locator("text=처음 안내 다시 보기");
console.log(`"처음 안내 다시 보기" ${await again.count()}개`);
if (await again.count()) {
  await again.first().click();
  await p2.waitForTimeout(500);
  console.log(`다시 보기로 뜬 카드 ${await p2.locator(".modal-box.welcome").count()}개`);
}
console.log(`콘솔 오류 ${errs.length}건${errs.length ? ": " + errs.slice(0, 3).join(" | ") : ""}`);
await b.close();
