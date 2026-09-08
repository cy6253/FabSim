/**
 * 같은 레시피는 몇 번을 돌려도, 어떤 길로 돌려도 같은 답이어야 한다.
 *
 * 설계가 처음부터 요구한 것인데(fabsim3d-architecture: 난수 없음, 광선 방향
 * 고정, 버전 기록) 정작 확인하는 검사가 없었다. 위험한 자리가 셋이다:
 *
 *  ① **지연 평가.** 화면은 보고 있는 단계까지만 계산한다. 3단계를 보다가
 *     20단계로 뛰면 앞의 것은 캐시에서 나오고 뒤만 새로 돈다. 그 답이 처음부터
 *     끝까지 한 번에 돌린 것과 같아야 한다.
 *  ② **재개 지점.** φ는 단계마다 4N 바이트라 몇 개만 원본으로 들고 나머지는
 *     버린다. 어느 지점에서 재개했느냐에 따라 답이 달라지면 안 된다 — 그런데
 *     φ는 재질에서 되살릴 수 없다(봉인이 있는 균일 증착 뒤의 φ는 부호거리장이
 *     아니다). 이 셋 중 제일 미덥지 못한 자리다.
 *  ③ **파일 왕복.** 교사가 배포한 파일을 학생이 여는 것이 기본 흐름이다.
 *     저장했다 연 것이 원본과 다른 결과를 내면 그 흐름이 무너진다.
 */
import { describe, it, expect } from "vitest";
import { Executor } from "../runner/executor";
import { exampleById } from "../project/examples";
import { newProject, parseProject, serializeProject } from "../project/serialize";
import { defaultParams } from "../project/nodes";
import { defaultLeaf } from "../project/graph";
import { hashBytes } from "../sequences/hash";
import { packMask, type GridSpec, type ParamValue, type Project, type RecipeNode } from "../project/types";

/** 단계마다 재질 지문. 결과가 같다는 말은 이 배열이 같다는 뜻이다. */
function fingerprints(ex: Executor, leaf: string, upTo?: number): string[] {
  const frames = ex.run(leaf, upTo === undefined ? {} : { upTo });
  return frames.map((f) => hashBytes(ex.materialOf(f)));
}

/** 도핑까지 본다 — 재질만 같고 농도가 다르면 그것도 어긋난 것이다. */
function dopingPrints(ex: Executor, leaf: string): string[] {
  return ex.run(leaf).map((f) => {
    const buf = new Uint8Array(f.conc.length * 8);
    const view = new DataView(buf.buffer);
    // 필드 전체를 해시하면 느리다. 합·제곱합이면 어긋남을 잡기에 충분하다.
    f.conc.forEach((c, k) => {
      let sum = 0, sq = 0;
      for (let i = 0; i < c.length; i++) { sum += c[i]; sq += c[i] * c[i]; }
      view.setFloat32(k * 8, sum);
      view.setFloat32(k * 8 + 4, sq);
    });
    return hashBytes(buf);
  });
}

/**
 * 작게 만든 레시피 하나.
 *
 * 결정성은 격자 크기가 아니라 **기계장치**(캐시·재개 지점·직렬화)의 성질이다.
 * 예제로 돌리면 셋에 165초가 드는데 같은 길을 밟는 데 그만큼 쓸 이유가 없다.
 *
 * 대신 재개가 **제일 위태로운 조건**을 일부러 넣는다: 커버리지를 낮춘 증착으로
 * 보이드를 봉인시킨다. 봉인이 있는 뒤의 φ는 부호거리장이 아니라서 재질에서
 * 되살릴 수 없다 — 재개 지점이 답을 흔든다면 여기서 흔들린다.
 */
function compact(): Project {
  /*
   * 트렌치는 폭 6이다. 깊이만으로는 안 되고 위에 쌓인 산화막·질화막까지
   * 벽으로 서야 입구가 닫힌다 — 실측으로 여기서 512칸이 갇힌다.
   */
  const g: GridSpec = { nx: 64, ny: 32, nz: 48 };
  const px = new Uint8Array(g.nx * g.ny);
  for (let y = 0; y < g.ny; y++)
    for (let x = Math.round(g.nx * 0.45); x < Math.round(g.nx * 0.55); x++) px[x + g.nx * y] = 1;
  const steps: { type: string; params?: Record<string, ParamValue>; mask?: string }[] = [
    { type: "substrate", params: { material: "Si", thickness: 24 } },
    { type: "oxidize", params: { condition: "dry1000", seconds: 500 } },
    { type: "deposit", params: { material: "Si3N4", thickness: 3, method: "LPCVD", coverage: 1 } },
    { type: "prCoat", params: { thickness: 5, planarization: 1 } },
    { type: "expose", mask: "win" },
    { type: "develop", params: { tone: "positive" } },
    // 실리콘을 파려면 질화막·산화막을 먼저 뚫어야 한다. 처음에는 이 둘을 빼고
    // RIE_silicon만 넣었는데 선택비가 0.05·0.02라 거의 못 지나갔고, 그래서
    // 트렌치가 안 파여 보이드도 안 생겼다 — 아래 단언이 그걸 잡아냈다.
    { type: "etch", params: { etchant: "RIE_nitride", seconds: 6, anisotropy: 0.9 } },
    { type: "etch", params: { etchant: "RIE_oxide", seconds: 5, anisotropy: 0.95 } },
    { type: "etch", params: { etchant: "RIE_silicon", seconds: 16, anisotropy: 0.95 } },
    { type: "strip" },
    // 여기서 보이드가 갇힌다 — 재개가 위태로워지는 지점
    { type: "deposit", params: { material: "SiO2", thickness: 9, method: "sputter", coverage: -1 } },
    { type: "deposit", params: { material: "SiO2", thickness: 3, method: "ALD", coverage: 1 } },
    { type: "cmp", params: { amount: 6, slurry: "slurry_oxide" } },
    { type: "implant", params: { species: "B", rp: 4, drp: 2, dose: 2 } },
    { type: "anneal", params: { temperature: 1000, seconds: 900 } },
    { type: "etch", params: { etchant: "BOE", seconds: 4, anisotropy: 0 } },
  ];
  const p = newProject("결정성 점검", g);
  p.masks = [packMask("win", "창", g.nx, g.ny, px)];
  const nodes: RecipeNode[] = [];
  let prev: string | undefined;
  steps.forEach((st, i) => {
    const id = `n${i + 1}`;
    nodes.push({ id, type: st.type, params: { ...defaultParams(st.type), ...(st.params ?? {}) } });
    if (prev) p.edges.push({ from: prev, to: id, port: "state" });
    prev = id;
    if (st.mask) {
      nodes.push({ id: `${id}_mask`, type: "mask", params: { maskId: st.mask } });
      p.edges.push({ from: `${id}_mask`, to: id, port: "mask" });
    }
  });
  p.nodes = nodes;
  return p;
}

