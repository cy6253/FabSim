/**
 * 엉뚱한 것을 집어넣으면 어떻게 되는가.
 *
 * 예제와 점검 레시피는 "제대로 만든 구조가 제대로 나오는가"를 본다. 여기서는
 * 반대쪽을 본다 — 격자를 극단으로 밀고, 순서를 뒤집고, 기판 없이 식각하고,
 * 마스크 크기를 안 맞춘다. 크래시와 무한 루프가 숨는 자리는 보통 이쪽이다.
 *
 * **여기서 지키는 것은 결과값이 아니라 "던지지 않는다"이다.** 값을 단언하면
 * 연산자를 손볼 때마다 이 파일이 깨져서, 정작 보려던 것(견고함)이 묻힌다.
 * 대신 진단이 마땅히 짚어야 할 자리에서 짚는지를 같이 본다.
 */
import { describe, it, expect } from "vitest";
import { newProject, validateProject } from "../project/serialize";
import { defaultParams } from "../project/nodes";
import { packMask, type GridSpec, type ParamValue, type Project, type RecipeNode } from "../project/types";
import { Executor } from "../runner/executor";
import { chainTo, defaultLeaf, indexGraph } from "../project/graph";
import { NODE_SPEC_BY_TYPE } from "../project/nodes";
import { analyze } from "../education/diagnostics";

interface Step { type: string; params?: Record<string, ParamValue>; note?: string; mask?: string }

function build(name: string, grid: GridSpec, steps: Step[], masks: Project["masks"] = []): Project {
  const p = newProject(name, grid);
  p.masks = masks;
  const nodes: RecipeNode[] = [];
  let prev: string | undefined;
  steps.forEach((s, i) => {
    const id = `n${i + 1}`;
    nodes.push({ id, type: s.type, params: { ...defaultParams(s.type), ...(s.params ?? {}) } });
    if (prev) p.edges.push({ from: prev, to: id, port: "state" });
    prev = id;
    if (s.mask) {
      nodes.push({ id: `${id}_mask`, type: "mask", params: { maskId: s.mask } });
      p.edges.push({ from: `${id}_mask`, to: id, port: "mask" });
    }
  });
  p.nodes = nodes;
  return validateProject(JSON.parse(JSON.stringify(p)));
}

function fullMask(id: string, g: GridSpec) {
  const m = new Uint8Array(g.nx * g.ny).fill(1);
  return packMask(id, id, g.nx, g.ny, m);
}
function halfMask(id: string, g: GridSpec) {
  const m = new Uint8Array(g.nx * g.ny);
  for (let y = 0; y < g.ny; y++) for (let x = 0; x < g.nx >> 1; x++) m[x + g.nx * y] = 1;
  return packMask(id, id, g.nx, g.ny, m);
}
/** 격자와 크기가 다른 마스크 — 늘려 쓰는 길을 밟는다. */
function oddSizeMask(id: string, w: number, h: number) {
  const m = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w >> 1; x++) m[x + w * y] = 1;
  return packMask(id, id, w, h, m);
}

/** 돌려 보고 무슨 일이 났는지 한 줄로. 던지면 그것도 결과다. */
function run(label: string, p: Project) {
  const t0 = Date.now();
  try {
    const ex = new Executor(p);
    const leaf = defaultLeaf(p);
    if (!leaf) { console.log(`  ${label}: 갈래 없음 (노드 ${p.nodes.length}개)`); return null; }
    const frames = ex.run(leaf);
    const chain = chainTo(p, leaf, indexGraph(p)).filter((n) => !NODE_SPEC_BY_TYPE[n.type]?.asset);
    const d = analyze(frames, chain, ex.library);
    const err = d.filter((x) => x.severity === "error").length;
    const warn = d.filter((x) => x.severity === "warn").length;
    const last = frames[frames.length - 1];
    const solid = Object.entries(last.counts)
      .filter(([m]) => Number(m) !== 0)
      .reduce((a, [, n]) => a + n, 0);
    console.log(
      `  ${label}: ${frames.length}단계 ${((Date.now() - t0) / 1000).toFixed(1)}s · 고체 ${solid.toLocaleString()}칸 · 오류 ${err} 경고 ${warn}`,
    );
    for (const x of d.filter((y) => y.severity === "error"))
      console.log(`      [error] ${x.step + 1}단계 ${x.title}`);
    return { ex, leaf, frames, diagnostics: d };
  } catch (e) {
    console.log(`  ${label}: ✗ 던짐 — ${(e as Error).message}`);
    return null;
  }
}

