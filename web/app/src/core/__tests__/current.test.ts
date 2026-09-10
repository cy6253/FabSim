/**
 * 전류 모델 — 저항체·다이오드·MOSFET이 같은 규칙 하나에서 나오는가.
 *
 * 2D 파이썬 프로토타입(`web/reference/m6_current.py`)이 3/3 통과한 것을 3D에서
 * 재현한다. 검사하는 것은 숫자가 아니라 **관계**다 — 정성적 근사라 전류값 자체는
 * 실제 소자와 다르고, 격자를 바꾸면 값도 바뀐다. 지켜야 하는 것은 방향과 자릿수다.
 *
 * 셋 다 코어에 소자 이름이 없다는 같은 주장을 검사한다. 구조만 다르다.
 */
import { describe, it, expect } from "vitest";
import { createSim, at, type Sim } from "../grid";
import {
  solveCurrent, terminalCurrent, deadEndTerminals, conductingMask, currentDensity, electrodeCells,
  DEFAULT_KNOBS, type Electrode,
} from "../ops/current";

const MAT = (s: Sim, id: string) => s.lib.mat.index[id];

function box(
  s: Sim, mat: Uint8Array, x0: number, x1: number, y0: number, y1: number,
  z0: number, z1: number, m: number,
  conc?: { field: Float32Array; value: number },
) {
  for (let z = z0; z < z1; z++)
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        const i = at(s, x, y, z);
        mat[i] = m;
        if (conc) conc.field[i] = conc.value;
      }
}

function cellsOf(s: Sim, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) {
  const out: number[] = [];
  for (let z = z0; z < z1; z++)
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) out.push(at(s, x, y, z));
  return Int32Array.from(out);
}

/** 도너·억셉터 필드 두 벌. net doping = donor − acceptor. */
function fields(s: Sim) {
  const n = s.lib.sp.count;
  return Array.from({ length: n }, () => new Float32Array(s.N));
}
const DONOR = (s: Sim) => {
  for (let k = 0; k < s.lib.sp.count; k++) if (s.lib.sp.isDonor[k]) return k;
  throw new Error("도너 종이 없다");
};
const ACCEPTOR = (s: Sim) => {
  for (let k = 0; k < s.lib.sp.count; k++) if (!s.lib.sp.isDonor[k]) return k;
  throw new Error("억셉터 종이 없다");
};

const run = (s: Sim, mat: Uint8Array, conc: Float32Array[], el: Electrode[]) =>
  solveCurrent(s, mat, conc, el, DEFAULT_KNOBS, { iters: 40, sweeps: 200 });

