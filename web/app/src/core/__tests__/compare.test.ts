/**
 * 노브 하나를 바꿔 돌려 보는 비교.
 *
 * 화면에서는 Worker가 하지만 하는 일 자체는 실행기 위에서 다 일어난다:
 * 노브만 바꾼 프로젝트로 `update` → 같은 잎을 `run` → 재질을 견줌 → **원래
 * 프로젝트로 되돌림**. 여기서 재는 것은 그 절차의 세 가지 성질이다.
 *
 *  ① 정말 달라지는가 — 안 달라지면 비교라는 기능 자체가 거짓말이다
 *  ② 영향 없는 노브에서는 0이 나오는가 — "0칸 다름"이 뜻을 가지려면
 *  ③ **되돌리기가 확실한가** — 이게 제일 중요하다. 비교를 끈 뒤에도 바뀐
 *    노브가 남아 있으면 이후 모든 계산이 조용히 틀린다. 사용자는 껐다고
 *    생각하는데 화면은 다른 레시피를 그리고 있는 상태다.
 */
import { describe, it, expect } from "vitest";
import { Executor } from "../runner/executor";
import { newProject, validateProject } from "../project/serialize";
import { defaultParams } from "../project/nodes";
import { defaultLeaf } from "../project/graph";
import { diffMask } from "../education/measure";
import { hashBytes } from "../sequences/hash";
import { packMask, type GridSpec, type ParamValue, type Project } from "../project/types";

/** 트렌치를 파고 덮는다 — 커버리지가 보이드를 만드는 그 예제의 축소판. */
function trench(): Project {
  const g: GridSpec = { nx: 56, ny: 24, nz: 40 };
  const px = new Uint8Array(g.nx * g.ny);
  for (let y = 0; y < g.ny; y++)
    for (let x = Math.round(g.nx * 0.45); x < Math.round(g.nx * 0.55); x++) px[x + g.nx * y] = 1;

  const steps: { type: string; params?: Record<string, ParamValue>; mask?: string }[] = [
    { type: "substrate", params: { material: "Si", thickness: 20 } },
    { type: "prCoat", params: { thickness: 5, planarization: 1 } },
    { type: "expose", mask: "win" },
    { type: "develop", params: { tone: "positive" } },
    { type: "etch", params: { etchant: "RIE_silicon", seconds: 15, anisotropy: 0.96 } },
    { type: "strip" },
    // 비교하고 싶은 그 단계 — 커버리지 −1은 "방식이 정한 값"이라는 뜻이다.
    { type: "deposit", params: { material: "SiO2", thickness: 9, method: "sputter", coverage: -1 } },
  ];
  const p = newProject("비교 시험", g);
  p.masks = [packMask("win", "창", g.nx, g.ny, px)];
  let prev: string | undefined;
  steps.forEach((st, i) => {
    const id = `n${i + 1}`;
    p.nodes.push({ id, type: st.type, params: { ...defaultParams(st.type), ...(st.params ?? {}) } });
    if (prev) p.edges.push({ from: prev, to: id, port: "state" });
    prev = id;
    if (st.mask) {
      p.nodes.push({ id: `${id}_mask`, type: "mask", params: { maskId: st.mask } });
      p.edges.push({ from: `${id}_mask`, to: id, port: "mask" });
    }
  });
  return validateProject(JSON.parse(JSON.stringify(p)));
}

/** Worker가 하는 그대로 — 바꿔 돌리고, 견주고, 되돌린다. */
function compare(ex: Executor, p: Project, leaf: string, upTo: number,
                 nodeId: string, key: string, value: ParamValue) {
  const mine = ex.materialOf(ex.run(leaf, { upTo })[upTo]);
  const variant: Project = {
    ...p,
    nodes: p.nodes.map((n) => (n.id === nodeId ? { ...n, params: { ...n.params, [key]: value } } : n)),
  };
  try {
    ex.update(variant);
    const other = ex.materialOf(ex.run(leaf, { upTo })[upTo]);
    const diff = diffMask(other, mine);
    let changed = 0;
    for (let i = 0; i < diff.length; i++) if (diff[i]) changed++;
    return changed;
  } finally {
    ex.update(p);
    ex.run(leaf, { upTo });
  }
}

describe("비교", () => {
  it("노브를 바꾸면 달라지고, 안 바꾸면 그대로다", () => {
    const p = trench();
    const leaf = defaultLeaf(p)!;
    const ex = new Executor(p);
    const upTo = ex.run(leaf).length - 1;
    const dep = p.nodes.find((n) => n.type === "deposit")!.id;

    // 커버리지를 1로 올리면 보이드가 메워진다 — 반드시 달라져야 한다.
    expect(compare(ex, p, leaf, upTo, dep, "coverage", 1)).toBeGreaterThan(0);

    // 같은 값으로 "바꾸면" 아무것도 안 달라져야 한다. 0이 못 나오면
    // "0칸 다름"이라는 표시가 아무 뜻도 못 갖는다.
    const was = p.nodes.find((n) => n.id === dep)!.params.coverage;
    expect(compare(ex, p, leaf, upTo, dep, "coverage", was)).toBe(0);
  }, 900000);

  it("영향이 미치기 전 단계에서는 0칸이다", () => {
    /*
     * 증착 노브를 바꾸고 식각 단계를 보고 있으면 차이가 없어야 한다.
     * 여기서 0이 아니면 캐시가 단계를 섞고 있다는 뜻이다.
     */
    const p = trench();
    const leaf = defaultLeaf(p)!;
    const ex = new Executor(p);
    const dep = p.nodes.find((n) => n.type === "deposit")!.id;
    const etchStep = 4; // strip 앞의 식각
    expect(compare(ex, p, leaf, etchStep, dep, "coverage", 1)).toBe(0);
  }, 900000);

  it("비교한 뒤 원래 답으로 돌아온다 — 이게 어긋나면 조용히 틀린다", () => {
    const p = trench();
    const leaf = defaultLeaf(p)!;
    const prints = (ex: Executor) => ex.run(leaf).map((f) => hashBytes(ex.materialOf(f)));

    const want = prints(new Executor(p));
    const ex = new Executor(p);
    const upTo = want.length - 1;
    const dep = p.nodes.find((n) => n.type === "deposit")!.id;

    // 여러 번, 여러 노브로 비교해도 남는 것이 없어야 한다.
    compare(ex, p, leaf, upTo, dep, "coverage", 1);
    compare(ex, p, leaf, upTo, dep, "thickness", 3);
    compare(ex, p, leaf, upTo, dep, "material", "Si3N4");
    expect(prints(ex)).toEqual(want);
  }, 900000);
});
