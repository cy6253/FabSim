/**
 * 전류 흐름 — 정상상태 ∇·(σ∇V) = 0.
 *
 * **코드 어디에도 소자 이름이 없다.** σ는 칸마다 세 가지에서만 나온다: 도핑,
 * 절연체 건너편 전도체가 표면에 하는 일, 그리고 그 칸이 얼마나 공핍됐는가.
 * 저항체·다이오드·MOSFET이 같은 규칙으로 나오고, 사용자가 만든 아무 구조에도
 * 그대로 적용된다 — 그것이 샌드박스에 맞는 방식이다.
 *
 * 2D 프로토타입(`web/reference/m6_current.py`)에서 3/3 통과한 규칙을 옮긴 것이고,
 * 거기서 설계가 네 번 틀렸던 것을 그대로 반영했다:
 *
 *  1. **접합은 면이 아니라 영역이 막는다.** 접합면 하나의 σ만 낮추면 정류비가 3밖에
 *     안 나온다 — 그 면은 수십 칸 직렬 저항 중 하나다. 실제 접합은 **영역**이
 *     캐리어를 잃고 전압을 다 떠안기 때문에 막는다.
 *  2. **접합은 스위치가 아니라 지수 함수다.** on/off 이진은 고정점이 없다. 열리면
 *     접합에 전압이 안 걸려 다시 닫히고 무한 진동한다.
 *  3. **공핍폭은 도핑에 반비례한다** (w ∝ 1/√N). 모든 접합에 같은 폭을 주면 옅게
 *     도핑한 바디가 보호되지 않아 전류가 표면 채널을 무시하고 바디로 흐른다.
 *  4. **반전층이 n+ 접합까지 닿아야 한다.** 접합 위 표면은 이미 n형이라 반전 규칙이
 *     건너뛰고, 채널이 양 끝에서 한 칸씩 끊긴다.
 *
 * 정성적 근사다. 정류와 채널 개폐가 옳은 방향으로 나타나지만 전류값 자체는 실제
 * 소자와 다르다 — 화면이 그렇게 밝혀야 한다.
 */

import { XOF, YOF, ZOF, type Sim } from "../grid";

/**
 * 이웃 6개를 배열 없이 도는 도우미.
 *
 * 코어의 다른 연산자들과 같은 관례다 — 칸마다 배열을 만들면 100만 격자에서
 * GC가 먹어치운다. 호출자가 `(j) => void` 하나만 준다.
 */
function forEachNeighbor(s: Sim, i: number, fn: (j: number) => void): void {
  const { NX, NY, NZ } = s;
  const x = XOF(s, i), y = YOF(s, i), z = ZOF(s, i);
  if (x > 0) fn(i - 1);
  if (x < NX - 1) fn(i + 1);
  if (y > 0) fn(i - NX);
  if (y < NY - 1) fn(i + NX);
  if (z > 0) fn(i - NX * NY);
  if (z < NZ - 1) fn(i + NX * NY);
}

/** 거동을 재현하는 노브. 물리 상수가 아니라서 재질 표와 따로 둔다. */
export interface CurrentKnobs {
  /** 접합이 열리기 시작하는 순방향 전압. */
  vBuiltIn: number;
  /** 지수의 가파름 — 다이오드의 ideality에 해당한다. */
  vThermal: number;
  /** 무바이어스 공핍 반폭 [칸]. 도핑으로 나뉜다. */
  deplW0: number;
  /** 공핍폭이 √로 한 단계 넓어지는 전압. */
  deplVref: number;
  /** 표면을 반전시키는 게이트 전압. */
  vThreshold: number;
  /** 완전히 반전된 표면 칸의 전도도. */
  invSigma: number;
  /** 완전 반전에 이르는 과구동 전압. */
  invSpan: number;
  /** 완전히 공핍된 실리콘이 남기는 전도도 비. */
  junctionOff: number;
  /** 도핑 한 단위당 전도도. */
  sigmaPerDoping: number;
}

export const DEFAULT_KNOBS: CurrentKnobs = {
  vBuiltIn: 0.7,
  vThermal: 0.09,
  deplW0: 3.0,
  deplVref: 1.0,
  vThreshold: 1.0,
  invSigma: 3.0,
  invSpan: 1.0,
  junctionOff: 1e-6,
  sigmaPerDoping: 1.0,
};

