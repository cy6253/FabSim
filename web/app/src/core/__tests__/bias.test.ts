/**
 * 측정 조건 — 전압판과 열린 단자.
 *
 * 두 가지를 잰다. **전압판**은 레시피를 안 고치고 그 자리에서 전극 전압을
 * 바꾸는 것이고, **열린 단자**는 전압을 아예 안 걸고 전위를 재기만 하는 것이다.
 * 뒤엣것이 있어야 "그래서 출력이 몇 볼트가 되나"를 물을 수 있다 — 전압원으로
 * 물리면 답을 미리 정해 놓고 재는 꼴이다.
 *
 * 여기서는 **답을 미리 아는 구조**로 잰다. 균일한 막대의 한가운데는 정확히
 * 양 끝의 절반이다. 소자로 재면 모델이 맞는지 측정 장치가 맞는지 구별이 안 된다.
 */
import { describe, it, expect } from "vitest";
import { createSim, at, type Sim } from "../grid";
import { solveCurrent, terminalCurrent, DEFAULT_KNOBS, type Electrode } from "../ops/current";
import { Executor } from "../runner/executor";
import { newProject, validateProject } from "../project/serialize";
import { defaultParams } from "../project/nodes";
import { defaultLeaf } from "../project/graph";
import { packMask, type GridSpec, type ParamValue, type Project } from "../project/types";

const MAT = (s: Sim, id: string) => s.lib.mat.index[id];

function bar() {
  // 실리콘 막대 하나. 가운데 위에 금속 패드를 얹어 전위를 잰다.
  const s = createSim(41, 5, 8);
  const mat = new Uint8Array(s.N);
  const conc = Array.from({ length: s.lib.sp.count }, () => new Float32Array(s.N));
  let don = 0;
  for (let k = 0; k < s.lib.sp.count; k++) if (s.lib.sp.isDonor[k]) { don = k; break; }
  for (let z = 0; z < 4; z++)
    for (let y = 0; y < 5; y++)
      for (let x = 0; x < 41; x++) { const i = at(s, x, y, z); mat[i] = MAT(s, "Si"); conc[don][i] = 1; }
  const cells = (x0: number, x1: number, z0: number, z1: number) => {
    const out: number[] = [];
    for (let z = z0; z < z1; z++) for (let y = 0; y < 5; y++) for (let x = x0; x < x1; x++) out.push(at(s, x, y, z));
    return Int32Array.from(out);
  };
  // 가운데 패드 — 막대 위에 얹어 붙인다.
  for (let y = 0; y < 5; y++) for (let x = 19; x < 22; x++) mat[at(s, x, y, 4)] = MAT(s, "Metal");
  return {
    s, mat, conc,
    left: cells(0, 1, 0, 4),
    right: cells(40, 41, 0, 4),
    mid: cells(19, 22, 4, 5),
  };
}

const solve = (b: ReturnType<typeof bar>, els: Electrode[], floating?: Int32Array[]) =>
  solveCurrent(b.s, b.mat, b.conc, els, DEFAULT_KNOBS, {
    iters: 20, sweeps: 400, ...(floating ? { floating } : {}),
  });

describe("전압판과 열린 단자", () => {
  it("균일한 막대의 한가운데는 양 끝의 절반이다", () => {
    const b = bar();
    for (const [lo, hi] of [[0, 1], [0, 2], [-1, 1]] as [number, number][]) {
      const r = solve(b, [{ cells: b.left, volts: lo }, { cells: b.right, volts: hi }], [b.mid]);
      const v = r.V[b.mid[0]];
      console.log(`양 끝 ${lo}V/${hi}V → 가운데 ${v.toFixed(3)}V (기대 ${((lo + hi) / 2).toFixed(3)})`);
      expect(v).toBeCloseTo((lo + hi) / 2, 2);
    }
  });

  it("열어 둔 덩어리는 통째로 한 전위다", () => {
    const b = bar();
    const r = solve(b, [{ cells: b.left, volts: 0 }, { cells: b.right, volts: 1 }], [b.mid]);
    let lo = Infinity, hi = -Infinity;
    for (let t = 0; t < b.mid.length; t++) { const v = r.V[b.mid[t]]; lo = Math.min(lo, v); hi = Math.max(hi, v); }
    expect(hi - lo, "덩어리 안에서 전위 차이").toBeLessThan(1e-6);
  });

  it("열어 둔 단자에는 전류가 안 흐른다 — 붙은 전원이 없다", () => {
    const b = bar();
    const r = solve(b, [{ cells: b.left, volts: 0 }, { cells: b.right, volts: 1 }], [b.mid]);
    // 막대에는 흐른다.
    const bar1 = Math.abs(terminalCurrent(b.s, r, b.left));
    expect(bar1).toBeGreaterThan(0);
    /*
     * 패드로 드나드는 것의 **합**이 0이어야 한다. 한쪽 면으로 들어온 만큼
     * 다른 면으로 나가므로 개별 면은 0이 아니다 — 합이 0인 것이 요점이다.
     */
    const net = terminalCurrent(b.s, r, b.mid);
    expect(Math.abs(net) / bar1, "패드 순전류 / 막대 전류").toBeLessThan(0.02);
  });

  it("열어 두지 않으면 그 값으로 붙들린다 — 견줄 기준", () => {
    const b = bar();
    const r = solve(b, [
      { cells: b.left, volts: 0 },
      { cells: b.right, volts: 1 },
      { cells: b.mid, volts: 0.9 },
    ]);
    expect(r.V[b.mid[0]]).toBeCloseTo(0.9, 3);
  });
});

