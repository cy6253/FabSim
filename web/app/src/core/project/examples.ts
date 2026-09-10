/**
 * 예제 레시피 — 곧 커리큘럼이다.
 *
 * 교육 범위 결정(2026-09-04): 단위공정 실습(트렌치 증착·LOCOS·STI·게이트·
 * 콘택/플러그)과 완성형 NMOS 하나까지.
 *
 * **CMOS는 범위 밖이었다가 들어왔다(2026-09-06).** 사용자가 이 도구로 93단계짜리
 * 인버터를 직접 끝까지 만들었기 때문이다 — 범위를 정할 때의 근거는 "한 사람이
 * 앉아서 만들기에 너무 길다"였는데, 만들어진 물건이 그 근거를 지웠다. 다만 코드로
 * 옮겨 적지는 않았다. 아래 레시피들은 격자에 상대적인 길이로 쓰여 어느 격자에서도
 * 같은 모양이 나오지만, CMOS는 특정 격자(300×100×64)에 맞춰 손으로 세운 것이라
 * 그 성질이 없다. 그래서 **파일 그대로** 싣는다(recipes/cmos.fabsim.json).
 * 사용자가 저장한 것과 학생이 여는 것이 같은 파일이라는 뜻이기도 하다.
 *
 * 각 레시피는 "무엇을 보라"가 분명해야 한다. 노드 주석(note)이 그 자리이고,
 * 가이드 레슨은 지금 단계에서 거기까지만 한다.
 *
 * **길이를 격자에 상대적으로 쓴다.** 예전에는 두께 30, 시간 26처럼 복셀 절댓값을
 * 박아 뒀는데, 그러면 격자를 키워 해상도를 올리는 순간 구조가 달라진다 —
 * 웨이퍼는 그대로인데 트렌치만 얕아지는 식이다. 이제 `L(0.42)` 처럼 nz에 대한
 * 비율로 쓰므로 어느 격자에서도 같은 모양이 나온다.
 *
 * 산화는 두께가 시간에 비례하지 않아 특별하다. 원하는 두께를 `dealGroveTime`
 * 으로 시간으로 되돌려 쓴다.
 */
import { newProject, validateProject } from "./serialize";
import cmosJson from "./recipes/cmos.fabsim.json";
import { defaultParams } from "./nodes";
import { dealGroveTime } from "../ops";
import { DEFAULT_LIBRARY } from "../library";
import {
  packMask,
  type Project,
  type RecipeNode,
  type GridSpec,
  type ParamValue,
} from "./types";

interface Step {
  type: string;
  params?: Record<string, ParamValue>;
  note?: string;
  /** 이 노드에 물릴 마스크 자산 id. */
  mask?: string;
}

/** 격자에 상대적인 길이·시간 도우미. 레시피는 이것만 쓴다. */
interface Scale {
  grid: GridSpec;
  /** nz에 대한 비율 → 복셀 (최소 1). */
  L: (f: number) => number;
  /** 이 두께의 산화막을 얻는 데 필요한 시간. */
  ox: (condition: string, thickness: number) => number;
  /**
   * 이만큼 파는 데 필요한 시간. 식각액마다 속도(baseRate)가 다르므로 깊이를
   * 초에 그대로 박으면 습식 단계가 의도보다 몇 배 깊어진다.
   */
  etch: (etchant: string, depth: number) => number;
  /** 복셀 한 변의 물리 크기 [nm]. 격자를 촘촘히 하면 이 값이 작아진다. */
  nm: number;
}

/**
 * 기준 격자(nz=72)에서 복셀 한 변이 몇 nm인가.
 *
 * 웨이퍼 단면의 물리 높이를 격자와 무관하게 붙들어 두는 값이다. nz=72에 25nm면
 * 스택 전체가 1.8µm — 이 실습들이 다루는 규모다. 격자를 두 배로 촘촘히 하면
 * 복셀이 절반이 되므로 같은 구조가 두 배 해상도로 나오고, **확산 길이도 물리
 * 시간 그대로 두면 자동으로 맞는다**. 예전에는 dt를 격자 제곱으로 손보정했다.
 */
const REF_NM = 25;

function scaleOf(grid: GridSpec): Scale {
  return {
    grid,
    nm: (REF_NM * 72) / grid.nz,
    L: (f) => Math.max(1, Math.round(grid.nz * f)),
    ox: (condition, thickness) => Math.max(1, Math.round(dealGroveTime(condition, thickness))),
    etch: (etchant, depth) => {
      const r = DEFAULT_LIBRARY.proc.byId.etchant[etchant]?.baseRate ?? 1;
      return Math.max(1, Math.round(depth / (r > 0 ? r : 1)));
    },
  };
}

