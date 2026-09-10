/**
 * 전류 보기 화면 캡처 — 게이트를 열었을 때와 닫았을 때.
 *
 * 확인하려는 것은 하나다: **전류 그림에서 채널이 켜졌다 꺼지는 것이 보이는가.**
 * 전위 그림으로는 안 보인다는 것이 이 기능을 추가한 이유이므로, 같은 구조를
 * 같은 절단면에서 재질·전위·전류 셋으로 나란히 찍어 비교할 수 있게 한다.
 */
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const URL = process.argv[2] ?? "http://localhost:5173/";
mkdirSync("shots", { recursive: true });

const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1600, height: 950 }, deviceScaleFactor: 2 });
const p = await ctx.newPage();
const errs = [];
p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
p.on("pageerror", (e) => errs.push(String(e)));

const log = (m) => console.log(m);

await p.goto(URL, { waitUntil: "domcontentloaded" });
await p.waitForTimeout(2500);
// 처음 온 브라우저에는 안내 카드가 먼저 뜬다. 이걸 안 닫으면 그 뒤 클릭이
// 전부 카드에 막힌다 — 카드는 이 스크립트보다 나중에 생겼다.
const card = p.locator(".modal-box.welcome");
if (await card.count()) await card.locator("button").last().click().catch(() => {});
await p.waitForTimeout(400);
const hint = p.locator(".hintbar button");
if (await hint.count()) await hint.first().click().catch(() => {});

