/**
 * 영어 화면 점검 — 한국어가 새어 나온 자리가 있는지 눈으로 본다.
 *
 *   node scripts/langshot.mjs [url] [en|ko]
 *
 * 첫 화면·CMOS 마지막 단계·측정 탭·진단·재질 표·마스크 편집기를 찍고,
 * 각 화면 텍스트에 남은 한글 줄을 stderr로 보고한다.
 */
import { open, URL_OF, toLastStep, settled, tab } from "./lib.mjs";

const lang = process.argv[3] ?? "en";
const out = `shots/lang-${lang}`;
const { b, p, errs } = await open({ url: URL_OF(), lang, settle: 3000 });
import { mkdirSync } from "node:fs";
mkdirSync(out, { recursive: true });

const leak = async (name) => {
  const text = await p.locator("body").innerText();
  const lines = text.split("\n").filter((l) => /[가-힣]/.test(l));
  if (lang === "en" && lines.length) console.error(`[${name}] 한글 ${lines.length}줄:\n  ` + lines.slice(0, 12).join("\n  "));
  await p.screenshot({ path: `${out}/${name}.png` });
};

// 첫 화면(안내 카드는 open()이 닫았다 — 다시 연다)
await p.locator(".menuwrap button").first().click();
await p.locator(".menu button", { hasText: /welcome|처음 안내/i }).click();
await p.waitForTimeout(300);
await leak("1-welcome");
await p.locator(".modal-box.welcome button").last().click();

await p.locator("select").first().selectOption({ index: 1 }); // 첫 예제(트렌치)
await p.waitForTimeout(1500);
await toLastStep(p);
await settled(p);
await leak("2-example");

await tab(p, /Diagnostics|진단/);
await leak("3-diagnostics");

await tab(p, /Measure|측정/);
await leak("4-measure");

await p.locator(".menuwrap button").first().click();
await p.locator(".menu button", { hasText: /Materials|재질·공정/ }).click();
await p.waitForTimeout(500);
await leak("5-library");
await p.keyboard.press("Escape");
await p.locator(".modal button", { hasText: /Close|닫기/ }).first().click().catch(() => {});

await p.locator(".menuwrap button").first().click();
await p.locator(".menu button", { hasText: /Edit masks|마스크 편집/ }).click();
await p.waitForTimeout(500);
await leak("6-masks");

await p.keyboard.press("Escape");
await p.locator(".modal button", { hasText: /Close|닫기/ }).first().click().catch(() => {});

// 언어 단추 — 누르면 다시 읽고 반대 언어가 된다
await p.locator("button.lang").click();
await p.waitForTimeout(3000);
const flipped = await p.locator("select").first().innerText();
console.log(`언어 전환 후 예제 목록 첫 줄: ${flipped.split(String.fromCharCode(10))[0]}`);
await leak("7-flipped");

console.log(`콘솔 오류 ${errs.length}건`, errs.slice(0, 3));
await b.close();