/** 직선 체인 하나를 프로젝트로. 대부분의 레시피가 직선이다. */
function chain(
  name: string,
  grid: GridSpec,
  steps: Step[],
  masks: Project["masks"] = [],
  nmPerVoxel = (REF_NM * 72) / grid.nz,
): Project {
  const p = newProject(name, grid);
  p.nmPerVoxel = Math.round(nmPerVoxel * 100) / 100;
  p.masks = masks;
  const nodes: RecipeNode[] = [];
  let prev: string | undefined;
  steps.forEach((s, i) => {
    const id = `n${i + 1}`;
    nodes.push({
      id,
      type: s.type,
      params: { ...defaultParams(s.type), ...(s.params ?? {}) },
      // pos는 안 넣는다 — 그래프 편집기를 걷어낸 뒤로 읽는 곳이 없다.
      ...(s.note ? { note: s.note } : {}),
    });
    if (prev) p.edges.push({ from: prev, to: id, port: "state" });
    prev = id;

    if (s.mask) {
      const mid = `${id}_mask`;
      nodes.push({
        id: mid,
        type: "mask",
        params: { maskId: s.mask },
      });
      p.edges.push({ from: mid, to: id, port: "mask" });
    }
  });
  p.nodes = nodes;
  return p;
}

/** x0 ≤ x < x1 인 띠. 격자 폭에 대한 비율로 받는다. */
function stripe(id: string, name: string, g: GridSpec, f0: number, f1: number) {
  const px = new Uint8Array(g.nx * g.ny);
  const x0 = Math.round(g.nx * f0), x1 = Math.round(g.nx * f1);
  for (let y = 0; y < g.ny; y++) for (let x = x0; x < x1; x++) px[x + g.nx * y] = 1;
  return packMask(id, name, g.nx, g.ny, px);
}

/**
 * 띠 여러 개를 한 마스크에. 셀을 좌우로 미러링해 놓는 배치에 쓴다.
 *
 * stripe 하나로는 셀 한 벌밖에 못 그린다. DRAM 단면이 DRAM으로 읽히려면
 * **셀 둘이 컨택트 하나를 나눠 쓰는** 모양이어야 한다 — 교과서 그림이 늘
 * 그 모양인 이유는 실제 배치가 그렇기 때문이다.
 */
function stripes(id: string, name: string, g: GridSpec, ranges: [number, number][]) {
  const px = new Uint8Array(g.nx * g.ny);
  for (const [f0, f1] of ranges) {
    const x0 = Math.round(g.nx * f0), x1 = Math.round(g.nx * f1);
    for (let y = 0; y < g.ny; y++) for (let x = x0; x < x1; x++) px[x + g.nx * y] = 1;
  }
  return packMask(id, name, g.nx, g.ny, px);
}

/** 창 두 개 — 소스/드레인처럼 좌우 대칭으로 열린 마스크. 비율로 받는다. */
function twoWindows(id: string, name: string, g: GridSpec, inset: number, gap: number) {
  const px = new Uint8Array(g.nx * g.ny);
  const mid = g.nx >> 1;
  const a = Math.round(g.nx * inset), b = Math.round(g.nx * gap);
  for (let y = 0; y < g.ny; y++) {
    for (let x = a; x < mid - b; x++) px[x + g.nx * y] = 1;
    for (let x = mid + b; x < g.nx - a; x++) px[x + g.nx * y] = 1;
  }
  return packMask(id, name, g.nx, g.ny, px);
}



/* ------------------------------------------------------------------ 레시피 */

/** ① 트렌치 증착 — 스텝 커버리지와 보이드. 가장 짧고 가장 극적인 실습. */
function trenchFill(): Project {
  const s = scaleOf({ nx: 176, ny: 64, nz: 96 });
  // 종횡비가 보이드의 조건이다. 폭 28(종횡비 1.3)에서는 스퍼터 막이 입구를
  // 다 못 닫아 위까지 열린 홈으로 남았다 — 22(1.6)로 좁혀야 실제로 갇힌다.
  const m = stripe("trench", "트렌치 창", s.grid, 0.44, 0.56);
  return chain("트렌치 증착 — 보이드는 왜 생기나", s.grid, [
    { type: "substrate", params: { material: "Si", thickness: s.L(0.42) } },
    { type: "prCoat", params: { thickness: s.L(0.11), planarization: 1 } },
    { type: "expose", mask: "trench", note: "창 하나만 연다" },
    { type: "develop", params: { tone: "positive" } },
    {
      type: "etch",
      params: { etchant: "RIE_silicon", seconds: s.etch("RIE_silicon", s.L(0.36)), anisotropy: 0.97 },
      note: "이방성을 낮춰 보면 마스크 아래로 파고드는 언더컷이 보인다",
    },
    { type: "strip" },
    {
      type: "deposit",
      params: { material: "SiO2", thickness: s.L(0.22), method: "sputter", coverage: -1 },
      note: "여기가 핵심. 커버리지를 0.3 → 1.0으로 올리면 보이드가 사라진다",
    },
  ], [m]);
}