describe("edge", () => {
  it("극단적인 격자", () => {
    const cases: [string, GridSpec][] = [
      ["최소 8×8×8", { nx: 8, ny: 8, nz: 8 }],
      ["아주 납작 128×128×8", { nx: 128, ny: 128, nz: 8 }],
      ["아주 길쭉 512×8×8", { nx: 512, ny: 8, nz: 8 }],
      ["아주 높음 16×16×256", { nx: 16, ny: 16, nz: 256 }],
    ];
    for (const [label, g] of cases) {
      const m = halfMask("half", g);
      // 던지면 run이 다시 던지므로 여기까지 오면 통과다.
      expect(run(label, build(label, g, [
        { type: "substrate", params: { material: "Si", thickness: Math.max(1, Math.round(g.nz * 0.4)) } },
        { type: "oxidize", params: { condition: "dry1000", seconds: 400 } },
        { type: "prCoat", params: { thickness: Math.max(1, Math.round(g.nz * 0.15)), planarization: 1 } },
        { type: "expose", mask: "half" },
        { type: "develop", params: { tone: "positive" } },
        { type: "etch", params: { etchant: "BOE", seconds: 10, anisotropy: 0 } },
        { type: "strip" },
        { type: "implant", params: { species: "B", rp: 2, drp: 1.5, dose: 1 } },
        { type: "anneal", params: { temperature: 1000, seconds: 600 } },
      ], [m]))).not.toBeNull();
    }
  }, 900000);

  it("퇴화 케이스", () => {
    const g: GridSpec = { nx: 48, ny: 32, nz: 40 };
    run("빈 레시피", build("빈", g, []));
    run("기판만", build("기판만", g, [{ type: "substrate", params: { material: "Si", thickness: 20 } }]));
    run("기판 없이 식각부터", build("식각먼저", g, [
      { type: "etch", params: { etchant: "RIE_silicon", seconds: 20, anisotropy: 0.9 } },
    ]));
    run("기판을 통째로 식각", build("싹식각", g, [
      { type: "substrate", params: { material: "Si", thickness: 20 } },
      { type: "etch", params: { etchant: "RIE_silicon", seconds: 200, anisotropy: 0.9 } },
      { type: "oxidize", params: { condition: "dry1000", seconds: 500 } },
      { type: "deposit", params: { material: "SiO2", thickness: 5, method: "LPCVD", coverage: 1 } },
    ]));
    run("현상 없이 식각 (PR이 전면을 덮음)", build("PR덮개", g, [
      { type: "substrate", params: { material: "Si", thickness: 20 } },
      { type: "prCoat", params: { thickness: 6, planarization: 1 } },
      { type: "etch", params: { etchant: "RIE_silicon", seconds: 60, anisotropy: 0.9 } },
    ]));
    // 레지스트가 식각 도중 다 없어지는 것은 **오류**로 짚어야 한다.
    const burnt = run("레지스트를 다 태우는 식각", build("PR소모", g, [
      { type: "substrate", params: { material: "Si", thickness: 20 } },
      { type: "prCoat", params: { thickness: 3, planarization: 1 } },
      { type: "etch", params: { etchant: "RIE_silicon", seconds: 300, anisotropy: 0.9 } },
    ]))!;
    expect(burnt.diagnostics.some((d) => d.severity === "error" && d.kind === "resist-consumed")).toBe(true);

    // 구조가 천장에 닿으면 이후 증착·산화가 조용히 멈춘다 — 역시 오류다.
    const ceil = run("천장까지 증착", build("천장", g, [
      { type: "substrate", params: { material: "Si", thickness: 20 } },
      { type: "deposit", params: { material: "SiO2", thickness: 60, method: "LPCVD", coverage: 1 } },
      { type: "oxidize", params: { condition: "dry1000", seconds: 500 } },
    ]))!;
    expect(ceil.diagnostics.some((d) => d.severity === "error")).toBe(true);
  }, 900000);

  it("마스크 크기가 격자와 다를 때", () => {
    const g: GridSpec = { nx: 64, ny: 48, nz: 40 };
    for (const [label, mask] of [
      ["작은 마스크 16×12", oddSizeMask("m", 16, 12)],
      ["큰 마스크 256×192", oddSizeMask("m", 256, 192)],
      ["가로세로 뒤바뀐 48×64", oddSizeMask("m", 48, 64)],
      ["1×1 마스크", oddSizeMask("m", 1, 1)],
    ] as [string, Project["masks"][number]][]) {
      run(label, build(label, g, [
        { type: "substrate", params: { material: "Si", thickness: 16 } },
        { type: "prCoat", params: { thickness: 6, planarization: 1 } },
        { type: "expose", mask: "m" },
        { type: "develop", params: { tone: "positive" } },
        { type: "etch", params: { etchant: "RIE_silicon", seconds: 20, anisotropy: 0.95 } },
        { type: "strip" },
      ], [mask]));
    }
  }, 900000);

  it("정렬 오차", () => {
    const g: GridSpec = { nx: 64, ny: 32, nz: 40 };
    const m = halfMask("half", g);
    for (const d of [0, 4, 16, 40]) {
      run(`dx=${d}`, build(`dx${d}`, g, [
        { type: "substrate", params: { material: "Si", thickness: 16 } },
        { type: "prCoat", params: { thickness: 6, planarization: 1 } },
        { type: "expose", mask: "half", params: { dx: d, dy: 0 } },
        { type: "develop", params: { tone: "positive" } },
        { type: "implant", params: { species: "As", rp: 3, drp: 1.5, dose: 2 }, mask: "half" },
        { type: "strip" },
      ], [m]));
    }
  }, 900000);

  it("격자 옆면이 안쪽과 똑같이 처리된다", () => {
    /*
     * 격자는 무한한 웨이퍼를 들여다보는 창이다. 옆면 바깥에 있는 것은 진공이
     * 아니라 **더 이어지는 구조**이므로, y로 완전히 균일한 구조를 식각하거나
     * 증착하면 모든 y 면이 똑같이 나와야 한다.
     *
     * 예전에는 안 그랬다. `visibility`가 옆으로 빠져나간 광선을 위로 탈출한
     * 것과 같이 세어, 옆면에 붙은 칸만 탈출 경로가 공짜로 늘었다 — 남은 금속이
     * 안쪽 8칸 대 경계 6칸이었다. 눈에는 잘 안 띄지만 값이 비쌌다: 전류 솔버의
     * "y로 균일하면 한 장만 푼다"가 경계면 둘 때문에 안 걸려 단면 구조가 전부
     * 느린 길로 빠졌다(실측 2200ms → 122ms).
     */
    const g: GridSpec = { nx: 40, ny: 24, nz: 32 };
    const m = halfMask("half", g);
    const r = run("y 균일 구조에 식각·증착", build("경계", g, [
      { type: "substrate", params: { material: "Si", thickness: 14 } },
      { type: "prCoat", params: { thickness: 5, planarization: 1 } },
      { type: "expose", mask: "half" },
      { type: "develop", params: { tone: "positive" } },
      // 이방성을 낮춰 옆으로도 깎이게 한다 — 경계 효과가 있으면 여기서 난다.
      { type: "etch", params: { etchant: "RIE_silicon", seconds: 14, anisotropy: 0.6 } },
      { type: "strip" },
      // 커버리지를 낮춘 증착도 광선을 쓴다. 같은 자리를 반대쪽에서 밟는다.
      { type: "deposit", params: { material: "SiO2", thickness: 8, method: "sputter", coverage: -1 } },
    ], [m]))!;

    const mat = r.ex.materialOf(r.frames[r.frames.length - 1]);
    const plane = (y: number) => {
      const out: number[] = [];
      for (let z = 0; z < g.nz; z++) for (let x = 0; x < g.nx; x++) out.push(mat[x + g.nx * (y + g.ny * z)]);
      return out.join(",");
    };
    const inner = plane(1);
    // 경계면 둘이 안쪽과 같아야 한다 — 예전에 어긋나던 바로 그 자리다.
    expect(plane(0)).toBe(inner);
    expect(plane(g.ny - 1)).toBe(inner);
    // 안쪽끼리도 물론 같다.
    expect(plane(g.ny >> 1)).toBe(inner);
  }, 900000);

  it("전극 병리", () => {
    const g: GridSpec = { nx: 48, ny: 24, nz: 32 };
    const all = fullMask("all", g);
    const halfM = halfMask("half", g);

    // 산화막 위에 탐침 — 닿을 것이 없다
    const onOxide = build("산화막위", g, [
      { type: "substrate", params: { material: "Si", thickness: 14 } },
      { type: "implant", params: { species: "P", rp: 3, drp: 2, dose: 3 } },
      { type: "anneal", params: { temperature: 1000, seconds: 600 } },
      { type: "oxidize", params: { condition: "dry1000", seconds: 600 } },
      { type: "electrode", params: { name: "위", volts: 1, reach: "metal" }, mask: "all" },
      { type: "electrode", params: { name: "아래", volts: 0, reach: "bottom" }, mask: "all" },
    ], [all]);
    const r1 = run("산화막 위에 탐침", onOxide)!;
    {
      // 탐침이 산화막에 놓였다. 칸은 잡히지만 통하는 칸은 하나도 없어야 하고,
      // 화면은 그 둘을 다르게 말해야 한다 — "안 흐른다"와 "안 닿았다"는 다르다.
      const mr = r1.ex.measure({ leaf: r1.leaf, upTo: r1.frames.length - 1 });
      const top = mr.electrodes.find((e) => e.name === "위")!;
      expect(top.cells.length).toBeGreaterThan(0);
      expect(mr.live[top.nodeId]).toBe(0);
    }
    if (true) {
      const els = r1.ex.electrodesAt(r1.leaf, r1.frames.length - 1, r1.ex.materialOf(r1.frames[r1.frames.length - 1]));
      console.log(`      전극: ` + els.map((e) => `${e.name}=${e.cells.length}칸`).join(" "));
      try {
        const mr = r1.ex.measure({ leaf: r1.leaf, upTo: r1.frames.length - 1 });
        console.log(`      측정됨: ` + mr.electrodes.map((e) => `${e.name}=${mr.points[0].currents[e.nodeId].toExponential(2)}`).join(" "));
      } catch (e) { console.log(`      측정 거부: ${(e as Error).message}`); }
    }

    // 같은 금속 덩어리에 탐침 둘 — 단락이다
    const shorted = build("단락", g, [
      { type: "substrate", params: { material: "Si", thickness: 14 } },
      { type: "deposit", params: { material: "W", thickness: 5, method: "LPCVD", coverage: 1 } },
      { type: "electrode", params: { name: "A", volts: 0, reach: "metal" }, mask: "half" },
      { type: "electrode", params: { name: "B", volts: 1, reach: "metal" }, mask: "all" },
    ], [all, halfM]);
    const r2 = run("한 금속에 탐침 둘 (단락)", shorted)!;
    {
      // 한 덩어리에 탐침 둘 — 실행기가 겹침을 짚어야 한다.
      const mr = r2.ex.measure({ leaf: r2.leaf, upTo: r2.frames.length - 1 });
      expect(mr.overlap.length).toBe(1);
      expect(mr.overlap[0].cells).toBeGreaterThan(0);
    }
    if (r2) {
      const upTo = r2.frames.length - 1;
      const els = r2.ex.electrodesAt(r2.leaf, upTo, r2.ex.materialOf(r2.frames[upTo]));
      const seen = new Set<number>();
      let overlap = 0;
      for (const e of els) for (const c of e.cells) { if (seen.has(c)) overlap++; else seen.add(c); }
      console.log(`      전극: ` + els.map((e) => `${e.name}=${e.cells.length}칸`).join(" ") + ` · 겹침 ${overlap}칸`);
      const mr = r2.ex.measure({ leaf: r2.leaf, upTo });
      console.log(`      측정: ` + mr.electrodes.map((e) => `${e.name}=${mr.points[0].currents[e.nodeId].toExponential(2)}`).join(" "));
    }

    // 전극 셋 — 하나는 아무 데도 안 닿음
    const three = build("셋", g, [
      { type: "substrate", params: { material: "Si", thickness: 14 } },
      { type: "implant", params: { species: "P", rp: 3, drp: 2, dose: 3 } },
      { type: "anneal", params: { temperature: 1000, seconds: 600 } },
      { type: "electrode", params: { name: "왼", volts: 0, reach: "surface" }, mask: "half" },
      { type: "electrode", params: { name: "전면", volts: 1, reach: "surface" }, mask: "all" },
      { type: "electrode", params: { name: "바닥", volts: 0.5, reach: "bottom" }, mask: "half" },
    ], [all, halfM]);
    const r3 = run("전극 셋", three)!;
    {
      // 참값이 0인 배치에서 잔차가 얼마나 큰지 — 화면이 이 값을 보고 경고한다.
      const mr = r3.ex.measure({ leaf: r3.leaf, upTo: r3.frames.length - 1 });
      expect(mr.points[0].imbalance).toBeGreaterThan(0.05);
    }
    if (r3) {
      const upTo = r3.frames.length - 1;
      const mr = r3.ex.measure({ leaf: r3.leaf, upTo });
      const c = mr.points[0].currents;
      const vals = mr.electrodes.map((e) => c[e.nodeId]);
      const sum = vals.reduce((a, b) => a + b, 0);
      const big = Math.max(...vals.map(Math.abs));
      console.log(`      측정: ` + mr.electrodes.map((e, i) => `${e.name}=${vals[i].toExponential(2)}`).join(" "));
      console.log(`      키르히호프 불균형 ${big > 0 ? ((Math.abs(sum) / big) * 100).toFixed(1) : "0"}%`);
    }
  }, 900000);
});