export interface Electrode {
  /** 이 전극에 속하는 칸들. */
  cells: Int32Array;
  volts: number;
}

export interface CurrentResult {
  /** 각 칸의 전위. 전극은 고정값. */
  V: Float32Array;
  /** 수렴했는가. */
  converged: boolean;
  /** 바깥 반복 횟수. */
  outer: number;
  /** 마지막 σ 변동량. */
  drift: number;
  /** 최대 공핍 반폭 [칸] — 화면에 쓴다. */
  depletionW: number;
  /** 각 칸의 최종 전도도. 전류밀도와 색칠에 쓴다. */
  sigma: Float32Array;
  /** 공핍 정도 0..1. 단면에 공핍층을 그릴 때 쓴다. */
  depletion: Float32Array;
}

/** 각 칸의 net doping — 도너 − 억셉터. */
export function netDoping(s: Sim, conc: Float32Array[]): Float32Array {
  const { N, lib } = s;
  const out = new Float32Array(N);
  const sp = lib.sp;
  for (let k = 0; k < conc.length && k < sp.count; k++) {
    const sign = sp.isDonor[k] ? 1 : -1;
    const f = conc[k];
    for (let i = 0; i < N; i++) out[i] += sign * f[i];
  }
  return out;
}

/**
 * 표면 반전 — 절연체 건너편 전도체의 전위가 반도체 표면 σ를 바꾼다.
 *
 * 이것이 게이트의 전부다. MOSFET이라는 단어가 없고, MOS 커패시터나 우연한 겹침도
 * 같은 규칙을 지난다. **더해지는** 전도도를 반환한다 — 반전된 p 표면은 자기
 * p형 값을 배로 키우는 게 아니라 n형처럼 통해야 한다.
 */
function surfaceBoost(
  s: Sim,
  mat: Uint8Array,
  net: Float32Array,
  V: Float32Array,
  k: CurrentKnobs,
  out: Float32Array,
  maxOxide = 3,
): void {
  const { NX, NY, NZ, N, lib } = s;
  const m = lib.mat;
  out.fill(0);
  const step = [1, -1, NX, -NX, NX * NY, -(NX * NY)];
  for (let i = 0; i < N; i++) {
    const mi = mat[i];
    if (!m.dopedConduction[mi]) continue;
    const x = i % NX, y = ((i / NX) | 0) % NY, z = (i / (NX * NY)) | 0;
    let best = 0;
    for (let d = 0; d < 6; d++) {
      // 절연체를 지나 도달하는 전도체를 찾는다
      let cx = x, cy = y, cz = z, steps = 0, j = i;
      for (;;) {
        if (d === 0) cx++; else if (d === 1) cx--;
        else if (d === 2) cy++; else if (d === 3) cy--;
        else if (d === 4) cz++; else cz--;
        if (cx < 0 || cx >= NX || cy < 0 || cy >= NY || cz < 0 || cz >= NZ) break;
        j += step[d];
        const mj = mat[j];
        if (m.conductivity[mj] === 0 && !m.dopedConduction[mj] && mj !== 0) {
          steps++;                        // 절연체를 통과 중
          if (steps > maxOxide) break;
          continue;
        }
        if (steps > 0 && (m.conductivity[mj] > 0 || m.dopedConduction[mj])) {
          const drive = V[j] - V[i];
          const over = net[i] < 0 ? drive - k.vThreshold : -drive - k.vThreshold;
          if (over > best) best = over;
        }
        break;
      }
    }
    if (best > 0) out[i] = k.invSigma * Math.min(1, best / k.invSpan);
  }

  // 반전층은 이웃한 n+ 영역까지 **닿아야** 한다. 접합 위 표면 칸은 이미 n형이라
  // 위 규칙이 건너뛰고, 그러면 채널이 양 끝에서 한 칸씩 끊겨 아무 데도 연결되지
  // 않는다. 게이트가 덮은 같은 표면을 따라 boost를 전파시킨다.
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < N; i++) {
      if (!m.dopedConduction[mat[i]] || out[i] > 0) continue;
      // 게이트가 덮은 표면인가 — 절연체 너머 전도체가 있는가
      let gated = false;
      const x = i % NX, y = ((i / NX) | 0) % NY, z = (i / (NX * NY)) | 0;
      for (let d = 0; d < 6 && !gated; d++) {
        let cx = x, cy = y, cz = z, steps = 0, j = i;
        for (;;) {
          if (d === 0) cx++; else if (d === 1) cx--;
          else if (d === 2) cy++; else if (d === 3) cy--;
          else if (d === 4) cz++; else cz--;
          if (cx < 0 || cx >= NX || cy < 0 || cy >= NY || cz < 0 || cz >= NZ) break;
          j += step[d];
          const mj = mat[j];
          if (m.conductivity[mj] === 0 && !m.dopedConduction[mj] && mj !== 0) {
            steps++;
            if (steps > maxOxide) break;
            continue;
          }
          if (steps > 0 && (m.conductivity[mj] > 0 || m.dopedConduction[mj])) gated = true;
          break;
        }
      }
      if (!gated) continue;
      let taken = false;
      forEachNeighbor(s, i, (j) => {
        if (!taken && m.dopedConduction[mat[j]] && out[j] > 0) {
          out[i] = out[j];
          taken = true;
        }
      });
    }
  }
}