/** ② LOCOS — 질화막 마스크와 bird's beak. */
function locos(): Project {
  const s = scaleOf({ nx: 208, ny: 64, nz: 88 });
  const m = stripe("active", "액티브 영역", s.grid, 0.25, 0.75);
  return chain("LOCOS — 질화막이 산화를 막는다", s.grid, [
    { type: "substrate", params: { material: "Si", thickness: s.L(0.31) } },
    {
      type: "oxidize",
      params: { condition: "wet1000", seconds: s.ox("wet1000", s.L(0.09)) },
      note: "패드 산화막",
    },
    { type: "deposit", params: { material: "Si3N4", thickness: s.L(0.083), method: "LPCVD", coverage: 1 } },
    { type: "prCoat", params: { thickness: s.L(0.097), planarization: 1 } },
    { type: "expose", mask: "active" },
    {
      type: "develop",
      params: { tone: "negative" },
      note: "액티브 위에 PR을 남겨야 한다 — 그래서 negative. positive로 바꾸면 필드와 액티브가 뒤집힌다",
    },
    {
      type: "etch",
      params: { etchant: "RIE_nitride", seconds: s.etch("RIE_nitride", s.L(0.17)), anisotropy: 0.85 },
      note: "필드 쪽 질화막만 걷어낸다. 액티브 위 질화막이 다음 산화를 막는다",
    },
    { type: "strip" },
    {
      type: "oxidize",
      params: { condition: "wet1100", seconds: s.ox("wet1100", s.L(0.2)) },
      note:
        "필드가 액티브보다 2배 넘게 자란다. 가장자리로 기어든 것이 bird's beak — " +
        "침투 거리는 액티브 폭과 무관하게 산화막 두께로 정해지므로, 액티브를 좁히면 " +
        "양쪽 beak이 만나 액티브가 통째로 산화된다. LOCOS가 미세화에서 STI에 밀려난 이유다",
    },
    { type: "etch", params: { etchant: "hot_phosphoric", seconds: s.etch("hot_phosphoric", s.L(0.19)) }, note: "질화막만 벗긴다" },
  ], [m]);
}

/** ③ STI — 트렌치를 채우고 CMP로 평탄화, 정지층이 일하는 걸 본다. */
function sti(): Project {
  const s = scaleOf({ nx: 176, ny: 64, nz: 88 });
  const m = twoWindows("sti", "STI 트렌치", s.grid, 0.07, 0.15);
  return chain("STI — CMP가 정지층에서 멈춘다", s.grid, [
    { type: "substrate", params: { material: "Si", thickness: s.L(0.36) } },
    {
      type: "oxidize",
      params: { condition: "dry1000", seconds: s.ox("dry1000", s.L(0.045)) },
      note: "패드 산화막 — 질화막의 응력을 실리콘에서 떼어 놓는다",
    },
    { type: "deposit", params: { material: "Si3N4", thickness: s.L(0.069), method: "LPCVD", coverage: 1 } },
    { type: "prCoat", params: { thickness: s.L(0.097), planarization: 1 } },
    { type: "expose", mask: "sti" },
    { type: "develop", params: { tone: "positive" } },
    {
      type: "etch",
      params: { etchant: "RIE_nitride", seconds: s.etch("RIE_nitride", s.L(0.14)), anisotropy: 0.9 },
      note: "PR로 질화막에 패턴을 옮긴다. 여기까지가 PR이 할 일이다",
    },
    {
      type: "strip",
      note:
        "실리콘 식각 전에 PR을 벗긴다 — 이제 질화막이 하드마스크다. " +
        "PR을 남기면 긴 실리콘 식각을 못 견디고 도중에 소모된다",
    },
    {
      type: "etch",
      params: { etchant: "RIE_oxide", seconds: s.etch("RIE_oxide", s.L(0.07)), anisotropy: 0.95 },
      note:
        "창 안의 패드 산화막을 먼저 뚫는다. 이 단계가 없으면 다음 실리콘 식각이 " +
        "산화막에서 멈춘다 — 선택비가 0.02라 아예 못 지나간다",
    },
    {
      type: "etch",
      params: { etchant: "RIE_silicon", seconds: s.etch("RIE_silicon", s.L(0.28)), anisotropy: 0.95 },
      note: "트렌치. 질화막이 하드마스크로 버텨 준다",
    },
    {
      type: "deposit",
      params: { material: "SiO2", thickness: s.L(0.31), method: "PECVD", coverage: -1 },
      note: "커버리지가 낮으면 트렌치 안에 보이드가 갇힌다 — 실제 STI의 골칫거리",
    },
    {
      type: "cmp",
      params: { amount: s.L(0.33), slurry: "slurry_oxide" },
      note: "질화막이 정지층. 패드가 그 위에 올라타 트렌치 안 산화막만 남는다",
    },
    { type: "etch", params: { etchant: "hot_phosphoric", seconds: s.etch("hot_phosphoric", s.L(0.17)) } },
  ], [m]);
}