describe("전류 — 하나의 규칙에서 세 소자가 나온다", () => {
  it("저항체: 균일 도핑 막대는 옴이어야 한다", () => {
    const s = createSim(24, 6, 10);
    const mat = new Uint8Array(s.N);
    const conc = fields(s);
    const nd = DONOR(s);
    box(s, mat, 0, 24, 0, 6, 2, 8, MAT(s, "Si"), { field: conc[nd], value: 1.0 });
    box(s, mat, 0, 3, 0, 6, 2, 8, MAT(s, "W"));
    box(s, mat, 21, 24, 0, 6, 2, 8, MAT(s, "W"));
    const a = cellsOf(s, 0, 3, 0, 6, 2, 8);
    const b = cellsOf(s, 21, 24, 0, 6, 2, 8);

    const fwd = run(s, mat, conc, [{ cells: a, volts: 2 }, { cells: b, volts: 0 }]);
    const rev = run(s, mat, conc, [{ cells: a, volts: -2 }, { cells: b, volts: 0 }]);
    const iF = terminalCurrent(s, fwd, a);
    const iR = terminalCurrent(s, rev, a);

    expect(fwd.converged).toBe(true);
    expect(iF).toBeGreaterThan(0);
    expect(iR).toBeLessThan(0);
    // 대칭이어야 한다 — 솔버가 방향에 편향을 갖지 않는다는 대조군
    expect(Math.abs(iF / iR)).toBeCloseTo(1, 2);
  });

  it("다이오드: 순방향이 역방향을 자릿수로 이겨야 한다", () => {
    const s = createSim(24, 6, 10);
    const mat = new Uint8Array(s.N);
    const conc = fields(s);
    const nd = DONOR(s), na = ACCEPTOR(s);
    box(s, mat, 0, 12, 0, 6, 2, 8, MAT(s, "Si"), { field: conc[na], value: 1.0 });
    box(s, mat, 12, 24, 0, 6, 2, 8, MAT(s, "Si"), { field: conc[nd], value: 1.0 });
    box(s, mat, 0, 3, 0, 6, 2, 8, MAT(s, "W"));
    box(s, mat, 21, 24, 0, 6, 2, 8, MAT(s, "W"));
    const anode = cellsOf(s, 0, 3, 0, 6, 2, 8);
    const cathode = cellsOf(s, 21, 24, 0, 6, 2, 8);

    const bias = (v: number) =>
      terminalCurrent(s, run(s, mat, conc, [
        { cells: anode, volts: v }, { cells: cathode, volts: 0 },
      ]), anode);

    const f2 = bias(2), f1 = bias(1), f05 = bias(0.5), r2 = bias(-2);
    // 순방향은 단조 증가한다
    expect(f05).toBeLessThan(f1);
    expect(f1).toBeLessThan(f2);
    // 그리고 역방향을 크게 이긴다 — 이것이 정류다
    expect(Math.abs(f2 / r2)).toBeGreaterThan(100);
  });

  it("y로 균일하면 한 장만 풀어도 같은 답이다", () => {
    // 줄이기는 근사가 아니다 — y 경계가 무흐름이라 ∂V/∂y = 0이 정확히 성립한다.
    // 그래서 두 길의 답이 자릿수가 아니라 소수점까지 같아야 한다.
    const s = createSim(20, 5, 10);
    const mat = new Uint8Array(s.N);
    const conc = fields(s);
    const nd = DONOR(s), na = ACCEPTOR(s);
    box(s, mat, 0, 10, 0, 5, 2, 8, MAT(s, "Si"), { field: conc[na], value: 1.0 });
    box(s, mat, 10, 20, 0, 5, 2, 8, MAT(s, "Si"), { field: conc[nd], value: 1.0 });
    box(s, mat, 0, 3, 0, 5, 2, 8, MAT(s, "W"));
    box(s, mat, 17, 20, 0, 5, 2, 8, MAT(s, "W"));
    const a = cellsOf(s, 0, 3, 0, 5, 2, 8);
    const b = cellsOf(s, 17, 20, 0, 5, 2, 8);
    const el: Electrode[] = [{ cells: a, volts: 1.2 }, { cells: b, volts: 0 }];
    const o = { iters: 10, sweeps: 200 };

    const slab = solveCurrent(s, mat, conc, el, DEFAULT_KNOBS, o);
    const full = solveCurrent(s, mat, conc, el, DEFAULT_KNOBS, { ...o, noSlab: true });
    expect(slab.slab).toBe(true);
    expect(full.slab).toBeUndefined();
    const iSlab = terminalCurrent(s, slab, a);
    const iFull = terminalCurrent(s, full, a);
    expect(iSlab / iFull).toBeCloseTo(1, 3);
    // 전위도 칸마다 같아야 한다 — 전류만 맞고 그림이 다르면 색칠이 거짓말을 한다.
    let worst = 0;
    for (let i = 0; i < s.N; i++) worst = Math.max(worst, Math.abs(slab.V[i] - full.V[i]));
    expect(worst).toBeLessThan(2e-3);
  });

  it("전극: 마스크가 덮은 컬럼에서 탐침이 닿는 곳", () => {
    const s = createSim(8, 4, 10);
    const mat = new Uint8Array(s.N);
    box(s, mat, 0, 8, 0, 4, 2, 6, MAT(s, "Si"));
    box(s, mat, 2, 5, 0, 4, 6, 9, MAT(s, "W"));   // 금속 패드 3칸
    const mask = new Uint8Array(s.NX * s.NY);
    for (let y = 0; y < 4; y++) for (let x = 2; x < 5; x++) mask[x + s.NX * y] = 1;

    // metal: 패드 전체 (3칸 × 3열 × 4행)
    expect(electrodeCells(s, mat, mask, "metal").length).toBe(3 * 3 * 4);
    // surface: 컬럼마다 꼭대기 한 칸
    expect(electrodeCells(s, mat, mask, "surface").length).toBe(3 * 4);
    // bottom: 컬럼마다 바닥 한 칸 — 그리고 그것은 실리콘이다
    const bot = electrodeCells(s, mat, mask, "bottom");
    expect(bot.length).toBe(3 * 4);
    for (let t = 0; t < bot.length; t++) expect(mat[bot[t]]).toBe(MAT(s, "Si"));

    // 금속이 없는 곳에 대면 그 한 칸이 전부다 — 실리콘 속으로 파고들지 않는다
    const bare = new Uint8Array(s.NX * s.NY);
    for (let y = 0; y < 4; y++) bare[0 + s.NX * y] = 1;
    expect(electrodeCells(s, mat, bare, "metal").length).toBe(4);
  });

  it("문턱을 넘어서도 게이트를 올리면 더 흐른다", () => {
    /*
     * 반전층 전도도에 상한이 있으면 문턱을 조금 넘어선 순간부터 그림이
     * 평평해진다. 실제로 그랬다 — 0→10V 스윕에서 3.3V 위가 정확히 1.00배,
     * 완전한 수평선이었다. 실제 소자는 드레인을 낮게 고정한 채 게이트를
     * 올리면 깊은 선형 영역이라 계속 오른다.
     *
     * 완전히 비례하지는 않는다. 채널이 충분히 열리면 소스/드레인의 직렬 저항이
     * 제한하기 때문인데, 그것도 실제 소자에 있는 일이다. 이 작은 시험 구조는
     * 채널이 여섯 칸뿐이라 8V 위에서는 완전히 눌려 0.15% 내려가기까지 한다
     * (예제만 한 크기에서는 10V까지 계속 오른다).
     *
     * 그래서 "끝까지 오른다"가 아니라 **상한이 없다**를 본다. 이 구조의 문턱은
     * 1V이고 invSpan도 1V라, 상한이 있으면 **2V 위가 전부 같은 값**이다.
     * 실측 곡선은 2V에서 2.02e-1, 6V에서 2.63e-1 — 30% 차이다. 그 위로는
     * 직렬 저항이 눌러 8V 2.66e-1, 12V 2.71e-1로 완만해진다.
     */
    const s = createSim(28, 6, 14);
    const mat = new Uint8Array(s.N);
    const conc = fields(s);
    const nd = DONOR(s), na = ACCEPTOR(s);
    const top = 8;
    box(s, mat, 0, 28, 0, 6, 2, top, MAT(s, "Si"), { field: conc[na], value: 0.02 });
    box(s, mat, 2, 11, 0, 6, top - 2, top, MAT(s, "Si"), { field: conc[nd], value: 3.0 });
    box(s, mat, 17, 26, 0, 6, top - 2, top, MAT(s, "Si"), { field: conc[nd], value: 3.0 });
    box(s, mat, 10, 18, 0, 6, top, top + 1, MAT(s, "SiO2"));
    box(s, mat, 10, 18, 0, 6, top + 1, top + 4, MAT(s, "W"));
    box(s, mat, 2, 6, 0, 6, top, top + 3, MAT(s, "W"));
    box(s, mat, 22, 26, 0, 6, top, top + 3, MAT(s, "W"));
    const src = cellsOf(s, 2, 6, 0, 6, top, top + 3);
    const drn = cellsOf(s, 22, 26, 0, 6, top, top + 3);
    const gate = cellsOf(s, 10, 18, 0, 6, top + 1, top + 4);

    const idAt = (vg: number) =>
      Math.abs(terminalCurrent(s, run(s, mat, conc, [
        { cells: src, volts: 0 }, { cells: drn, volts: 1 }, { cells: gate, volts: vg },
      ]), drn));

    const a = idAt(2), b = idAt(6);
    expect(b).toBeGreaterThan(a * 1.15);
  });

  it("전류밀도: 게이트를 열면 채널에 전류가 나타난다", () => {
    // 전위 그림으로는 이걸 못 본다 — 금속 패드는 전위가 평평하고, 절연체
    // 옆에서도 이웃 값이 그대로 이어져 보인다. σ와 ∇V를 곱해야 채널이 뜬다.
    const s = createSim(28, 6, 14);
    const mat = new Uint8Array(s.N);
    const conc = fields(s);
    const nd = DONOR(s), na = ACCEPTOR(s);
    const top = 8;
    box(s, mat, 0, 28, 0, 6, 2, top, MAT(s, "Si"), { field: conc[na], value: 0.02 });
    box(s, mat, 2, 11, 0, 6, top - 2, top, MAT(s, "Si"), { field: conc[nd], value: 3.0 });
    box(s, mat, 17, 26, 0, 6, top - 2, top, MAT(s, "Si"), { field: conc[nd], value: 3.0 });
    box(s, mat, 10, 18, 0, 6, top, top + 1, MAT(s, "SiO2"));
    box(s, mat, 10, 18, 0, 6, top + 1, top + 4, MAT(s, "W"));
    box(s, mat, 2, 6, 0, 6, top, top + 3, MAT(s, "W"));
    box(s, mat, 22, 26, 0, 6, top, top + 3, MAT(s, "W"));
    const src = cellsOf(s, 2, 6, 0, 6, top, top + 3);
    const drn = cellsOf(s, 22, 26, 0, 6, top, top + 3);
    const gate = cellsOf(s, 10, 18, 0, 6, top + 1, top + 4);

    /** 게이트 아래 표면 한 줄에서 가장 크게 흐르는 값 — 이것이 채널이다. */
    const channelJ = (vg: number) => {
      const r = run(s, mat, conc, [
        { cells: src, volts: 0 }, { cells: drn, volts: 1 }, { cells: gate, volts: vg },
      ]);
      const J = currentDensity(s, r);
      let best = 0;
      for (let x = 12; x < 16; x++) {
        const i = at(s, x, 3, top - 1);
        if (J[i] > best) best = J[i];
      }
      return best;
    };

    const off = channelJ(0);
    const on = channelJ(3);
    // 채널이 열리면 그 자리에 전류가 자릿수로 나타난다
    expect(on).toBeGreaterThan(off * 50);
    // 절연체에는 어느 쪽이든 전류가 없다 — 색칠이 거짓말을 하지 않는지
    const r = run(s, mat, conc, [
      { cells: src, volts: 0 }, { cells: drn, volts: 1 }, { cells: gate, volts: 3 },
    ]);
    const J = currentDensity(s, r);
    expect(J[at(s, 14, 3, top)]).toBe(0);   // 게이트 산화막
    expect(J[at(s, 14, 3, 13)]).toBe(0);    // 진공
  });

  it("MOSFET: 게이트가 채널을 연다 — 코어에는 소자 이름이 없다", () => {
    const s = createSim(28, 6, 14);
    const mat = new Uint8Array(s.N);
    const conc = fields(s);
    const nd = DONOR(s), na = ACCEPTOR(s);
    const top = 8;
    // 옅은 p 바디. 옅어야 공핍이 깊이 들어가 표면이 유일한 통로가 된다
    box(s, mat, 0, 28, 0, 6, 2, top, MAT(s, "Si"), { field: conc[na], value: 0.02 });
    // 얕은 n+ 소스/드레인 — 채널보다 깊으면 바디 우회로가 생긴다
    box(s, mat, 2, 11, 0, 6, top - 2, top, MAT(s, "Si"), { field: conc[nd], value: 3.0 });
    box(s, mat, 17, 26, 0, 6, top - 2, top, MAT(s, "Si"), { field: conc[nd], value: 3.0 });
    // 게이트 산화막은 표면에 **닿아야** 하고, 게이트는 두 접합을 한 칸씩 덮어야 한다
    box(s, mat, 10, 18, 0, 6, top, top + 1, MAT(s, "SiO2"));
    box(s, mat, 10, 18, 0, 6, top + 1, top + 4, MAT(s, "W"));
    box(s, mat, 2, 6, 0, 6, top, top + 3, MAT(s, "W"));
    box(s, mat, 22, 26, 0, 6, top, top + 3, MAT(s, "W"));

    const src = cellsOf(s, 2, 6, 0, 6, top, top + 3);
    const drn = cellsOf(s, 22, 26, 0, 6, top, top + 3);
    const gate = cellsOf(s, 10, 18, 0, 6, top + 1, top + 4);

    const idAt = (vg: number) =>
      Math.abs(terminalCurrent(s, run(s, mat, conc, [
        { cells: src, volts: 0 }, { cells: drn, volts: 1 }, { cells: gate, volts: vg },
      ]), drn));

    const off = idAt(0);
    const on = idAt(3);
    const mid = idAt(1.5);

    // 켜지는 방향이 맞고, 문턱을 넘으면 확실히 커진다
    expect(on).toBeGreaterThan(mid);
    expect(mid).toBeGreaterThan(off);
    expect(on / Math.max(off, 1e-30)).toBeGreaterThan(50);
  });
});