/** p/n 경계에 걸친 칸들 — 기하라 한 번만 찾으면 된다. */
function findJunctions(s: Sim, mat: Uint8Array, net: Float32Array): Int32Array {
  const { N, lib } = s;
  const m = lib.mat;
  const seeds: number[] = [];
  for (let i = 0; i < N; i++) {
    if (!m.dopedConduction[mat[i]] || net[i] === 0) continue;
    let onBoundary = false;
    forEachNeighbor(s, i, (j) => {
      if (m.dopedConduction[mat[j]] && net[i] * net[j] < 0) onBoundary = true;
    });
    if (onBoundary) seeds.push(i);
  }
  return Int32Array.from(seeds);
}

/** 가장 가까운 p/n 경계까지의 거리 — 반도체를 통해서만 잰다. */
function junctionDistance(
  s: Sim, mat: Uint8Array, seeds: Int32Array, out: Float32Array,
): void {
  const { N, lib } = s;
  const m = lib.mat;
  out.fill(1e9);
  const q = new Int32Array(N);
  let n = 0;
  for (let t = 0; t < seeds.length; t++) { out[seeds[t]] = 0; q[n++] = seeds[t]; }
  for (let h = 0; h < n; h++) {
    const c = q[h];
    forEachNeighbor(s, c, (j) => {
      if (m.dopedConduction[mat[j]] && out[j] > out[c] + 1) {
        out[j] = out[c] + 1;
        if (n < N) q[n++] = j;
      }
    });
  }
}

/**
 * 각 접합이 받는 순방향 바이어스를, 주변 칸으로 퍼뜨린다.
 *
 * 전역 값 하나로는 MOSFET을 표현할 수 없다 — 소스와 드레인 접합이 서로 다른
 * 전위에 있는데 뭉뚱그리면 게이트가 뭘 하든 둘 다 닫힌 채로 남는다.
 */
function junctionBiasField(
  s: Sim, mat: Uint8Array, net: Float32Array, V: Float32Array,
  seeds: Int32Array, jdist: Float32Array, out: Float32Array,
): void {
  const { N, lib } = s;
  const m = lib.mat;
  out.fill(0);
  const seen = new Uint8Array(N);
  const q = new Int32Array(N);
  let n = 0;
  for (let t = 0; t < seeds.length; t++) {
    const i = seeds[t];
    let tot = 0, cnt = 0;
    forEachNeighbor(s, i, (j) => {
      if (!m.dopedConduction[mat[j]] || net[i] * net[j] >= 0) return;
      const p = net[i] < 0 ? i : j, nn = net[i] < 0 ? j : i;
      tot += V[p] - V[nn];
      cnt++;
    });
    if (cnt) { out[i] = tot / cnt; seen[i] = 1; q[n++] = i; }
  }
  for (let h = 0; h < n; h++) {
    const c = q[h];
    forEachNeighbor(s, c, (j) => {
      if (m.dopedConduction[mat[j]] && !seen[j] && jdist[j] > jdist[c]) {
        out[j] = out[c];
        seen[j] = 1;
        if (n < N) q[n++] = j;
      }
    });
  }
}