/** ④ 게이트 + 소스/드레인 — 자기정렬을 눈으로 본다. */
function nmos(): Project {
  const s = scaleOf({ nx: 192, ny: 64, nz: 88 });
  const gate = stripe("gate", "게이트", s.grid, 0.44, 0.56);
  const sd = twoWindows("sd", "소스/드레인", s.grid, 0.075, 0.11);
  return chain("NMOS — 게이트가 자기정렬 마스크가 된다", s.grid, [
    { type: "substrate", params: { material: "Si", thickness: s.L(0.36) } },
    {
      type: "oxidize",
      params: { condition: "dry1000", seconds: s.ox("dry1000", s.L(0.057)) },
      note:
        "게이트 산화막. 실물은 아주 얇지만 복셀 격자에서는 최소 2~3복셀은 돼야 " +
        "다음 폴리 식각이 여기서 멈출 수 있다 — 더 얇게 하면 산화막이 아예 안 생기고 " +
        "식각이 기판까지 파고든다",
    },
    { type: "deposit", params: { material: "polySi", thickness: s.L(0.11), method: "LPCVD", coverage: 1 } },
    { type: "prCoat", params: { thickness: s.L(0.097), planarization: 1 } },
    { type: "expose", mask: "gate", note: "정렬 오차 dx를 넣어 보면 소자가 어떻게 망가지는지 보인다" },
    { type: "develop", params: { tone: "negative" }, note: "게이트만 남겨야 하므로 negative" },
    {
      type: "etch",
      params: { etchant: "RIE_poly", seconds: s.etch("RIE_poly", s.L(0.19)), anisotropy: 0.95 },
      note: "게이트 산화막에서 멈춘다 (선택비 100:1)",
    },
    { type: "strip" },
    {
      type: "etch",
      params: { etchant: "BOE", seconds: s.etch("BOE", s.L(0.055)) },
      note:
        "노출된 게이트 산화막을 벗겨 소스/드레인 실리콘을 연다. 게이트 아래는 폴리가 " +
        "덮고 있어 살아남는다. 이 단계를 빼면 웨이퍼 전면이 산화막이라 뒤의 " +
        "실리사이드가 아무 데도 안 생긴다",
    },
    {
      type: "implant",
      params: { species: "As", rp: s.L(0.069), drp: 2.0, dose: 2 },
      mask: "sd",
      note: "게이트가 이온을 막아 채널이 자동으로 정렬된다",
    },
    { type: "anneal", params: { temperature: 1000, seconds: 1800 }, note: "비소는 거의 안 퍼진다 — 같은 1000도 30분에 붕소의 1/3도 못 간다" },
    { type: "deposit", params: { material: "Ti", thickness: s.L(0.055), method: "sputter", coverage: -1 } },
    {
      type: "silicide",
      params: { recipe: "TiSi2", thickness: s.L(0.042) },
      note: "마스크 없이 실리콘이 드러난 곳에만 생긴다",
    },
    {
      type: "etch",
      params: { etchant: "metal_strip", seconds: s.etch("metal_strip", s.L(0.09)) },
      note:
        "반응하지 않은 티타늄만 벗긴다. 실리사이드는 남아 소스·드레인과 게이트에만 " +
        "배선이 붙는다 — 여기까지가 자기정렬(salicide) 한 벌이다",
    },
  ], [gate, sd]);
}

/**
 * ⑤ DRAM 셀 — 소자를 만들고, 선을 잇는다.
 *
 * 앞의 예제들은 소자를 만든 자리에서 끝났다. 여기는 거기서 한 걸음 더 간다:
 * 커패시터를 땅속에 묻고, 그 위에 트랜지스터를 세우고, **컨택트를 파서 금속
 * 배선까지 올린다**. 앞단(FEOL)과 뒷단(BEOL)이 한 흐름으로 이어지는 유일한
 * 예제다.
 *
 * 셀 하나가 트랜지스터 하나 + 커패시터 하나(1T1C)다. 트랜지스터는 문이고,
 * 커패시터는 전하를 담는 통이다. 문을 여는 선이 워드라인, 담긴 것을 읽어
 * 가는 선이 비트라인이다.
 *
 * **종횡비는 만화다.** 실제 딥 트렌치는 폭에 견줘 40~50배 깊다. 복셀 격자로는
 * 그 비율을 못 낸다 — 폭을 4복셀로 줄이면 안이 안 보이고, 깊이를 200복셀로
 * 늘리면 격자가 감당을 못 한다. 여기서는 2.5:1로 줄여 놓았다. 모양은 만화지만
 * 순서와 이유는 실제 그대로다.
 */
