/**
 * 점검용 레시피 다섯을 앱에 열어 화면과 콘솔을 본다.
 *
 * 실행기로 돌려 보는 것과 앱에서 여는 것은 다른 검사다 — 워커 프로토콜,
 * 메시 생성, 진단 패널, 측정 탭이 여기서만 지나간다.
 */
import { chromium } from "playwright";
import { mkdirSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const URL = process.argv[2] ?? "http://localhost:5173/";
const here = dirname(fileURLToPath(import.meta.url));
const dir = resolve(here, "../recipes/checks");
mkdirSync("shots-check", { recursive: true });

const b = await chromium.launch();
let bad = 0;

for (const file of readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
  const ctx = await b.newContext({ viewport: { width: 1500, height: 950 }, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  const errs = [];
  p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
  p.on("pageerror", (e) => errs.push(String(e)));

  await p.goto(URL, { waitUntil: "domcontentloaded" });
  await p.waitForTimeout(2200);
  const hint = p.locator(".hintbar button");
  if (await hint.count()) await hint.first().click().catch(() => {});

  await p.locator('input[type="file"]').first().setInputFiles(resolve(dir, file));
  await p.waitForTimeout(2000);

  const steps = p.locator(".steps li.step");
  const n = await steps.count();
  await steps.nth(n - 1).click();

  // 계산이 끝날 때까지 — "계산 중"이 사라져야 한다
  let done = false;
  for (let i = 0; i < 180; i++) {
    const t = await p.locator(".stepbar").first().innerText().catch(() => "");
    const m = t.match(/(\d+)\s*\/\s*(\d+)/);
    if (m && m[1] === m[2] && !t.includes("계산 중")) { done = true; break; }
    await p.waitForTimeout(1000);
  }
  await p.waitForTimeout(1500);

  // 진단 배지
  const diagTab = p.locator(".tabbar button", { hasText: "진단" }).first();
  const diagText = await diagTab.innerText().catch(() => "");
  // 오류 배너가 떴는가
  const errBanner = await p.locator(".simerror, .error").count();

  const f = file.replace(".fabsim.json", "");
  await p.locator(".center").screenshot({ path: `shots-check/${f}.png` });

  const ok = done && errs.length === 0 && errBanner === 0;
  if (!ok) bad++;
  console.log(
    `${ok ? "OK  " : "FAIL"} ${f}: ${n}단계 · 계산완료=${done} · 콘솔오류=${errs.length} · 오류배너=${errBanner} · 탭="${diagText.replace(/\n/g, " ")}"`,
  );
  errs.slice(0, 3).forEach((e) => console.log("      " + e.slice(0, 160)));
  await ctx.close();
}
await b.close();
console.log(bad ? `\n${bad}건 실패` : "\n다섯 다 통과");