/** 막대 하나에 탐침 셋 — 왼쪽·오른쪽·가운데. 측정 요청 층을 재는 데 쓴다. */
function probeProject(): Project {
  const g: GridSpec = { nx: 41, ny: 8, nz: 8 };
  const stripe = (id: string, name: string, x0: number, x1: number) => {
    const px = new Uint8Array(g.nx * g.ny);
    for (let y = 0; y < g.ny; y++) for (let x = x0; x < x1; x++) px[x + g.nx * y] = 1;
    return packMask(id, name, g.nx, g.ny, px);
  };
  const p = newProject("탐침 셋", g);
  p.masks = [stripe("l", "왼", 0, 2), stripe("r", "오", 39, 41), stripe("m", "가운데", 19, 22)];
  const add = (id: string, type: string, params: Record<string, ParamValue>, mask?: string, prev?: string) => {
    p.nodes.push({ id, type, params: { ...defaultParams(type), ...params } });
    if (prev) p.edges.push({ from: prev, to: id, port: "state" });
    if (mask) {
      p.nodes.push({ id: `${id}m`, type: "mask", params: { maskId: mask } });
      p.edges.push({ from: `${id}m`, to: id, port: "mask" });
    }
  };
  add("n1", "substrate", { material: "Si", thickness: 4 });
  add("n2", "implant", { species: "P", rp: 1, drp: 1, dose: 1 }, undefined, "n1");
  add("n3", "electrode", { name: "왼", volts: 0, reach: "surface" }, "l", "n2");
  add("n4", "electrode", { name: "오", volts: 1, reach: "surface" }, "r", "n3");
  add("n5", "electrode", { name: "가운데", volts: 0.5, reach: "surface" }, "m", "n4");
  return validateProject(JSON.parse(JSON.stringify(p)));
}

describe("측정 요청 — 전압판과 열림", () => {
  const p = probeProject();
  const ex = new Executor(p);
  const leaf = defaultLeaf(p)!;
  const upTo = ex.run(leaf).length - 1;
  const id = (n: string) => p.nodes.find((q) => q.type === "electrode" && q.params.name === n)!.id;

  it("전압판이 레시피 값을 덮어쓴다", () => {
    // 레시피는 오른쪽이 1V다. 판에서 2V로 올리면 전류도 그만큼 는다.
    const a = ex.measure({ leaf, upTo, open: [id("가운데")] });
    const b = ex.measure({ leaf, upTo, open: [id("가운데")], bias: { [id("오")]: 2 } });
    const ia = Math.abs(a.points[0].currents[id("왼")]);
    const ib = Math.abs(b.points[0].currents[id("왼")]);
    console.log(`오른쪽 1V → ${ia.toExponential(2)} · 2V → ${ib.toExponential(2)} (비 ${(ib / ia).toFixed(2)})`);
    expect(ib / ia).toBeGreaterThan(1.8);
    // 그리고 열어 둔 가운데는 그 절반을 따라간다.
    expect(a.points[0].potentials[id("가운데")]).toBeCloseTo(0.5, 2);
    expect(b.points[0].potentials[id("가운데")]).toBeCloseTo(1.0, 2);
  });

  it("열어 둔 단자는 전류가 0이고, 안 열면 레시피 값에 붙들린다", () => {
    const open = ex.measure({ leaf, upTo, open: [id("가운데")] });
    expect(open.points[0].currents[id("가운데")]).toBe(0);
    const held = ex.measure({ leaf, upTo });
    expect(held.points[0].potentials[id("가운데")]).toBeCloseTo(0.5, 2);
    // 붙들면 전류가 흐른다 — 거기 전원이 물려 있으니까.
    expect(Math.abs(held.points[0].currents[id("가운데")])).toBeGreaterThan(0);
  });

  it("훑을 전극은 열 수 없고, 전압 건 전극이 둘은 남아야 한다", () => {
    expect(() =>
      ex.measure({ leaf, upTo, sweepId: id("오"), from: 0, to: 1, points: 2, open: [id("오")] }),
    ).toThrow(/훑을 전극은 열어 둘 수 없습니다/);
    expect(() =>
      ex.measure({ leaf, upTo, open: [id("가운데"), id("오")] }),
    ).toThrow(/최소 둘에 전압을 걸어야/);
  });
});