function dramCell(): Project {
  const s = scaleOf({ nx: 160, ny: 48, nz: 112 });
  /*
   * 셀 둘을 마주 보게 놓고 가운데 컨택트를 나눠 쓴다.
   *
   *   트렌치  워드라인   비트라인컨택트   워드라인  트렌치
   *   ▓▓▓▓    ▒▒▒▒         ██            ▒▒▒▒     ▓▓▓▓
   *
   * 셀 하나만 그렸더니 "구멍 옆에 트랜지스터 하나"로 보였다. 컨택트를 둘이
   * 나눠 쓰는 것은 그림을 위한 장식이 아니라 면적을 줄이는 실제 배치다.
   */
  const dt = stripes("dt", "딥 트렌치", s.grid, [[0.1, 0.2], [0.8, 0.9]]);
  const wl = stripes("wl", "워드라인", s.grid, [[0.28, 0.38], [0.62, 0.72]]);
  const ct = stripes("ct", "비트라인 컨택트", s.grid, [[0.46, 0.54]]);
  const bl = stripes("bl", "비트라인", s.grid, [[0.4, 0.6]]);

  return chain(
    "DRAM 셀 — 커패시터를 묻고 배선까지 올린다",
    s.grid,
    [
      { type: "substrate", params: { material: "Si", thickness: s.L(0.55) } },

      /* --------------------------------------------------- 딥 트렌치 커패시터 */
      {
        type: "oxidize",
        params: { condition: "dry1000", seconds: s.ox("dry1000", s.L(0.02)) },
        note: "패드 산화막 — 질화막의 응력을 실리콘에서 떼어 놓는다",
      },
      {
        type: "deposit",
        params: { material: "Si3N4", thickness: s.L(0.05), method: "LPCVD", coverage: 1 },
        note: "하드마스크. 깊이 파는 동안 PR은 다 닳는다 — 질화막이 대신 버틴다",
      },
      { type: "prCoat", params: { thickness: s.L(0.1), planarization: 1 } },
      { type: "expose", mask: "dt" },
      { type: "develop", params: { tone: "positive" } },
      {
        type: "etch",
        params: { etchant: "RIE_nitride", seconds: s.etch("RIE_nitride", s.L(0.06)), anisotropy: 0.95 },
        note: "하드마스크를 먼저 뚫는다",
      },
      {
        type: "etch",
        params: { etchant: "RIE_oxide", seconds: s.etch("RIE_oxide", s.L(0.03)), anisotropy: 0.95 },
      },
      {
        type: "etch",
        params: { etchant: "RIE_silicon", seconds: s.etch("RIE_silicon", s.L(0.36)), anisotropy: 0.97 },
        note:
          "딥 트렌치. 이방성을 0.9 아래로 내려 보면 옆으로 퍼져 옆 셀과 붙는다 — " +
          "깊이 팔수록 수직으로 파는 것이 어려워진다는 뜻이다",
      },
      { type: "strip" },
      {
        type: "deposit",
        params: { material: "Si3N4", thickness: s.L(0.018), method: "ALD", coverage: 1 },
        note:
          "노드 유전막. 얇을수록 용량이 커져 좋지만, 얇으면 전하가 새 나가 " +
          "기억이 짧아진다. ALD를 쓰는 이유는 트렌치 바닥까지 같은 두께로 " +
          "입히는 방법이 이것뿐이기 때문이다. — 빠진 것이 하나 있다: 커패시터의 " +
          "바깥 전극은 트렌치를 둘러싼 n+ 기판인데, 이 도구의 이온 주입은 위에서 " +
          "내리꽂는 광선이라 옆벽을 못 적신다. 실제 공정이 가스로 도핑하는 이유가 " +
          "바로 그것이고, 여기서는 그 단계가 빠져 있다고 보면 된다",
      },
      {
        type: "deposit",
        params: { material: "polySi", thickness: s.L(0.22), method: "LPCVD", coverage: 1 },
        note:
          "스토리지 노드를 채운다. **여기 방식을 스퍼터로 바꿔 보라** — 입구가 " +
          "먼저 막혀 커패시터 속에 보이드가 갇힌다. 통에 구멍이 난 셈이라 그 셀은 죽는다",
      },
      {
        type: "cmp",
        params: { amount: s.L(0.24), slurry: "slurry_poly" },
        note: "위에 덮인 폴리를 걷어낸다. 질화막이 거의 안 갈려 그 위에서 멎는다",
      },
      {
        type: "etch",
        params: { etchant: "RIE_poly", seconds: s.etch("RIE_poly", s.L(0.19)), anisotropy: 0.9 },
        note:
          "**되판다.** 완전 컨포멀로 채워도 양쪽에서 자란 막이 가운데서 만나 세로 " +
          "이음매가 남는다(앞 단계에서 보이드 표시를 켜 보라). 되파면 그 자국이 " +
          "다시 열린다 — 실제 공정이 쓰는 방법이 이것이다",
      },
      {
        type: "etch",
        params: { etchant: "hot_phosphoric", seconds: s.etch("hot_phosphoric", s.L(0.07)) },
        note: "하드마스크를 벗긴다. 트렌치 안 노드 유전막도 같이 얇아진다",
      },
      {
        type: "deposit",
        params: { material: "polySi", thickness: s.L(0.16), method: "LPCVD", coverage: 1 },
        note:
          "다시 채운다. 질화막을 먼저 벗겼으므로 입구를 좁히던 목이 없다 — " +
          "이제 자국 없이 메워진다",
      },
      {
        type: "cmp",
        params: { amount: s.L(0.17), slurry: "slurry_poly" },
        note:
          "패드 산화막이 정지층이다. 이것까지 벗겨 놓고 갈면 멈출 것이 없어 " +
          "시간에만 기대게 된다",
      },
      {
        type: "etch",
        params: { etchant: "BOE", seconds: s.etch("BOE", s.L(0.025)) },
        note: "이제 패드 산화막을 걷어 트랜지스터를 세울 맨 실리콘을 낸다. 여기까지가 커패시터 한 벌이다",
      },

      /* ------------------------------------------------------ 액세스 트랜지스터 */
      {
        type: "oxidize",
        params: { condition: "dry1000", seconds: s.ox("dry1000", s.L(0.03)) },
        note: "게이트 산화막. 다음 폴리 식각이 여기서 멈춘다",
      },
      {
        type: "deposit",
        params: { material: "polySi", thickness: s.L(0.09), method: "LPCVD", coverage: 1 },
      },
      { type: "prCoat", params: { thickness: s.L(0.09), planarization: 1 } },
      { type: "expose", mask: "wl", note: "이 선이 워드라인 — 셀의 문을 여는 선이다" },
      { type: "develop", params: { tone: "negative" } },
      {
        type: "etch",
        params: { etchant: "RIE_poly", seconds: s.etch("RIE_poly", s.L(0.14)), anisotropy: 0.95 },
      },
      { type: "strip" },
      {
        type: "etch",
        params: { etchant: "BOE", seconds: s.etch("BOE", s.L(0.035)) },
        note: "게이트 밖 산화막을 벗겨 소스/드레인 실리콘을 연다",
      },
      {
        type: "implant",
        params: { species: "As", rp: s.L(0.05), drp: 1.5, dose: 2 },
        note:
          "마스크가 없다. 게이트가 스스로 이온을 막아 채널이 자동으로 정렬된다 — " +
          "한쪽은 커패시터로, 다른 쪽은 비트라인으로 이어진다",
      },
      { type: "anneal", params: { temperature: 1000, seconds: 1200 } },

      /* ----------------------------------------------------------- 배선 (BEOL) */
      {
        type: "deposit",
        params: { material: "SiO2", thickness: s.L(0.2), method: "LPCVD", coverage: 1 },
        note: "층간 절연막. 소자와 배선을 떼어 놓는다",
      },
      {
        type: "cmp",
        params: { amount: s.L(0.12), slurry: "slurry_oxide" },
        note: "평탄화. 울퉁불퉁한 위에는 금속 선을 못 긋는다",
      },
      {
        type: "prCoat",
        params: { thickness: s.L(0.2), planarization: 1 },
        note: "두껍게 바른다 — 컨택트 식각이 깊어서 얇게 바르면 도중에 PR이 다 탄다",
      },
      { type: "expose", mask: "ct" },
      { type: "develop", params: { tone: "positive" } },
      {
        type: "etch",
        params: { etchant: "RIE_oxide", seconds: s.etch("RIE_oxide", s.L(0.22)), anisotropy: 0.97 },
        note:
          "컨택트 홀. 실리콘까지 닿아야 한다 — 시간을 줄이면 안 닿아 선이 끊기고, " +
          "늘리면 PR이 먼저 타 버린다. 그 사이가 좁다",
      },
      { type: "strip" },
      {
        type: "deposit",
        params: { material: "TiN", thickness: s.L(0.02), method: "ALD", coverage: 1 },
        note: "배리어. 텅스텐과 실리콘이 직접 닿아 섞이는 것을 막는다",
      },
      {
        type: "deposit",
        params: { material: "W", thickness: s.L(0.14), method: "LPCVD", coverage: 1 },
        note: "플러그를 채운다. 좁고 깊은 구멍을 메우는 데는 텅스텐이 낫다",
      },
      {
        type: "cmp",
        params: { amount: s.L(0.15), slurry: "slurry_tungsten" },
        note: "산화막 위 금속만 걷어낸다. 구멍 속에 든 것만 남아 플러그가 된다",
      },
      {
        type: "deposit",
        params: { material: "Al", thickness: s.L(0.09), method: "sputter", coverage: -1 },
      },
      { type: "prCoat", params: { thickness: s.L(0.09), planarization: 1 } },
      { type: "expose", mask: "bl", note: "이 선이 비트라인 — 담긴 것을 읽어 가는 선이다" },
      { type: "develop", params: { tone: "negative" } },
      {
        type: "etch",
        params: { etchant: "RIE_metal", seconds: s.etch("RIE_metal", s.L(0.13)), anisotropy: 0.9 },
        note: "여기까지가 셀 하나다. 커패시터 - 트랜지스터 - 플러그 - 비트라인이 한 줄로 이어진다",
      },
      { type: "strip" },
    ],
    [dt, wl, ct, bl],
  );
}