/** 작은 것 하나 + 진짜 예제 하나. 예제는 실제 레시피 모양을 대표한다. */
const CASES: [string, () => Project][] = [
  ["작은 레시피 (보이드 포함)", compact],
  ["트렌치 예제", () => exampleById("trench")],
];

describe("결정성", () => {
  it("작은 레시피가 정말 보이드를 가둔다 — 어려운 경우가 사라지지 않게", () => {
    /*
     * 아래 검사들이 "제일 위태로운 조건"을 밟는다고 주장하는데, 그 조건은
     * **봉인된 보이드가 실제로 생겼을 때**만 성립한다. 커버리지 기본값이나
     * 트렌치 모양을 나중에 손보다가 보이드가 안 생기게 되면, 검사는 계속
     * 통과하면서 정작 어려운 길은 안 밟는다. 그게 제일 나쁜 종류의 초록불이다.
     */
    const p = compact();
    const ex = new Executor(p);
    const frames = ex.run(defaultLeaf(p)!);
    const sealed = frames.map((f) => f.voidCount);
    expect(Math.max(...sealed)).toBeGreaterThan(0);
  }, 900000);

  it("같은 프로젝트를 두 번 돌리면 단계마다 같다", () => {
    for (const [, make] of CASES) {
      const p = make();
      const leaf = defaultLeaf(p)!;
      const a = fingerprints(new Executor(p), leaf);
      const b = fingerprints(new Executor(p), leaf);
      expect(a.length).toBeGreaterThan(3);
      expect(b).toEqual(a);
      // 도핑도 같아야 한다
      expect(dopingPrints(new Executor(p), leaf)).toEqual(dopingPrints(new Executor(p), leaf));
    }
  }, 900000);

  it("앞뒤로 스크럽해도 답이 안 바뀐다 — 재개 지점이 결과를 흔들지 않는다", () => {
    /*
     * 여기가 제일 미덥지 못한 자리다. φ는 재질에서 되살릴 수 없으므로, 재개
     * 지점을 어디로 잡느냐가 답을 바꿀 수 있다. 화면에서 단계를 앞뒤로 옮기는
     * 것은 사용자가 늘 하는 일이라, 그때마다 답이 달라지면 조용한 오답이다.
     */
    for (const [, make] of CASES) {
      const p = make();
      const leaf = defaultLeaf(p)!;
      const want = fingerprints(new Executor(p), leaf);
      const n = want.length;

      // 한 실행기에서 이리저리 뛰어다닌 뒤 끝까지 — 처음 것과 같아야 한다.
      const ex = new Executor(p);
      for (const k of [n - 1, 1, Math.floor(n / 2), 0, n - 2, 3, n - 1])
        ex.run(leaf, { upTo: Math.max(0, Math.min(n - 1, k)) });
      expect(fingerprints(ex, leaf)).toEqual(want);

      // φ 사본 예산을 1로 조여 재개 지점이 계속 버려지게 만든다.
      const tight = new Executor(p, { maxCacheBytes: 1 });
      for (const k of [n - 1, 2, n - 1, 0, n - 1]) tight.run(leaf, { upTo: Math.min(n - 1, k) });
      expect(fingerprints(tight, leaf)).toEqual(want);
    }
  }, 900000);

  it("한 단계씩 올라가도, 한 번에 끝까지 가도 같다", () => {
    for (const [, make] of CASES) {
      const p = make();
      const leaf = defaultLeaf(p)!;
      const want = fingerprints(new Executor(p), leaf);

      const ex = new Executor(p);
      for (let k = 0; k < want.length; k++) {
        const got = fingerprints(ex, leaf, k);
        // 여기까지의 지문이 최종 실행의 앞부분과 같아야 한다.
        expect(got).toEqual(want.slice(0, k + 1));
      }
    }
  }, 900000);

  it("저장했다 열어도 같다", () => {
    for (const [, make] of CASES) {
      const p = make();
      const leaf = defaultLeaf(p)!;
      const want = fingerprints(new Executor(p), leaf);

      const round: Project = parseProject(serializeProject(p));
      const leaf2 = defaultLeaf(round)!;
      expect(fingerprints(new Executor(round), leaf2)).toEqual(want);

      // 두 번 왕복해도 파일 자체가 안 자라거나 줄지 않아야 한다.
      expect(serializeProject(parseProject(serializeProject(round)))).toBe(serializeProject(round));
    }
  }, 900000);
});
