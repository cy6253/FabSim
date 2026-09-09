/**
 * 갈래 비교가 정말 "UI만 붙이면 되는" 상태인가.
 *
 * 설계 기록(결정 ⑦)이 "실행 모델은 분기를 지원하되 보기는 한 갈래. 공통
 * 앞부분은 스냅샷을 공유하므로 추가 계산 비용이 거의 없다"고 적어 뒀다.
 * 코드를 읽어 보면 그럴듯한데, 재 본 적은 없다. 여기서 재 본다:
 *
 *  ① 갈라진 프로젝트를 실행기가 실제로 돌리는가
 *  ② 두 갈래가 정말 다른 답을 내는가 (안 그러면 비교할 것이 없다)
 *  ③ 두 번째 갈래가 **정말 싼가** — 공통 앞부분을 다시 안 도는가
 */
import { describe, it, expect } from "vitest";
import { Executor } from "../runner/executor";
import { newProject, validateProject } from "../project/serialize";
import { defaultParams } from "../project/nodes";
import { chainTo, indexGraph, leaves, roots } from "../project/graph";
import { hashBytes } from "../sequences/hash";
import { packMask, type GridSpec, type ParamValue, type Project, type RecipeNode } from "../project/types";

interface Step { type: string; params?: Record<string, ParamValue>; mask?: string }

/**
 * 앞부분을 공유하고 뒤에서 갈라지는 프로젝트.
 *
 * 공통 6단계를 지나 커버리지만 다른 증착 둘로 갈라진 뒤, 각자 3단계를 더 간다.
 * 트렌치 증착 실습에서 실제로 학생이 비교하고 싶어 하는 모양 그대로다.
 */
function forked(): { p: Project; common: number } {
  const g: GridSpec = { nx: 64, ny: 32, nz: 44 };
  const px = new Uint8Array(g.nx * g.ny);
  for (let y = 0; y < g.ny; y++)
    for (let x = Math.round(g.nx * 0.44); x < Math.round(g.nx * 0.56); x++) px[x + g.nx * y] = 1;

  const common: Step[] = [
    { type: "substrate", params: { material: "Si", thickness: 22 } },
    { type: "prCoat", params: { thickness: 6, planarization: 1 } },
    { type: "expose", mask: "win" },
    { type: "develop", params: { tone: "positive" } },
    { type: "etch", params: { etchant: "RIE_silicon", seconds: 16, anisotropy: 0.96 } },
    { type: "strip" },
  ];
  /** 갈라진 뒤 — 커버리지만 다르다. 이게 비교하고 싶은 그 노브다. */
  const tail = (cov: number): Step[] => [
    { type: "deposit", params: { material: "SiO2", thickness: 10, method: "sputter", coverage: cov } },
    { type: "deposit", params: { material: "Si3N4", thickness: 3, method: "ALD", coverage: 1 } },
    { type: "cmp", params: { amount: 5, slurry: "slurry_oxide" } },
  ];

  const p = newProject("갈래 시험", g);
  p.masks = [packMask("win", "창", g.nx, g.ny, px)];
  const nodes: RecipeNode[] = [];
  const add = (id: string, st: Step) => {
    nodes.push({ id, type: st.type, params: { ...defaultParams(st.type), ...(st.params ?? {}) } });
    if (st.mask) {
      nodes.push({ id: `${id}_mask`, type: "mask", params: { maskId: st.mask } });
      p.edges.push({ from: `${id}_mask`, to: id, port: "mask" });
    }
  };

  let prev: string | undefined;
  common.forEach((st, i) => {
    const id = `c${i}`;
    add(id, st);
    if (prev) p.edges.push({ from: prev, to: id, port: "state" });
    prev = id;
  });
  const fork = prev!;

  // 같은 자리에서 둘로 갈린다 — 한 노드가 자식 둘을 갖는다.
  for (const [tag, cov] of [["a", 0.3], ["b", 1.0]] as [string, number][]) {
    let last = fork;
    tail(cov).forEach((st, i) => {
      const id = `${tag}${i}`;
      add(id, st);
      p.edges.push({ from: last, to: id, port: "state" });
      last = id;
    });
  }
  p.nodes = nodes;
  return { p: validateProject(JSON.parse(JSON.stringify(p))), common: common.length };
}

describe("갈래", () => {
  it("실행기가 분기를 실제로 돌리는가", () => {
    const { p, common } = forked();
    const g = indexGraph(p);
    const lv = leaves(p, g);
    console.log(`뿌리 ${roots(p, g).length}개 · 잎 ${lv.length}개`);
    expect(roots(p, g).length).toBe(1); // 한 뿌리에서 갈라진 것이어야 한다
    for (const l of lv) {
      const chain = chainTo(p, l, g);
      console.log(`  잎 ${l}: ${chain.length}단계 (${chain.map((n) => n.id).join("→")})`);
    }

    const ex = new Executor(p);
    const prints: Record<string, string[]> = {};
    for (const l of lv) {
      const t0 = Date.now();
      const frames = ex.run(l);
      prints[l] = frames.map((f) => hashBytes(ex.materialOf(f)));
      console.log(`  ${l} 실행 ${Date.now() - t0}ms`);
    }

    expect(lv.length).toBe(2);
    const [A, B] = lv;
    const same = prints[A].map((h, i) => h === prints[B][i]);
    const firstDiff = same.indexOf(false);
    console.log(`공통 앞부분 ${common}단계 · 지문이 갈라지는 첫 자리 ${firstDiff}`);

    // 공통 앞부분은 글자 하나까지 같아야 한다 — 안 같으면 "나눠 쓴다"는 말이 거짓이다.
    expect(prints[A].slice(0, common)).toEqual(prints[B].slice(0, common));
    // 그리고 갈라진 뒤에는 정말 달라야 한다. 안 그러면 비교할 것이 없다.
    expect(firstDiff).toBe(common);
    expect(prints[A].at(-1)).not.toBe(prints[B].at(-1));
  }, 900000);

  it("두 번째 갈래가 정말 싼가 — 공통 앞부분을 다시 안 도는가", () => {
    const { p } = forked();
    const g = indexGraph(p);
    const [A, B] = leaves(p, g);

    // ① 새 실행기에서 A만 — 전부 새로 돈다
    const exA = new Executor(p);
    let t0 = Date.now();
    exA.run(A);
    const costA = Date.now() - t0;

    // ② 같은 실행기에서 이어서 B — 공통 앞부분이 캐시라면 뒤만 돌아야 한다
    t0 = Date.now();
    exA.run(B);
    const costBShared = Date.now() - t0;

    // ③ 새 실행기에서 B만 — 견줄 기준
    const exB = new Executor(p);
    t0 = Date.now();
    exB.run(B);
    const costBFresh = Date.now() - t0;

    console.log(`A 처음부터        ${costA}ms`);
    console.log(`B 이어서(캐시)     ${costBShared}ms`);
    console.log(`B 처음부터        ${costBFresh}ms`);
    console.log(`아낀 비율          ${(100 * (1 - costBShared / Math.max(1, costBFresh))).toFixed(0)}%`);

    /*
     * 시간으로 단언하면 느린 기계에서 헛되이 빨개진다. 그래서 느슨하게만
     * 잡는다 — 절반 밑이면 "공통 앞부분을 다시 안 돈다"는 주장이 성립한다.
     * 실측은 64% 절약이라 여유가 넉넉하다.
     */
    expect(costBShared).toBeLessThan(costBFresh * 0.5 + 50);
  }, 900000);
});