/**
 * ⑤ MOSFET 전류 — 같은 규칙으로 전류가 흐르는지 본다.
 *
 * NMOS 예제와 공정은 거의 같지만 둘이 다르다:
 *
 *  ① **p 바디를 실제로 주입한다.** NMOS 예제의 기판은 도핑이 0이라 접합이
 *     없다 — 자기정렬을 가르치는 데는 상관없지만 전류에는 치명적이다. 접합이
 *     없으면 공핍층이 없고, 공핍층이 없으면 소스와 드레인이 기판을 통해
 *     그냥 이어진다. 게이트가 열고 닫을 것이 남지 않는다.
 *  ② **전극 셋이 붙어 있다.** 실리사이드 위에 탐침을 내린다.
 *
 * 측정 탭에서 게이트를 0→3V로 훑으면 드레인 전류가 자릿수로 올라간다.
 */
function mosfetIV(): Project {
  const s = scaleOf({ nx: 192, ny: 64, nz: 88 });
  const gate = stripe("gate", "게이트", s.grid, 0.44, 0.56);
  const sd = twoWindows("sd", "콘택 창", s.grid, 0.075, 0.11);
  const srcPad = stripe("srcpad", "소스 탐침", s.grid, 0.13, 0.30);
  const drnPad = stripe("drnpad", "드레인 탐침", s.grid, 0.70, 0.87);
  return chain("MOSFET 전류 — 게이트가 채널을 연다", s.grid, [
    { type: "substrate", params: { material: "Si", thickness: s.L(0.36) } },
    {
      type: "implant",
      params: { species: "B", rp: s.L(0.12), drp: 8, dose: 0.3 },
      note:
        "p 바디. 이것이 이 레시피의 요점이다 — 도핑이 0인 기판에는 접합이 없고, " +
        "접합이 없으면 공핍층도 없다. 게이트가 열고 닫을 것이 남지 않는다",
    },
    {
      type: "anneal",
      params: { temperature: 1100, seconds: 5400 },
      note: "붕소를 깊고 고르게 편다. 바디는 **옅어야** 공핍층이 깊이 들어간다",
    },
    {
      type: "oxidize",
      params: { condition: "dry1000", seconds: s.ox("dry1000", s.L(0.037)) },
      note:
        "게이트 산화막. **얇을수록 문턱이 낮다** — 시간을 늘려 두껍게 만들면 " +
        "측정 탭에서 같은 전압으로는 채널이 안 열리는 것이 보인다",
    },
    { type: "deposit", params: { material: "polySi", thickness: s.L(0.11), method: "LPCVD", coverage: 1 } },
    { type: "prCoat", params: { thickness: s.L(0.097), planarization: 1 } },
    { type: "expose", mask: "gate" },
    { type: "develop", params: { tone: "negative" } },
    {
      type: "etch",
      params: { etchant: "RIE_poly", seconds: s.etch("RIE_poly", s.L(0.19)), anisotropy: 0.95 },
      note: "게이트 산화막에서 멈춘다",
    },
    { type: "strip" },
    {
      type: "implant",
      params: { species: "As", rp: s.L(0.05), drp: 1.6, dose: 3 },
      note:
        "마스크가 없다 — **게이트 자신이 마스크다.** 이온은 얇은 게이트 산화막을 " +
        "뚫고 소스·드레인에 박히고, 게이트 아래에는 못 간다. 덤으로 폴리 게이트가 " +
        "n+가 되어 전극을 붙일 수 있게 된다",
    },
    { type: "anneal", params: { temperature: 950, seconds: 900 }, note: "비소는 거의 안 퍼진다" },
    { type: "prCoat", params: { thickness: s.L(0.097), planarization: 1 } },
    { type: "expose", mask: "sd" },
    { type: "develop", params: { tone: "positive" } },
    {
      type: "etch",
      params: { etchant: "BOE", seconds: s.etch("BOE", s.L(0.055)) },
      note:
        "콘택 창만 연다. **전면을 벗기면 안 된다** — 실리사이드가 웨이퍼를 통째로 " +
        "덮어 소스와 드레인이 금속으로 단락된다. 소자가 아니라 저항 하나가 된다",
    },
    { type: "strip" },
    { type: "deposit", params: { material: "Ti", thickness: s.L(0.055), method: "sputter", coverage: -1 } },
    {
      type: "silicide",
      params: { recipe: "TiSi2", thickness: s.L(0.042) },
      note: "실리콘이 드러난 곳 — 콘택 창 둘과 폴리 게이트 위 — 에만 생긴다",
    },
    {
      type: "etch",
      params: { etchant: "metal_strip", seconds: s.etch("metal_strip", s.L(0.09)) },
      note: "미반응 티타늄을 벗긴다. 여기까지가 자기정렬 실리사이드 한 벌이다",
    },
    {
      type: "electrode",
      params: { name: "소스", volts: 0, reach: "metal" },
      mask: "srcpad",
      note: "탐침을 실리사이드에 내린다. 구조는 하나도 안 바뀐다 — 읽기만 한다",
    },
    { type: "electrode", params: { name: "드레인", volts: 1, reach: "metal" }, mask: "drnpad" },
    {
      type: "electrode",
      params: { name: "게이트", volts: 0, reach: "metal" },
      mask: "gate",
      note:
        "측정 탭에서 이 전극을 0 → 3V로 훑어 보세요. 드레인 전류가 자릿수로 " +
        "올라갑니다 — 코어에는 MOSFET이라는 말이 한 번도 안 나옵니다",
    },
  ], [gate, sd, srcPad, drnPad]);
}

