/**
 * 화면 점검 스크립트가 같이 쓰는 것들.
 *
 * 스크립트 열이 저마다 "브라우저 열고 · 덮개 닫고 · 계산 끝나기를 기다린다"를
 * 다시 쓰고 있었다. 그 자리에서 세 번 물렸다:
 *
 *  ① 안내 카드가 나중에 생기면서 그 뒤 클릭이 전부 카드에 막혔다. 넷은
 *     고쳤는데 넷은 못 고쳐서, 그 넷은 새 브라우저에서 조용히 실패하고 있었다
 *     (CI가 도는 smoke.mjs가 그중 하나였다).
 *  ② 단계바의 "n / n"은 **고른** 단계이지 계산된 단계가 아니다. 그것만 보고
 *     찍었다가 8단계를 그려 놓고 44단계라고 적힌 그림을 얻었다.
 *  ③ 단계를 누른 직후에는 워커가 아직 대답을 안 해 "계산 중"이 안 떠 있다.
 *     그 틈에 빠져나가면 ②와 같은 일이 난다. 연달아 세 번 깨끗해야 한다.
 *
 * 한 군데 두면 다음에 화면이 바뀔 때 한 번만 고치면 된다.
 */
import { chromium } from "playwright";

export const URL_OF = (i = 2) => process.argv[i] ?? "http://localhost:5173/";

/**
 * 브라우저를 열고 앱을 띄운 뒤 **길을 막는 것들을 치운다.**
 *
 * 콘솔 오류는 계속 모은다 — 스크립트가 끝에 세어 보고 0인지 말할 수 있게.
 */
export async function open(opt = {}) {
  const b = await chromium.launch();
  const ctx = await b.newContext({
    viewport: opt.viewport ?? { width: 1500, height: 1000 },
    deviceScaleFactor: opt.scale ?? 2,
    // 앱은 브라우저 언어를 따른다. 점검 스크립트는 한국어 글자로 단추를 찾으니
    // 기본을 한국어로 못 박고, 영어 화면을 볼 때만 opt.lang으로 바꾼다.
    locale: "ko-KR",
    ...(opt.context ?? {}),
  });
  // 언어는 앱이 뜨기 전에 localStorage에 있어야 한다 — 모듈 초기화 때 읽는다.
  if (opt.lang)
    await ctx.addInitScript((l) => { if (!localStorage.getItem("fabsim.lang")) localStorage.setItem("fabsim.lang", l); }, opt.lang);
  const p = await ctx.newPage();
  const errs = [];
  p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
  p.on("pageerror", (e) => errs.push(String(e)));
  await p.goto(opt.url ?? URL_OF(), { waitUntil: "domcontentloaded" });
  await p.waitForTimeout(opt.settle ?? 2500);
  await dismiss(p);
  return { b, ctx, p, errs };
}

/** 처음 온 브라우저에 뜨는 안내 카드와 힌트줄을 닫는다. */
export async function dismiss(p) {
  const card = p.locator(".modal-box.welcome");
  if (await card.count()) await card.locator("button").last().click().catch(() => {});
  await p.waitForTimeout(400);
  const hint = p.locator(".hintbar button");
  if (await hint.count()) await hint.first().click().catch(() => {});
  await p.waitForTimeout(200);
}

/** 마지막 단계를 눌러 끝까지 계산시킨다. 단계 수를 돌려준다. */
export async function toLastStep(p) {
  const steps = p.locator(".steps li.step");
  const n = await steps.count();
  await steps.nth(n - 1).click();
  return n;
}

/**
 * 고른 단계가 **실제로 계산돼 화면에 올라올 때까지** 기다린다.
 *
 * want를 주면 그 번호에 도착하기를 기다리고, 안 주면 "n / n"이면 된다.
 */
export async function settled(p, want, timeoutMs = 300000) {
  const t0 = Date.now();
  let clean = 0;
  for (;;) {
    const t = await p.locator(".stepbar").first().innerText().catch(() => "");
    const m = t.match(/(\d+)\s*\/\s*(\d+)/);
    const at = m && (want === undefined ? m[1] === m[2] : Number(m[1]) === want);
    clean = at && !/계산 중|computing/i.test(t) ? clean + 1 : 0;
    if (clean >= 3) return ((Date.now() - t0) / 1000).toFixed(1);
    if (Date.now() - t0 > timeoutMs) throw new Error(`계산 대기 시간 초과 — 마지막: ${t}`);
    await p.waitForTimeout(500);
  }
}

/** 아래 탭 하나를 연다. */
export async function tab(p, name) {
  await p.locator(".tabbar button", { hasText: name }).first().click();
  await p.waitForTimeout(600);
}

/** 측정 탭에서 스윕을 돌리고 끝날 때까지 기다린다. */
export async function sweep(p, { electrode, from, to, points } = {}) {
  const row = p.locator(".sweeprow");
  /*
   * 이름표로 찾는다. 예전에는 "첫 번째 select"였는데, 앞에 질문 고르기가
   * 생기자 조용히 엉뚱한 것을 골랐다 — 자리로 찾으면 화면이 바뀔 때마다 깨진다.
   */
  if (electrode) {
    await row.locator('select[data-k="sweep"]').selectOption({ label: electrode });
    await p.waitForTimeout(300);
  }
  const nums = row.locator('input[type="number"]');
  if (from !== undefined) await nums.nth(0).fill(String(from));
  if (to !== undefined) await nums.nth(1).fill(String(to));
  if (points !== undefined) await nums.nth(2).fill(String(points));
  await p.waitForTimeout(200);
  const t0 = Date.now();
  await row.locator("button.primary").click();
  for (;;) {
    if (!(await row.locator("button.primary").innerText()).includes("푸는 중")) break;
    if (Date.now() - t0 > 300000) throw new Error("측정 시간 초과");
    await p.waitForTimeout(500);
  }
  await p.waitForTimeout(1200);
  return ((Date.now() - t0) / 1000).toFixed(1);
}

/** 콘솔 오류를 세어 한 줄로. 스크립트마다 끝에 같은 말을 적고 있었다. */
export const errLine = (errs) =>
  `콘솔 오류 ${errs.length}건${errs.length ? ": " + errs.slice(0, 3).join(" | ") : ""}`;

/** 무엇을 재나 — "point" | "current" | "transfer". */
export async function mode(p, m) {
  await p.locator('.sweeprow select[data-k="mode"]').selectOption(m);
  await p.waitForTimeout(400);
}

/** 열어 둘 전극 (전압을 안 걸고 전위만 잰다). 이름으로 고른다. */
export async function openTerminal(p, name) {
  await p.locator('.sweeprow select[data-k="open"]').selectOption({ label: name });
  await p.waitForTimeout(300);
}

/** 단면 색칠 — "none" | "voltage" | "current". */
export async function paint(p, m) {
  await p.locator('.sweeprow select[data-k="paint"]').selectOption(m);
  await p.waitForTimeout(800);
}