/** 각 칸이 얼마나 공핍됐는가 (0 중성 .. 1 완전 공핍)와 최대 반폭. */
function depletionMask(
  s: Sim, mat: Uint8Array, net: Float32Array, jdist: Float32Array,
  bias: Float32Array, dref: number, k: CurrentKnobs, out: Float32Array,
): number {
  const { N, lib } = s;
  const m = lib.mat;
  out.fill(0);
  let wmax = 0;
  for (let i = 0; i < N; i++) {
    if (!m.dopedConduction[mat[i]]) continue;
    const b = Math.min(bias[i], k.vBuiltIn);
    let w = k.deplW0 * Math.sqrt(Math.max(0, (k.vBuiltIn - b) / k.deplVref));
    // 공핍은 **옅게** 도핑된 쪽으로 깊이 들어간다 (w ∝ 1/√N). 모든 접합에 같은
    // 폭을 주면 옅은 바디가 전혀 보호되지 않아, 전류가 표면 채널을 무시하고
    // 바디를 통해 돌아간다.
    const nd = Math.abs(net[i]);
    if (nd > 1e-9 && dref > 0) w *= Math.sqrt(dref / nd);
    if (w > wmax) wmax = w;
    const d = jdist[i];
    if (w > 1e-6 && d < w) {
      const r = d / w;
      out[i] = 1 - r * r;                 // 부드러운 가장자리 — 솔버에 절벽을 안 준다
    }
  }
  return wmax;
}

/** 공핍된 칸이 남기는 전도도 비. 바이어스에 지수적이다. */
function junctionOpen(bias: number, k: CurrentKnobs): number {
  return Math.min(1, Math.exp((bias - k.vBuiltIn) / k.vThermal));
}

/** 한 칸의 전도도. 소자에 대해 아무것도 모른다. */
function cellSigma(
  s: Sim, mat: Uint8Array, net: Float32Array, i: number,
  boost: Float32Array, depl: Float32Array, jopen: Float32Array,
  k: CurrentKnobs,
): number {
  const m = s.lib.mat;
  const mi = mat[i];
  if (!m.dopedConduction[mi]) return m.conductivity[mi];
  const base = m.intrinsicSigma[mi] + k.sigmaPerDoping * Math.abs(net[i]);
  // 반전된 표면은 공핍 영역 안에 있어도 공핍되지 않았다 — 그것이 바로 채널이고,
  // 게이트가 켜지면 소스/드레인 접합이 더는 막지 않는 이유다.
  let d = depl[i] * (1 - jopen[i]);
  if (boost[i] > 0) d *= Math.max(0, 1 - boost[i] / k.invSigma);
  return (base + boost[i]) * (1 - d * (1 - k.junctionOff));
}

/**
 * 전류를 푼다. 바깥 루프가 V에서 σ를 갱신하고, 안쪽 루프가 고정된 σ에서 V를 이완한다.
 *
 * 감쇠된 σ를 다음 패스가 **실제로** 쓴다 — 프로토타입 첫 판은 감쇠해 놓고 다음
 * 패스 첫 줄에서 새 값으로 덮어써서 감쇠가 아무 일도 하지 않았고, 계단 함수가
 * 영원히 진동했다.
 */
