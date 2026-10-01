/**
 * 링크 미리보기 그림(public/og.png)을 실제 화면에서 찍는다.
 *
 * 카카오톡·슬랙에 링크를 붙이면 뜨는 그림이다. 따로 그린 홍보 이미지 대신 앱을
 * 그대로 찍는다 — 눌러서 들어갔을 때 보이는 것과 같아야 하고, 화면이 바뀌면
 * 이 스크립트를 한 번 다시 돌리면 된다.
 *
 *   npm run build && npm run serve:dist     # 다른 터미널에서
 *   node scripts/ogshot.mjs http://localhost:5200/
 *   node scripts/ogshot.mjs http://localhost:5200/ --example=trench --hide= --out=shots/og.png
 *
 * 기본값은 지금 og.png를 만든 그대로다 — CMOS 인버터 끝 단계에서 SiO2를 숨긴
 * 장면. 끝 단계는 산화막이 전부를 덮고 있어 그대로 찍으면 노란 상자 하나다.
 * 숨기면 콘택·배선·게이트가 드러난다.
 *
 * 크기는 1200×630(미리보기 표준 비율 1.91:1). 1200폭 창에서는 세 칸이 비좁아
 * 3D가 작게 나오므로, 1600폭 창을 0.75배로 찍어 같은 크기에 화면을 더 담는다.
 */
import { open, settled, toLastStep, errLine } from "./lib.mjs";

const URL = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "http://localhost:5200/";
const flag = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const EXAMPLE = flag("example", "cmos");
const HIDE = flag("hide", "SiO2").split(",").filter(Boolean);
const OUT = flag("out", "public/og.png");

const { b, p, errs } = await open({ url: URL, viewport: { width: 1600, height: 840 }, scale: 0.75 });

await p.locator("header.topbar select").first().selectOption(EXAMPLE);
await p.waitForTimeout(1500);
const n = await toLastStep(p);
console.log(`${EXAMPLE} — ${n}단계까지 계산 중…`);
console.log(`  ${await settled(p)}초`);

for (const m of HIDE) {
  const chip = p.locator(".legend button.chip", { hasText: new RegExp(`^${m}$`) });
  if (!(await chip.count())) throw new Error(`범례에 ${m}이 없다`);
  await chip.first().click();
}
// 3D 메시는 계산이 끝난 뒤 따로 만들어지고, 숨기면 다시 만든다. 한숨 돌린 뒤 찍는다.
await p.waitForTimeout(4000);

await p.screenshot({ path: OUT });
console.log(`→ ${OUT}${HIDE.length ? ` (숨김: ${HIDE.join(", ")})` : ""}`);
console.log(errLine(errs));
await b.close();