/** ⑥ 표준 12연산 — 모든 노드를 한 번씩 지나는 회귀용 레시피. */
function allOps(): Project {
  const s = scaleOf({ nx: 176, ny: 80, nz: 80 });
  const m = stripe("win", "창", s.grid, 0.33, 0.63);
  return chain("전체 연산자 한 바퀴", s.grid, [
    { type: "substrate", params: { material: "Si", thickness: s.L(0.31) } },
    { type: "oxidize", params: { condition: "wet1000", seconds: s.ox("wet1000", s.L(0.09)) } },
    { type: "deposit", params: { material: "Si3N4", thickness: s.L(0.083), method: "ALD", coverage: 1 } },
    { type: "prCoat", params: { thickness: s.L(0.097), planarization: 1 } },
    { type: "expose", mask: "win" },
    { type: "develop", params: { tone: "positive" } },
    { type: "etch", params: { etchant: "RIE_nitride", seconds: s.etch("RIE_nitride", s.L(0.17)), anisotropy: 0.8 } },
    { type: "strip" },
    { type: "oxidize", params: { condition: "wet1100", seconds: s.ox("wet1100", s.L(0.22)) } },
    { type: "etch", params: { etchant: "hot_phosphoric", seconds: s.etch("hot_phosphoric", s.L(0.19)) } },
    { type: "etch", params: { etchant: "BOE", seconds: s.etch("BOE", s.L(0.14)) } },
    { type: "implant", params: { species: "B", rp: s.L(0.097), drp: 2.0, dose: 1 } },
    { type: "anneal", params: { temperature: 1000, seconds: 1800 } },
    { type: "deposit", params: { material: "Metal", thickness: s.L(0.055), method: "LPCVD", coverage: 1 } },
    { type: "silicide", params: { recipe: "generic", thickness: s.L(0.042) } },
    { type: "cmp", params: { amount: s.L(0.125), slurry: "slurry_tungsten" } },
  ], [m]);
}

