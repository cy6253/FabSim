/**
 * 측정 — 레시피가 놓은 전극에서 실제로 전류가 나오는가.
 *
 * `current.test.ts`는 손으로 세운 구조에서 솔버의 **규칙**을 본다. 여기서는
 * 그 앞이 전부 붙어 있는지를 본다: 공정 열여덟 단계를 돌려 나온 구조에 전극
 * 노드가 탐침을 내리고, 실행기가 그것을 모아 스윕을 돌린다. 사이 어느 하나가
 * 어긋나도 — 마스크가 안 펴지거나, 실리사이드가 금속으로 안 세어지거나,
 * 전극이 순서를 안 지키거나 — 여기서 걸린다.
 */
import { describe, it, expect } from "vitest";
import { Executor } from "../runner/executor";
import { exampleById } from "../project/examples";
import { chainTo, defaultLeaf, indexGraph } from "../project/graph";
import { NODE_SPEC_BY_TYPE } from "../project/nodes";
import { analyze } from "../education/diagnostics";

/**
 * 예제 하나를 끝까지 돌리고 마지막 단계에서 측정한다.
 *
 * **한 번만 돌린다.** MOSFET 예제는 21단계 1.08M 격자라 한 벌에 30초인데,
 * 검사 다섯이 저마다 처음부터 돌려서 이 파일 혼자 196초를 썼다 — 그게 곧
 * 전체 검사의 벽시계 시간이었다(파일은 병렬로 도니 제일 느린 파일이 곧 전체다).
 *
 * 나눠 써도 되는 이유는 아래 검사들이 구조를 **안 바꾸기** 때문이다. 측정은
 * 읽기만 하고, 전극을 떼어 보는 검사는 프로젝트를 따로 만들어 제 실행기를 쓴다.
 * 구조를 바꾸는 검사를 여기에 더한다면 그건 제 실행기를 가져가야 한다.
 */
const opened = new Map<string, ReturnType<typeof runExample>>();

function runExample(id: string) {
  const p = exampleById(id);
  const ex = new Executor(p);
  const leaf = defaultLeaf(p)!;
  const frames = ex.run(leaf);
  return { p, ex, leaf, upTo: frames.length - 1 };
}

function openExample(id: string) {
  let hit = opened.get(id);
  if (!hit) {
    hit = runExample(id);
    opened.set(id, hit);
  }
  return hit;
}