/** 단계바가 "n / n"에 도착할 때까지 — 계산이 끝났다는 뜻이다. */
async function waitDone(label, timeout = 180000) {
  const t0 = Date.now();
  for (;;) {
    const txt = await p.locator(".stepbar").first().innerText().catch(() => "");
    const m = txt.match(/(\d+)\s*\/\s*(\d+)/);
    if (m && m[1] === m[2] && Number(m[2]) > 1) {
      log(`  ${label}: ${m[0]} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
      return;
    }
    if (Date.now() - t0 > timeout) throw new Error(`${label} 시간 초과 — 마지막: ${txt}`);
    await p.waitForTimeout(1000);
  }
}

log("예제 여는 중…");
await p.locator("header select").first().selectOption("mosfet_iv");
await p.waitForTimeout(2000);
// 지연 평가라 보고 있는 단계까지만 돈다 — 마지막 줄을 눌러 끝까지 계산시킨다.
const steps = p.locator(".steps li.step");
const n = await steps.count();
log(`  단계 ${n}개 — 마지막 줄로 이동`);
await steps.nth(n - 1).click();
await p.waitForTimeout(1500);
await waitDone("계산");
await p.waitForTimeout(2500);

// 측정 탭
log("측정 탭 여는 중…");
await p.locator(".tabbar button", { hasText: "측정" }).first().click();
await p.waitForTimeout(600);

const sweepRow = p.locator(".sweeprow");
/** 스윕 설정을 채우고 "전류 풀기"를 누른 뒤 곡선이 나올 때까지 기다린다. */
async function measure(from, to, points) {
  await sweepRow.locator("select").first().selectOption({ label: "게이트" });
  await p.waitForTimeout(300);
  const nums = sweepRow.locator('input[type="number"]');
  await nums.nth(0).fill(String(from));
  await nums.nth(1).fill(String(to));
  await nums.nth(2).fill(String(points));
  await p.waitForTimeout(200);
  const t0 = Date.now();
  await p.locator(".sweeprow button.primary").click();
  for (;;) {
    const busy = await p.locator(".sweeprow button.primary").innerText();
    if (!busy.includes("푸는 중")) break;
    if (Date.now() - t0 > 180000) throw new Error("측정 시간 초과");
    await p.waitForTimeout(500);
  }
  await p.waitForTimeout(1200);
  log(`  측정 ${from}→${to}V ${points}점 (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
}

/** 도구줄 토글 하나만 켜고 나머지는 끈다. */
async function paint(which) {
  for (const name of ["도핑", "전압", "전류"]) {
    const box = p.locator(".viewtools label.toggle", { hasText: name }).locator("input");
    if (!(await box.count())) continue;
    const on = await box.first().isChecked();
    if ((name === which) !== on) {
      await box.first().click();
      await p.waitForTimeout(400);
    }
  }
  await p.waitForTimeout(1600);
}

/**
 * 절단 — 축과 위치.
 *
 * 축 선택은 `.viewtools`의 **두 번째** select다(첫째는 부드럽게/복셀). 처음에는
 * 첫째를 잡고 selectOption("y")를 불렀는데, 실패를 catch로 삼켜 버려서 x축이
 * 32로 잘린 채 찍혔다 — 구조가 거의 다 날아간 그림이었다. 값도 x/y/z가 아니라
 * 0/1/2다.
 */
async function cut(axis, v) {
  const sel = p.locator(".viewtools select").nth(1);
  await sel.selectOption(String(axis));
  await p.waitForTimeout(500);
  const got = await sel.inputValue();
  if (got !== String(axis)) throw new Error(`절단 축이 안 바뀌었다: ${got}`);
  await p.locator(".viewtools input[type=range]").last().fill(String(v));
  await p.waitForTimeout(2000);
  const shown = await p.locator(".viewtools input[type=number]").last().inputValue();
  log(`  절단 ${["x", "y", "z"][axis]} = ${shown}`);
}

/**
 * 아래 탭을 접었다 폈다.
 *
 * 측정 탭이 열려 있으면 3D 칸이 납작해져서(1310×400) 구조가 잘려 나온다.
 * 카메라는 칸 비율에 맞춰 다시 맞춰지므로, 접기만 해도 제대로 잡힌다.
 */
async function details(open) {
  const fold = p.locator(".tabbar button.ghost");
  const tab = p.locator(".tabbar button", { hasText: "측정" }).first();
  const isOpen = (await fold.count()) > 0;
  if (open && !isOpen) await tab.click();
  else if (!open && isOpen) await fold.first().click();
  await p.waitForTimeout(1500);
}

/** 3D를 끌어 돌린다 — 잘린 면이 카메라 쪽을 보게. */
async function orbit(dx, dy) {
  const box = await p.locator(".view3d canvas").boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await p.mouse.move(cx, cy);
  await p.mouse.down();
  await p.mouse.move(cx + dx, cy + dy, { steps: 20 });
  await p.mouse.up();
  await p.waitForTimeout(1200);
}

log("게이트 0 → 3V 스윕…");
await measure(0, 3, 7);

// 곡선과 표가 보이는 전체 화면
await p.screenshot({ path: "shots/cur-1-sweep.png" });

// 잘라서 안을 본다. 평판 소자라 y로 자르면 채널이 지나는 x–z 단면이 나온다.
log("단면으로 자르는 중…");
await details(false);
await cut(1, 32);

for (const [mode, file] of [["없음", "cur-2-material"], ["전압", "cur-3-voltage"], ["전류", "cur-4-current"]]) {
  await paint(mode);
  await p.locator(".center").screenshot({ path: `shots/${file}.png` });
  log(`  찍음: ${file}`);
}

// 게이트를 닫은 상태 — 같은 자리에서 전류가 사라져야 한다
log("게이트 0V로 다시 측정 (꺼진 상태)…");
await details(true);
await measure(0, 0.2, 2);
await details(false);
await paint("전류");
await p.locator(".center").screenshot({ path: "shots/cur-5-current-off.png" });

// 다시 열어 놓고 끝낸다 — 마지막 전체 화면은 켜진 쪽이어야 읽힌다
log("게이트 0 → 3V 다시…");
await details(true);
await measure(0, 3, 7);
await p.screenshot({ path: "shots/cur-6-full.png" });
await details(false);
await paint("전류");
await p.locator(".center").screenshot({ path: "shots/cur-4-current.png" });

log(`오류 ${errs.length}건`);
errs.slice(0, 5).forEach((e) => log("   " + e));
await b.close();