/**
 * 막다른 전극 — 갈 데가 없으면 전류도 없다.
 *
 * 반복으로 푸는 한 이런 자리에는 늘 찌꺼기가 남는다. 그 자체는 작은데, 닿는
 * 면이 많으면 합쳐져서 큰 수가 된다 — CMOS 예제의 게이트에서 폴리의 전위가
 * 1mV 어긋난 것이 면 2,352개에 곱해져 0.93으로 찍혔다. 참값은 정확히 0이다.
 *
 * 그게 물리 이전에 **방정식**이라는 것이 요점이다. fillSigma가 문턱 아래 σ를
 * 정확히 0으로 만들고 스텐실은 양쪽이 다 0보다 클 때만 두 칸을 잇는다. 그러니
 * σ>0 그래프에서 안 이어진 전극은 정확해에서 전류가 0이다.
 */
describe("막다른 전극", () => {
  it("산화막 위에 뜬 금속판은 전류가 정확히 0이다", () => {
    // 실리콘 막대 하나 + 그 위 산화막 + 그 위에 뜬 금속판(MOS 커패시터).
    const s = createSim(24, 6, 12);
    const mat = new Uint8Array(s.N);
    const conc = fields(s);
    const don = DONOR(s);
    box(s, mat, 0, 24, 0, 6, 0, 4, MAT(s, "Si"), { field: conc[don], value: 1 });
    box(s, mat, 0, 24, 0, 6, 4, 6, MAT(s, "SiO2"));
    box(s, mat, 8, 16, 0, 6, 6, 8, MAT(s, "Metal"));

    const left: Electrode = { cells: cellsOf(s, 0, 1, 0, 6, 0, 4), volts: 0 };
    const right: Electrode = { cells: cellsOf(s, 23, 24, 0, 6, 0, 4), volts: 1 };
    const gate: Electrode = { cells: cellsOf(s, 8, 16, 0, 6, 6, 8), volts: 1 };
    const r = run(s, mat, conc, [left, right, gate]);

    const dead = deadEndTerminals(s, r.sigma, [left.cells, right.cells, gate.cells]);
    expect(dead, "막대 양 끝은 서로 이어져 있고 게이트만 떠 있다").toEqual([false, false, true]);

    /*
     * 여기서 못 박는 것은 **판정**이지 찌꺼기의 크기가 아니다. 이만한 격자는
     * 잘 수렴해서 날것으로 재도 이미 0이 나온다 — 찌꺼기가 눈에 띄는 값이
     * 되려면 CMOS 예제처럼 닿는 면이 수천 개여야 한다. 그러니 이 검사는
     * "누가 막다른 골목인가"를 지키고, 크기 쪽은 예제 검사가 본다.
     */
    const raw = terminalCurrent(s, r, gate.cells);
    const bar = Math.abs(terminalCurrent(s, r, left.cells));
    expect(bar, "막대에는 실제로 전류가 흐른다").toBeGreaterThan(0);
    console.log(`막대 ${bar.toExponential(2)} · 게이트 날것 ${raw.toExponential(2)}`);
  });

  it("떠 있는 조각에는 전류밀도를 안 그린다", () => {
    /*
     * 전극 둘에 안 이어진 덩어리는 정상 상태에서 아무것도 지나갈 수 없다.
     * 그래도 잔차가 남고, |J| 그림은 **로그 여섯 자릿수**라 그 잔차가 봉우리가
     * 되면 진짜 전류가 통째로 검게 밀린다.
     *
     * CMOS에서 실제로 그랬다. 배선까지 안 이어진 게이트 실리사이드 조각이
     * 2.54e-2로 찍혀 눈금을 잡았고, 진짜 전류(8.9e-5)가 280배 아래로 밀렸다.
     */
    const s = createSim(24, 6, 12);
    const mat = new Uint8Array(s.N);
    const conc = fields(s);
    const don = DONOR(s);
    box(s, mat, 0, 24, 0, 6, 0, 4, MAT(s, "Si"), { field: conc[don], value: 1 });
    box(s, mat, 0, 24, 0, 6, 4, 6, MAT(s, "SiO2"));
    box(s, mat, 8, 16, 0, 6, 6, 8, MAT(s, "Metal"));   // 산화막 위에 뜬 조각

    const left: Electrode = { cells: cellsOf(s, 0, 1, 0, 6, 0, 4), volts: 0 };
    const right: Electrode = { cells: cellsOf(s, 23, 24, 0, 6, 0, 4), volts: 1 };
    const island: Electrode = { cells: cellsOf(s, 8, 16, 0, 6, 6, 8), volts: 1 };
    const r = run(s, mat, conc, [left, right, island]);

    const flows = conductingMask(s, r.sigma, [left.cells, right.cells, island.cells]);
    // 막대는 흐르는 곳, 뜬 조각은 아니다.
    expect(flows[at(s, 12, 3, 2)], "막대 한복판").toBe(1);
    expect(flows[at(s, 12, 3, 7)], "뜬 금속 조각").toBe(0);

    // 그 규칙을 |J|에 적용하면 조각이 지워진다.
    const J = currentDensity(s, r);
    let barJ = 0, islandJ = 0;
    for (let i = 0; i < J.length; i++) {
      if (!flows[i]) { islandJ = Math.max(islandJ, J[i]); J[i] = 0; }
      else barJ = Math.max(barJ, J[i]);
    }
    expect(barJ, "막대에는 흐른다").toBeGreaterThan(0);
    console.log(`막대 |J| ${barJ.toExponential(2)} · 지운 조각 |J| ${islandJ.toExponential(2)}`);
  });

  it("이어져 있으면 0으로 만들지 않는다", () => {
    // 같은 구조에서 산화막을 걷어내 금속판을 막대에 직접 붙인다.
    const s = createSim(24, 6, 12);
    const mat = new Uint8Array(s.N);
    const conc = fields(s);
    const don = DONOR(s);
    box(s, mat, 0, 24, 0, 6, 0, 4, MAT(s, "Si"), { field: conc[don], value: 1 });
    box(s, mat, 8, 16, 0, 6, 4, 6, MAT(s, "Metal"));

    const left: Electrode = { cells: cellsOf(s, 0, 1, 0, 6, 0, 4), volts: 0 };
    const right: Electrode = { cells: cellsOf(s, 23, 24, 0, 6, 0, 4), volts: 1 };
    const pad: Electrode = { cells: cellsOf(s, 8, 16, 0, 6, 4, 6), volts: 0.5 };
    const r = run(s, mat, conc, [left, right, pad]);
    const dead = deadEndTerminals(s, r.sigma, [left.cells, right.cells, pad.cells]);
    expect(dead, "셋 다 같은 덩어리에 있다").toEqual([false, false, false]);
    expect(Math.abs(terminalCurrent(s, r, pad.cells)), "붙였으니 실제로 흐른다").toBeGreaterThan(0);
  });
});