export function solveCurrent(
  s: Sim,
  mat: Uint8Array,
  conc: Float32Array[],
  electrodes: Electrode[],
  knobs: CurrentKnobs = DEFAULT_KNOBS,
  opts: { iters?: number; sweeps?: number; tol?: number; damping?: number; driftTol?: number } = {},
): CurrentResult {
  const { N, lib } = s;
  const m = lib.mat;
  const iters = opts.iters ?? 40;
  const sweeps = opts.sweeps ?? 300;
  const tol = opts.tol ?? 1e-6;
  const damping = opts.damping ?? 0.3;
  // 판정은 답에 영향을 주는 크기로 한다. 감쇠 갱신은 기하급수로 접근만 하므로
  // 1e-6 같은 값은 구조상 도달하지 않는다 — 전류가 소수 넷째 자리까지 안정된
  // 해를 계속 실패로 보고하게 된다.
  const driftTol = opts.driftTol ?? 1e-3;

  const net = netDoping(s, conc);
  const V = new Float32Array(N);
  const fixed = new Uint8Array(N);
  let lo = Infinity, hi = -Infinity;
  for (const e of electrodes) {
    for (let t = 0; t < e.cells.length; t++) { V[e.cells[t]] = e.volts; fixed[e.cells[t]] = 1; }
    if (e.volts < lo) lo = e.volts;
    if (e.volts > hi) hi = e.volts;
  }
  const mid = electrodes.length ? (lo + hi) / 2 : 0;
  for (let i = 0; i < N; i++) if (!fixed[i] && mat[i] !== 0) V[i] = mid;

  const seeds = findJunctions(s, mat, net);
  const jdist = new Float32Array(N);
  if (seeds.length) junctionDistance(s, mat, seeds, jdist); else jdist.fill(1e9);
  let dref = 0;
  for (let i = 0; i < N; i++)
    if (m.dopedConduction[mat[i]]) { const a = Math.abs(net[i]); if (a > dref) dref = a; }

  const boost = new Float32Array(N), depl = new Float32Array(N), jopen = new Float32Array(N);
  const nb2 = new Float32Array(N), nd2 = new Float32Array(N), no2 = new Float32Array(N);
  const bias = new Float32Array(N);

  const fields = (src: Float32Array, b: Float32Array, d: Float32Array, o: Float32Array) => {
    surfaceBoost(s, mat, net, src, knobs, b);
    if (seeds.length) junctionBiasField(s, mat, net, src, seeds, jdist, bias);
    else bias.fill(0);
    const w = depletionMask(s, mat, net, jdist, bias, dref, knobs, d);
    for (let i = 0; i < N; i++) o[i] = junctionOpen(bias[i], knobs);
    return w;
  };

  let w = fields(V, boost, depl, jopen);
  let drift = Infinity;
  let outer = 0;

  for (; outer < iters; outer++) {
    for (let sw = 0; sw < sweeps; sw++) {
      let worst = 0;
      for (let i = 0; i < N; i++) {
        if (fixed[i] || mat[i] === 0) continue;
        let num = 0, den = 0;
        const si = cellSigma(s, mat, net, i, boost, depl, jopen, knobs);
        if (si <= 0) continue;
        forEachNeighbor(s, i, (j) => {
          const sj = cellSigma(s, mat, net, j, boost, depl, jopen, knobs);
          if (sj <= 0) return;
          const sf = (2 * si * sj) / (si + sj);   // 조화평균 — 어닐과 같다
          num += sf * V[j];
          den += sf;
        });
        if (den <= 0) continue;
        const nv = num / den;
        const dv = Math.abs(nv - V[i]);
        if (dv > worst) worst = dv;
        V[i] = nv;
      }
      if (worst < tol) break;
    }

    w = fields(V, nb2, nd2, no2);
    drift = 0;
    for (let i = 0; i < N; i++) {
      const a = Math.abs(nb2[i] - boost[i]);
      const b = Math.abs(nd2[i] - depl[i]);
      const c = Math.abs(no2[i] - jopen[i]);
      if (a > drift) drift = a;
      if (b > drift) drift = b;
      if (c > drift) drift = c;
    }
    if (drift < driftTol) { outer++; break; }
    for (let i = 0; i < N; i++) {          // 감쇠하고, 그 값을 실제로 다음에 쓴다
      boost[i] += damping * (nb2[i] - boost[i]);
      depl[i] += damping * (nd2[i] - depl[i]);
      jopen[i] += damping * (no2[i] - jopen[i]);
    }
  }

  const sigma = new Float32Array(N);
  for (let i = 0; i < N; i++) sigma[i] = cellSigma(s, mat, net, i, boost, depl, jopen, knobs);

  return { V, converged: drift < driftTol, outer, drift, depletionW: w, sigma, depletion: depl };
}

/** 한 전극에서 빠져나가는 총 전류. */
export function terminalCurrent(
  s: Sim, r: CurrentResult, cells: Int32Array,
): number {
  const inSet = new Uint8Array(s.N);
  for (let t = 0; t < cells.length; t++) inSet[cells[t]] = 1;
  let tot = 0;
  for (let t = 0; t < cells.length; t++) {
    const i = cells[t];
    const si = r.sigma[i];
    if (si <= 0) continue;
    forEachNeighbor(s, i, (j) => {
      if (inSet[j]) return;
      const sj = r.sigma[j];
      if (sj <= 0) return;
      tot += ((2 * si * sj) / (si + sj)) * (r.V[i] - r.V[j]);
    });
  }
  return tot;
}