export interface ExampleRecipe {
  id: string;
  title: string;
  summary: string;
  build: () => Project;
  /**
   * 한 벌 도는 데 1분 안팎, 메모리 수백 MB가 드는 예제인가.
   *
   * 화면은 이걸 보고 미리 알려 주고, 테스트는 이걸 보고 제 파일로 미룬다 —
   * 다른 검사에 끼워 넣으면 그 파일이 통째로 그만큼 길어진다.
   */
  heavy?: boolean;
}

/**
 * 파일로 실린 레시피.
 *
 * 들여온 JSON은 모듈 하나를 모두가 나눠 쓰므로 **그대로 내주면 안 된다** —
 * 학생이 노브 하나만 만져도 다음에 여는 사람의 예제가 이미 바뀌어 있다.
 * validateProject가 노드와 마스크는 새로 만들지만 간선까지는 아니라, 확실하게
 * 한 번 복사해서 넘긴다. 60KB 한 번 훑는 값이라 여는 순간에만 든다.
 */
const fromFile = (raw: unknown) => () => validateProject(JSON.parse(JSON.stringify(raw)));

export const EXAMPLES: ExampleRecipe[] = [
  {
    id: "trench",
    title: "트렌치 증착",
    summary: "스텝 커버리지를 낮추면 입구가 바닥보다 먼저 막혀 보이드가 갇힌다",
    build: trenchFill,
  },
  {
    id: "locos",
    title: "LOCOS",
    summary: "질화막이 산화를 막고, 가장자리로 기어든 산화가 bird's beak이 된다",
    build: locos,
  },
  {
    id: "sti",
    title: "STI",
    summary: "트렌치를 메우고 CMP로 평탄화 — 정지층이 있으면 그 위에서 멈춘다",
    build: sti,
  },
  {
    id: "nmos",
    title: "NMOS",
    summary: "게이트가 이온 주입 마스크가 되어 채널이 자동 정렬된다",
    build: nmos,
  },
  {
    id: "cmos",
    title: "CMOS 인버터",
    summary:
      "웰 둘·게이트·콘택·배선 2층까지 93단계 — 무겁습니다(끝까지 약 1분, 메모리 600MB)",
    build: fromFile(cmosJson),
    heavy: true,
  },
  {
    id: "dram",
    title: "DRAM 셀",
    summary: "커패시터를 땅속에 묻고, 트랜지스터를 세우고, 컨택트를 파서 배선까지 올린다",
    build: dramCell,
  },
  {
    id: "mosfet_iv",
    title: "MOSFET 전류",
    summary: "전극을 놓고 게이트를 훑으면 채널이 열린다 — 측정 탭에서 I–V를 본다",
    build: mosfetIV,
  },
  {
    id: "allops",
    title: "전체 연산자",
    summary: "공정 노드를 한 번씩 지나는 회귀용 시퀀스",
    build: allOps,
  },
];

export function exampleById(id: string): Project {
  const e = EXAMPLES.find((x) => x.id === id);
  if (!e) throw new Error(`모르는 예제: ${id}`);
  return e.build();
}