describe("측정 — 레시피에서 전극까지", () => {
  it("MOSFET 예제: 게이트를 훑으면 드레인 전류가 자릿수로 올라간다", () => {
    const { ex, leaf, upTo } = openExample("mosfet_iv");

    const r = ex.measure({
      leaf, upTo,
      sweepId: undefined,
      points: 1,
    });
    // 전극 셋이 다 닿아야 한다. 하나라도 0칸이면 마스크나 실리사이드가 어긋난 것이다.
    expect(r.electrodes.map((e) => e.name)).toEqual(["소스", "드레인", "게이트"]);
    for (const e of r.electrodes) expect(e.cells.length).toBeGreaterThan(0);

    const gateId = r.electrodes.find((e) => e.name === "게이트")!.nodeId;
    const drainId = r.electrodes.find((e) => e.name === "드레인")!.nodeId;

    const sweep = ex.measure({ leaf, upTo, sweepId: gateId, from: 0, to: 3, points: 5 });
    const id = sweep.points.map((q) => Math.abs(q.currents[drainId]));

    // 켜지는 방향이 맞아야 한다 — 게이트를 올리면 전류가 는다.
    expect(id[id.length - 1]).toBeGreaterThan(id[0]);
    // 그리고 자릿수로 이겨야 한다. 값 자체는 정성적 근사라 의미가 없고, 비만 본다.
    expect(id[id.length - 1] / Math.max(id[0], 1e-30)).toBeGreaterThan(20);

    // 키르히호프 검산 — 전극에서 나가는 전류의 합은 0에 가까워야 한다.
    const last = sweep.points[sweep.points.length - 1];
    const sum = Object.values(last.currents).reduce((a, b) => a + b, 0);
    const biggest = Math.max(...Object.values(last.currents).map(Math.abs));
    expect(Math.abs(sum)).toBeLessThan(biggest * 0.05);
  }, 240000);

  it("전극이 하나뿐이면 왜 안 되는지 말해 준다", () => {
    const { p, leaf } = openExample("mosfet_iv");
    // 마지막 전극 둘을 떼어 하나만 남긴다.
    const ids = p.nodes.filter((n) => n.type === "electrode").map((n) => n.id);
    const drop = new Set(ids.slice(1));
    const cut = {
      ...p,
      nodes: p.nodes.filter((n) => !drop.has(n.id)),
      edges: p.edges.filter((e) => !drop.has(e.from) && !drop.has(e.to)),
    };
    const ex = new Executor(cut);
    const leaf2 = defaultLeaf(cut) ?? leaf;
    const upTo = ex.run(leaf2).length - 1;
    expect(() => ex.measure({ leaf: leaf2, upTo })).toThrow(/전극이 1개/);
  }, 240000);

  it("전극이 가짜 진단을 만들지 않는다", () => {
    /*
     * 전극은 구조를 안 바꾸는 것이 **정상**이다. 그런데 진단에는 "아무 것도
     * 바꾸지 않았습니다" 규칙이 있어서, 그걸 모르면 전극마다 경고가 하나씩
     * 붙는다. 실제로 MOSFET 예제에서 경고 4건 중 3건이 그 가짜였고, 진짜
     * 하나(스텝 커버리지)가 그 속에 묻혔다.
     */
    const { p, ex, leaf } = openExample("mosfet_iv");
    const frames = ex.run(leaf);
    const chain = chainTo(p, leaf, indexGraph(p)).filter(
      (n) => !NODE_SPEC_BY_TYPE[n.type]?.asset,
    );
    const diags = analyze(frames, chain, ex.library);

    const electrodeSteps = new Set(
      chain.map((n, i) => (n.type === "electrode" ? i : -1)).filter((i) => i >= 0),
    );
    expect(electrodeSteps.size).toBe(3);
    const noop = diags.filter((d) => d.kind === "no-op");
    expect(noop.map((d) => d.step).filter((s) => electrodeSteps.has(s))).toEqual([]);
  }, 240000);

  it("단계마다 어디를 겨누는지 돌려준다", () => {
    /*
     * 결과가 보이는 단계는 변경분 토글이 이미 말해 준다. 그걸로 안 되는 것이
     * 둘이라 이 기능이 있다 — 마스크(디자이너를 열어야 보이고 3D와 안 이어진다)와
     * 전극(구조를 하나도 안 바꿔서 변경분에 아무것도 안 뜬다).
     *
     * 마스크가 없는 단계에서는 **null이어야 한다.** maskFor는 연결이 없으면
     * 전면 개방을 돌려주는데, 그걸 그대로 그리면 웨이퍼 전체가 칠해져 아무
     * 뜻이 없는 표시가 된다.
     */
    const { p, ex, leaf } = openExample("mosfet_iv");
    const frames = ex.run(leaf);
    const chain = chainTo(p, leaf, indexGraph(p)).filter(
      (n) => !NODE_SPEC_BY_TYPE[n.type]?.asset,
    );

    const kindOf = (i: number) => {
      const fp = ex.footprintAt(leaf, i, ex.materialOf(frames[i]));
      return fp?.kind ?? null;
    };
    const idx = (type: string) => chain.findIndex((n) => n.type === type);

    // 전극 → 실제로 잡은 칸
    const el = chain.findIndex((n) => n.type === "electrode");
    expect(kindOf(el)).toBe("cells");
    const cells = ex.footprintAt(leaf, el, ex.materialOf(frames[el]))!.cells!;
    expect(cells.reduce((a, b) => a + b, 0)).toBeGreaterThan(0);

    // 노광 → 마스크가 덮는 컬럼
    expect(kindOf(idx("expose"))).toBe("mask");

    // 마스크가 없는 단계 → 아무것도 안 준다
    expect(kindOf(idx("anneal"))).toBeNull();
    expect(kindOf(idx("substrate"))).toBeNull();
  }, 240000);

  it("전극 노드는 구조를 바꾸지 않는다", () => {
    const { ex, leaf } = openExample("mosfet_iv");
    const frames = ex.run(leaf);
    const els = frames.filter((f) => f.label.startsWith("전극"));
    expect(els.length).toBe(3);
    // 더한 것도 없앤 것도 바꾼 것도 없어야 한다.
    for (const f of els) {
      expect(f.changed.added).toBe(0);
      expect(f.changed.removed).toBe(0);
      expect(f.changed.mutated).toBe(0);
    }
  }, 240000);
});
