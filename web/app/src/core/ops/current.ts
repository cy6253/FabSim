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

import { at, createSim, XOF, YOF, ZOF, type Sim } from "../grid";
import { EMPTY } from "../materials";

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
  /**
   * 표면을 반전시키는 게이트 전압 — **기준 두께의 산화막에서**.
   *
   * 실제 문턱은 산화막이 두꺼울수록 높다(V_T ∝ t_ox). 그래서 이 값 하나가 아니라
   * `vThreshold × (실제 두께 / oxRef)`가 그 칸의 문턱이다.
   */
  vThreshold: number;
  /** vThreshold가 그대로 문턱이 되는 산화막 두께 [복셀]. */
  oxRef: number;
  /** 이보다 두꺼운 절연체 너머는 아예 안 본다 [복셀]. */
  oxReach: number;
  /** 과구동이 invSpan일 때 표면 칸이 얻는 전도도. 그 위로는 비례해서 커진다. */
  invSigma: number;
  /** invSigma에 이르는 과구동 전압 — 상한이 아니라 기울기의 눈금이다. */
  invSpan: number;
  /** 완전히 공핍된 실리콘이 남기는 전도도 비. */
  junctionOff: number;
  /** 도핑 한 단위당 전도도. */
  sigmaPerDoping: number;
  /** 금속 σ의 상한 — 반도체 최대치의 몇 배까지 볼 것인가. */
  metalRatio: number;
  /** 이 아래는 절연체로 본다 (반도체 최대치에 대한 비). */
  sigmaFloor: number;
}

export const DEFAULT_KNOBS: CurrentKnobs = {
  vBuiltIn: 0.7,
  vThermal: 0.09,
  deplW0: 3.0,
  deplVref: 1.0,
  vThreshold: 1.0,
  oxRef: 2,
  oxReach: 8,
  invSigma: 3.0,
  invSpan: 1.0,
  junctionOff: 1e-6,
  sigmaPerDoping: 1.0,
  metalRatio: 100,
  sigmaFloor: 1e-7,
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
  /** 돈 이완 스윕의 총합. 예산을 잡는 데 쓴다. */
  sweeps: number;
  /** y로 균일해서 한 장만 풀었는가. 화면이 무엇을 했는지 말해 줄 수 있게. */
  slab?: boolean;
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
): void {
  /*
   * 예전에는 이 값이 3으로 박혀 있었고, 그것을 넘으면 게이트가 **없는 것과
   * 같았다.** 절벽이라 화면에는 "게이트를 올려도 아무 일이 없다"로만 보인다.
   * MOSFET 예제의 게이트 산화막이 5복셀로 나왔을 때 정확히 그 일이 났고,
   * 원인이 산화 시간에 있다는 것을 알 방법이 없었다.
   *
   * 지금은 절벽 대신 기울기다 — 두꺼울수록 문턱이 높아진다(V_T ∝ t_ox).
   * 실제 물리가 그렇고, 학생이 산화 시간을 늘렸을 때 보아야 하는 것도 그것이다.
   */
  const maxOxide = k.oxReach;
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
          const vt = k.vThreshold * Math.max(1, steps / Math.max(1, k.oxRef));
          const over = net[i] < 0 ? drive - vt : -drive - vt;
          if (over > best) best = over;
        }
        break;
      }
    }
    /*
     * 반전층 전도도는 과구동 전압에 **비례한다** — 상한이 없다.
     *
     * 예전에는 `Math.min(1, …)`으로 잘랐다. 프로토타입에서 σ를 묶어 두려고
     * 넣은 것인데, 그 탓에 문턱을 invSpan(1V)만큼 넘어선 순간부터 게이트를
     * 더 올려도 아무 일이 안 일어났다. 0→10V로 훑으면 3.3V 위가 **완전히
     * 평평했다**(1.00배). 실제 소자는 드레인을 1V로 고정한 채 게이트를 올리면
     * 깊은 선형 영역이라 계속 오른다.
     *
     * 물리도 이쪽이다: 반전 전하 Q ∝ Cox(Vg − Vt)이고 채널 전도도는 Q에
     * 비례한다. invSpan은 이제 상한이 아니라 **기울기의 눈금**이다 —
     * 과구동이 invSpan일 때 invSigma가 되고, 그 위로는 같은 비율로 이어진다.
     *
     * σ가 위로 열려도 괜찮은 이유: fillSigma의 metalRatio·sigmaFloor가
     * 반도체 최대치에 맞춰 정규화하는데, boost는 그 최대치의 일부라 함께
     * 커진다. 자릿수 범위가 넓어지지 않는다.
     */
    if (best > 0) out[i] = (k.invSigma * best) / k.invSpan;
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
    /*
     * 아주 옅은 칸에서 발산하지 않게 바닥을 둔다.
     *
     * w ∝ 1/√N은 N이 0으로 가면 무한대로 간다. 실제로 그런 칸이 생긴다 —
     * 접합면 바로 위에서는 도너와 억셉터가 상쇄돼 net이 1e-6까지 내려가고,
     * 그러면 폭이 152복셀(격자보다 넓다)로 튀어 격자 전체가 공핍으로 칠해졌다.
     * 화면에 보이는 "공핍 반폭"도 그 값이라 아무 뜻이 없었다.
     */
    const nd = Math.max(Math.abs(net[i]), dref * 1e-2);
    if (dref > 0) w *= Math.sqrt(dref / nd);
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
 * σ를 격자 전체에 한 번 채우고, **풀 수 있는 범위로 눌러 준다.**
 *
 * 미리 채우는 이유는 속도다. σ는 boost·depl·jopen에만 매달려 있고 그 셋은 안쪽
 * 이완 동안 고정이다. 처음 판은 이완 루프 안에서 칸마다 자기 것 한 번, 이웃
 * 여섯 번 — 스윕당 7N번을 다시 계산했다. 한 번만 채우면 안쪽 루프에는 배열
 * 읽기만 남는다.
 *
 * 누르는 이유는 **정확도**다. 앱의 실제 재질 표로 예제를 돌리면 σ가 실리사이드
 * 2000부터 완전 공핍된 실리콘 8e-9까지 열한 자릿수에 걸친다. 이완의 종료 조건은
 * 한 스윕에 V가 얼마나 움직였는가인데, 한 칸의 **전류** 오차는 그 움직임에
 * 대각합을 곱한 것이다. 대각합이 열한 자릿수로 다르면 같은 ΔV가 어떤 칸에서는
 * 무시할 만하고 어떤 칸에서는 소자 전류보다 크다. 실제로 그렇게 됐다 —
 * MOSFET 예제에서 소스 전류가 드레인 전류의 열 배로 나오고, 스윕을 열세 배로
 * 늘려도 절반밖에 안 줄었다. 전하가 없는 데서 생기는 답이었다.
 *
 * 그래서 둘을 손본다. 어느 쪽도 정성적 결과를 바꾸지 않는다:
 *
 *  ① **금속은 반도체 최대치의 100배에서 자른다.** 접촉이 소자 저항의 1%면
 *     그 아래로 더 좋아져도 화면에 나타나는 것이 없다.
 *  ② **그 1e-7 아래는 절연체로 본다.** 완전 공핍된 칸이 여기 걸린다. 그 칸들이
 *     막는 것이 바로 모델이 말하려는 것이고, 남겨 두면 전류는 안 나르면서
 *     반복만 붙든다. 반전된 표면은 공핍에서 풀리므로 채널은 살아남는다.
 */
function fillSigma(
  s: Sim, mat: Uint8Array, net: Float32Array,
  boost: Float32Array, depl: Float32Array, jopen: Float32Array,
  k: CurrentKnobs, out: Float32Array,
): void {
  const m = s.lib.mat;
  let semiMax = 0;
  for (let i = 0; i < s.N; i++) {
    const v = cellSigma(s, mat, net, i, boost, depl, jopen, k);
    out[i] = v;
    if (m.dopedConduction[mat[i]] && v > semiMax) semiMax = v;
  }
  if (semiMax <= 0) return;
  const cap = semiMax * k.metalRatio;
  const floor = semiMax * k.sigmaFloor;
  for (let i = 0; i < s.N; i++) {
    const v = out[i];
    if (v < floor) out[i] = 0;
    else if (v > cap) out[i] = cap;
  }
}

/**
 * 전류를 푼다. 바깥 루프가 V에서 σ를 갱신하고, 안쪽 루프가 고정된 σ에서 V를 이완한다.
 *
 * 감쇠된 σ를 다음 패스가 **실제로** 쓴다 — 프로토타입 첫 판은 감쇠해 놓고 다음
 * 패스 첫 줄에서 새 값으로 덮어써서 감쇠가 아무 일도 하지 않았고, 계단 함수가
 * 영원히 진동했다.
 */
function solveOn(
  s: Sim,
  mat: Uint8Array,
  conc: Float32Array[],
  electrodes: Electrode[],
  knobs: CurrentKnobs,
  opts: {
    iters?: number; sweeps?: number; tol?: number; damping?: number;
    driftTol?: number; omega?: number; cancelled?: () => boolean;
    /**
     * 전압을 안 거는 전도체 덩어리들 — 각 덩어리는 **하나의 미지수**다.
     *
     * 떠 있는 금속을 칸마다 이완시키면 아주 느리다. 그 전위는 국소 평형이
     * 아니라 "덩어리 전체로 드나드는 전류의 합이 0"이라는 **한 개의 식**으로
     * 정해지는데, 이완법은 그 정보를 칸에서 칸으로 겨우 옮긴다. 실측으로
     * CMOS 출력이 400스윕을 돌고도 전원 한가운데(0.898V)에 붙박여 있었다.
     *
     * 그래서 덩어리를 통째로 한 노드로 본다. 스윕마다 경계 전도도로 가중한
     * 이웃 전위의 평균을 내면 그게 곧 그 한 개의 식을 푼 값이다.
     */
    floating?: Int32Array[];
    /** 출발 전위. 스윕에서 앞 점의 해를 물려줄 때 쓴다. */
    seedV?: Float32Array;
  } = {},
): CurrentResult {
  const { N, lib } = s;
  const m = lib.mat;
  const iters = opts.iters ?? 12;
  const sweeps = opts.sweeps ?? 150;
  /*
   * σ 갱신의 감쇠.
   *
   * 프로토타입은 0.3이었다. 그 값은 접합이 **계단 함수**이던 시절, 고정점이
   * 없어 영원히 진동하던 것을 억지로 붙들려고 고른 것이다. 접합을 지수 함수로
   * 바꾼 뒤로는 그 자체가 수축 사상이라 그렇게까지 눌러 둘 이유가 없었는데
   * 값만 남아 있었다.
   *
   * 실측(124×32×68 MOSFET, 기준은 60회 수렴해까지 돌린 값): 0.3에서 6회를
   * 돌면 −7.7%가 어긋나 3배 더 돌아야 했다. 0.7에서는 같은 6회가 +0.1%다 —
   * **더 정확한 답이 3배 빨리 나온다.** 1.0(무감쇠)도 안정했지만 여유를
   * 남겨 둔다.
   */
  const damping = opts.damping ?? 0.7;
  const cancelled = opts.cancelled;
  /*
   * 과이완 계수.
   *
   * 모형 문제의 최적값 2/(1+sin(π/L))을 격자의 가장 긴 변으로 잡는다. σ가
   * 자릿수로 널뛰는 계라 이론값이 그대로 맞을 리는 없지만, 고정값 1.8은 넓은
   * 격자에서 확실히 모자란다 — 수렴 속도를 정하는 것은 격자를 가로지르는 데
   * 걸리는 시간이고 그건 폭에 달렸다.
   */
  const L = Math.max(s.NX, s.NY, s.NZ);
  /*
   * 위를 1.92로 막아 둔다. 2에 붙을수록 이론 수렴은 빨라지지만 σ가 자릿수로
   * 널뛰는 계에서는 이완이 거칠어진다. 반대쪽이 더 위험하다 — 1.5로 내려
   * 재 봤더니 스윕 수는 오히려 **줄었는데** 답이 24% 어긋났다. 한 스윕에
   * 움직이는 양이 작아지니 "더는 안 변한다"는 종료 조건이 먼저 걸린 것이다.
   */
  const omega = opts.omega ?? Math.min(1.92, 2 / (1 + Math.sin(Math.PI / Math.max(4, L))));
  // 판정은 답에 영향을 주는 크기로 한다. 감쇠 갱신은 기하급수로 접근만 하므로
  // 1e-6 같은 값은 구조상 도달하지 않는다 — 전류가 소수 넷째 자리까지 안정된
  // 해를 계속 실패로 보고하게 된다.
  const driftTol = opts.driftTol ?? 1e-3;

  const net = netDoping(s, conc);
  const V = new Float32Array(N);
  const fixed = new Uint8Array(N);
  /*
   * 앞 해를 출발점으로 쓴다.
   *
   * I–V 스윕은 전압을 조금씩 옮기며 같은 구조를 여러 번 푼다. 매번 균일한
   * 중간값에서 시작하면 격자를 가로질러 정보가 퍼지는 값을 점마다 다시 치른다.
   * 바로 앞 점의 해에서 출발하면 이어지는 점들은 훨씬 적은 스윕으로 끝난다.
   */
  const seeded = opts.seedV !== undefined && opts.seedV.length === N;
  if (seeded) V.set(opts.seedV!);
  let lo = Infinity, hi = -Infinity;
  for (const e of electrodes) {
    for (let t = 0; t < e.cells.length; t++) { V[e.cells[t]] = e.volts; fixed[e.cells[t]] = 1; }
    if (e.volts < lo) lo = e.volts;
    if (e.volts > hi) hi = e.volts;
  }
  const mid = electrodes.length ? (lo + hi) / 2 : 0;
  if (!seeded) for (let i = 0; i < N; i++) if (!fixed[i] && mat[i] !== 0) V[i] = mid;

  /*
   * 떠 있는 덩어리도 fixed로 표시한다 — 개별 미지수에서 빼는 것이지 값을
   * 붙들어 두는 것이 아니다. 값은 아래 스윕 루프가 덩어리째 갱신한다.
   */
  const groups = opts.floating ?? [];
  const inGroup = new Uint8Array(groups.length ? N : 0);
  groups.forEach((g, k) => {
    for (let t = 0; t < g.length; t++) { fixed[g[t]] = 1; inGroup[g[t]] = k + 1; }
  });
  /*
   * 이완을 어디서 멈출지는 **전압 폭에 견주어** 정해야 한다.
   *
   * 절댓값 1e-6은 3V를 걸었을 때 상대 3e-7이다. 그 자리까지 가려면 스윕이
   * 수천 번 드는데, 바깥 반복이 σ를 다시 바꿔 버릴 값이라 그 정밀도는 버려진다.
   * 처음 판은 이 때문에 바깥 20번이 **전부** 상한을 다 돌았다.
   */
  const span = electrodes.length && hi > lo ? hi - lo : 1;
  /*
   * 1e-5는 너무 느슨했다. 3V를 걸면 goal이 6e-4까지 올라가는데, 이 격자에서
   * 소자 전류에 해당하는 ΔV는 그보다 두 자릿수 아래다. 안쪽 루프가 답에서
   * 한참 떨어진 자리에서 "더는 안 변한다"고 끝내 버렸다.
   */
  const tol = opts.tol ?? span * 1e-7;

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
  const sig = new Float32Array(N);

  /*
   * 이완 루프가 읽을 것을 전부 평평한 배열로 조립해 둔다.
   *
   * 처음 판은 스윕마다 칸마다 `forEachNeighbor(s, i, (j) => ...)`를 불렀다.
   * 클로저가 칸마다 새로 만들어지고 σ 조회와 조화평균이 이웃마다 다시 돌았다 —
   * 28,672칸짜리 격자 하나 푸는 데 7.5초였다. σ는 안쪽 이완 동안 고정이므로
   * 이웃 전도도도 고정이다. 바깥 반복마다 한 번만 조립하면 안쪽 루프에는
   * 곱셈 여섯 번과 나눗셈 하나만 남는다.
   *
   * 이웃이 없거나 σ가 0인 자리는 전도도를 0으로 두고 인덱스를 자기 자신으로
   * 둔다. 그러면 분기 없이 여섯 항을 그냥 더할 수 있다.
   */
  let active = new Int32Array(0);
  let nbrIdx = new Int32Array(0);
  let nbrCond = new Float32Array(0);
  let diag = new Float32Array(0);

  const rebuild = () => {
    fillSigma(s, mat, net, boost, depl, jopen, knobs, sig);
    let n = 0;
    for (let i = 0; i < N; i++) if (!fixed[i] && sig[i] > 0) n++;
    if (active.length !== n) {
      active = new Int32Array(n);
      nbrIdx = new Int32Array(n * 6);
      nbrCond = new Float32Array(n * 6);
      diag = new Float32Array(n);
    }
    let t = 0;
    for (let i = 0; i < N; i++) if (!fixed[i] && sig[i] > 0) active[t++] = i;
    for (let q = 0; q < n; q++) {
      const i = active[q];
      const si = sig[i];
      const b = q * 6;
      let d = 0, k = 0;
      nbrIdx[b] = nbrIdx[b + 1] = nbrIdx[b + 2] = i;
      nbrIdx[b + 3] = nbrIdx[b + 4] = nbrIdx[b + 5] = i;
      nbrCond[b] = nbrCond[b + 1] = nbrCond[b + 2] = 0;
      nbrCond[b + 3] = nbrCond[b + 4] = nbrCond[b + 5] = 0;
      forEachNeighbor(s, i, (j) => {
        const sj = sig[j];
        if (sj > 0) {
          const sf = (2 * si * sj) / (si + sj);   // 조화평균 — 어닐과 같다
          nbrIdx[b + k] = j;
          nbrCond[b + k] = sf;
          d += sf;
        }
        k++;
      });
      diag[q] = d;
    }
    gFaces = groups.map((g) => {
      const nbr: number[] = [], cond: number[] = [];
      for (let t = 0; t < g.length; t++) {
        const i = g[t];
        const si = sig[i];
        if (si <= 0) continue;
        forEachNeighbor(s, i, (j) => {
          if (inGroup[j] === inGroup[i]) return;   // 덩어리 안쪽 면은 상쇄된다
          const sj = sig[j];
          if (sj <= 0) return;
          nbr.push(j);
          cond.push((2 * si * sj) / (si + sj));
        });
      }
      return { nbr: Int32Array.from(nbr), cond: Float32Array.from(cond) };
    });
  };
  let gFaces: { nbr: Int32Array; cond: Float32Array }[] = [];
  rebuild();
  let drift = Infinity;
  let outer = 0;
  let sweptTotal = 0;

  for (; outer < iters; outer++) {
    /*
     * 안쪽 이완을 어디까지 조일지는 바깥 반복이 얼마나 왔는지에 달렸다.
     *
     * σ가 아직 크게 흔들리는 동안 V를 소수 여섯째 자리까지 푸는 것은 버리는
     * 답을 정밀하게 구하는 일이다. 처음 판은 tol을 1e-6으로 고정해 놓고 안쪽
     * 루프가 **한 번도 일찍 끝나지 않았다** — 바깥 20번이 전부 상한인 150스윕을
     * 다 돌았다. 마지막에 가까울수록 조인다.
     */
    // σ가 아직 크게 흔들리는 동안은 느슨하게, 답에 가까워질수록 조인다.
    const goal = tol * (drift < driftTol * 20 ? 1 : 10);
    for (let sw = 0; sw < sweeps; sw++) {
      let worst = 0;
      sweptTotal++;
      for (let q = 0; q < active.length; q++) {
        const d = diag[q];
        if (d <= 0) continue;
        const b = q * 6;
        const num =
          nbrCond[b] * V[nbrIdx[b]] +
          nbrCond[b + 1] * V[nbrIdx[b + 1]] +
          nbrCond[b + 2] * V[nbrIdx[b + 2]] +
          nbrCond[b + 3] * V[nbrIdx[b + 3]] +
          nbrCond[b + 4] * V[nbrIdx[b + 4]] +
          nbrCond[b + 5] * V[nbrIdx[b + 5]];
        const i = active[q];
        // SOR. 이 계는 M-행렬이라 ω < 2에서 안정하고, 순수 Gauss-Seidel이
        // 격자 폭에 제곱으로 느려지는 것을 한 자릿수 줄인다.
        const dv = omega * (num / d - V[i]);
        const a = dv < 0 ? -dv : dv;
        if (a > worst) worst = a;
        V[i] = V[i] + dv;
      }
      /*
       * 떠 있는 덩어리 — 경계 전도도로 가중한 이웃 전위의 평균.
       *
       * 그게 곧 "드나드는 전류의 합이 0"을 푼 값이다. 한 개의 식이라 한 줄에
       * 끝나고, 칸마다 이완시킬 때와 달리 격자 크기에 안 매인다.
       */
      for (let k = 0; k < gFaces.length; k++) {
        const { nbr, cond } = gFaces[k];
        let num = 0, den = 0;
        for (let t = 0; t < nbr.length; t++) { num += cond[t] * V[nbr[t]]; den += cond[t]; }
        if (den <= 0) continue;
        const vf = num / den;
        const g = groups[k];
        const dv = vf - V[g[0]];
        const a2 = dv < 0 ? -dv : dv;
        if (a2 > worst) worst = a2;   // 이것도 안 멎었으면 계속 돌아야 한다
        for (let t = 0; t < g.length; t++) V[g[t]] = vf;
      }
      if (worst < goal) break;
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
    rebuild();
    if (cancelled?.()) break;
  }

  fillSigma(s, mat, net, boost, depl, jopen, knobs, sig);

  return {
    V, converged: drift < driftTol, outer, drift, depletionW: w,
    sigma: sig, depletion: depl, sweeps: sweptTotal,
  };
}

/* --------------------------------------------------- y로 균일한 구조 줄이기 */

/**
 * 구조와 전극이 y로 똑같이 되풀이되는가.
 *
 * 단면 실습 구조는 거의 전부 그렇다 — 줄무늬 마스크로 만든 것은 y 방향으로
 * 아무 변화가 없다. 그러면 ∂V/∂y = 0이고, 한 장을 푼 답이 모든 장의 답이다.
 * y 경계가 어차피 무흐름(이웃이 없다)이라 근사가 아니라 같은 해다.
 *
 * 기본 격자(192×64×88)에서 이것이 걸리면 푸는 일이 64분의 1이 된다 — 실측으로
 * 5점 스윕이 104초에서 1.2초가 됐다.
 *
 * **농도는 딱 맞아떨어지기를 바라면 안 된다.** 처음 판은 `!==`로 봤는데 어떤
 * 예제도 통과하지 못했다. 어닐의 ADI가 y 방향 삼중대각을 행마다 푸는데, 수학
 * 적으로는 균일한 입력이 균일하게 나오지만 부동소수점 누적 순서가 행마다 달라
 * 일곱째 자리에서 갈린다(0.025771500 대 0.025771154).
 *
 * 그 다음 판은 **상대** 오차로 봤는데 그것도 틀렸다. 격자 구석처럼 농도가
 * 거의 0인 칸에서는 같은 절대 오차가 큰 상대 오차가 된다 — 정작 그 칸은 σ에
 * 아무 기여도 안 하는데 그것 하나 때문에 줄이기가 통째로 막혔다.
 *
 * 상대 오차로 재는 것도 안 된다. 확산 꼬리처럼 농도가 거의 0인 칸에서는 같은
 * 반올림이 몇십 %가 된다 — 정작 그 칸은 σ에 아무 기여도 안 하는데. 잡음은
 * 상대가 아니라 **절대**로 깔린다.
 *
 * 그래서 판정도 절대로 한다: 제일 짙은 이온의 **1만분의 1**. MOSFET 예제에서
 * 실측한 잔여 흔들림이 3.0e-7(최대치의 4e-7)이므로 250배 여유가 있고, 가장
 * 옅은 바디에서도 σ를 0.8% 넘게 흔들 수 없다.
 *
 * 이 그물을 빠져나가려면 **재질은 완전히 같은데 농도만 y로 그만큼 안에서
 * 기우는** 구조여야 한다. 실제로 y 무늬를 만드는 것은 마스크이고, 마스크는
 * 재질을 바꾸거나(노광·식각) 도즈를 통째로 바꾼다(주입). 어느 쪽도 근처가 아니다.
 *
 * 이 판정이 처음으로 통과하기까지 실제로 고쳐야 했던 것은 허용오차가 아니라
 * **주입 연산자**였다. 옆으로 튄 이온을 격자 밖에서 잃고 있어서 마스크 없는
 * 균일 주입조차 가장자리에서 14%씩 달랐다(`opImplant`의 반사 경계 참조).
 */
function uniformInY(
  s: Sim, mat: Uint8Array, conc: Float32Array[], electrodes: Electrode[],
): boolean {
  if (s.NY < 2) return false;
  const XY = s.NX * s.NY;
  let peak = 0;
  for (const f of conc)
    for (let i = 0; i < f.length; i++) { const a = f[i] < 0 ? -f[i] : f[i]; if (a > peak) peak = a; }
  const eps = peak * 1e-4 + 1e-12;
  for (let z = 0; z < s.NZ; z++)
    for (let y = 1; y < s.NY; y++) {
      const a = s.NX * y + XY * z;
      const b = XY * z;
      for (let x = 0; x < s.NX; x++) {
        if (mat[a + x] !== mat[b + x]) return false;   // 재질은 정수라 정확히 같아야 한다
        for (let k = 0; k < conc.length; k++)
          if (Math.abs(conc[k][a + x] - conc[k][b + x]) > eps) return false;
      }
    }
  // 전극도 같이 되풀이돼야 한다. 한 장에만 있는 패드는 y 방향 전류를 만든다.
  const tag = new Float64Array(s.N).fill(NaN);
  for (const e of electrodes)
    for (let t = 0; t < e.cells.length; t++) tag[e.cells[t]] = e.volts;
  for (let z = 0; z < s.NZ; z++)
    for (let y = 1; y < s.NY; y++) {
      const a = s.NX * y + XY * z;
      const b = XY * z;
      for (let x = 0; x < s.NX; x++) {
        const p = tag[a + x], q = tag[b + x];
        // NaN !== NaN이므로 "둘 다 전극이 아니다"를 따로 본다.
        if (p !== q && !(Number.isNaN(p) && Number.isNaN(q))) return false;
      }
    }
  return true;
}

/**
 * 전류를 푼다.
 *
 * y로 균일하면 한 장만 풀고 답을 모든 장에 펼친다. 그렇지 않으면 격자 전체를
 * 그대로 푼다. 어느 쪽이든 돌려주는 배열은 전체 격자 크기라, 부르는 쪽은
 * 무슨 일이 있었는지 알 필요가 없다.
 */
export function solveCurrent(
  s: Sim,
  mat: Uint8Array,
  conc: Float32Array[],
  electrodes: Electrode[],
  knobs: CurrentKnobs = DEFAULT_KNOBS,
  opts: {
    iters?: number; sweeps?: number; tol?: number; damping?: number;
    driftTol?: number; omega?: number; cancelled?: () => boolean;
    /**
     * 전압을 안 거는 전도체 덩어리들 — 각 덩어리는 **하나의 미지수**다.
     *
     * 떠 있는 금속을 칸마다 이완시키면 아주 느리다. 그 전위는 국소 평형이
     * 아니라 "덩어리 전체로 드나드는 전류의 합이 0"이라는 **한 개의 식**으로
     * 정해지는데, 이완법은 그 정보를 칸에서 칸으로 겨우 옮긴다. 실측으로
     * CMOS 출력이 400스윕을 돌고도 전원 한가운데(0.898V)에 붙박여 있었다.
     *
     * 그래서 덩어리를 통째로 한 노드로 본다. 스윕마다 경계 전도도로 가중한
     * 이웃 전위의 평균을 내면 그게 곧 그 한 개의 식을 푼 값이다.
     */
    floating?: Int32Array[];
    seedV?: Float32Array;
    /** 한 장으로 줄이는 것을 막는다. 두 길이 같은 답을 내는지 보는 테스트가 쓴다. */
    noSlab?: boolean;
  } = {},
): CurrentResult {
  /*
   * 떠 있는 덩어리도 y로 균일해야 한 장으로 줄일 수 있다. 전극과 같은 조건이라
   * 같이 넘겨 본다 — 안 그러면 한 장에 없는 칸을 가진 덩어리가 생긴다.
   */
  const floats = opts.floating ?? [];
  const asEl = floats.map((cells) => ({ cells, volts: 0 }));
  if (opts.noSlab || !uniformInY(s, mat, conc, [...electrodes, ...asEl]))
    return solveOn(s, mat, conc, electrodes, knobs, opts);

  const XY = s.NX * s.NY;
  const n2 = s.NX * s.NZ;
  const s2 = createSim(s.NX, 1, s.NZ, s.lib);
  const mat2 = new Uint8Array(n2);
  const conc2 = conc.map(() => new Float32Array(n2));
  const seed2 = opts.seedV ? new Float32Array(n2) : undefined;
  for (let z = 0; z < s.NZ; z++)
    for (let x = 0; x < s.NX; x++) {
      const a = x + XY * z, b = x + s.NX * z;
      mat2[b] = mat[a];
      for (let k = 0; k < conc.length; k++) conc2[k][b] = conc[k][a];
      if (seed2) seed2[b] = opts.seedV![a];
    }
  const el2 = electrodes.map((e) => {
    const cells: number[] = [];
    for (let t = 0; t < e.cells.length; t++) {
      const i = e.cells[t];
      if (i % XY < s.NX) cells.push((i % s.NX) + s.NX * Math.floor(i / XY));
    }
    return { cells: Int32Array.from(cells), volts: e.volts };
  });

  /*
   * 덩어리의 칸 번호도 한 장 좌표로 옮긴다. 안 옮기면 3D 번호가 그대로 들어가
   * 엉뚱한 칸을 한 덩어리로 묶는다 — 등전위 검사가 4.8e-4 벌어져서 걸렸다.
   */
  const flo2 = floats.map((cells) => {
    const out: number[] = [];
    for (let t = 0; t < cells.length; t++) {
      const i = cells[t];
      if (i % XY < s.NX) out.push((i % s.NX) + s.NX * Math.floor(i / XY));
    }
    return Int32Array.from(out);
  });

  const r = solveOn(s2, mat2, conc2, el2, knobs, {
    ...opts,
    seedV: seed2,
    ...(floats.length ? { floating: flo2 } : {}),
  });

  // 한 장의 답을 모든 장에 펼친다. 여기서부터는 전체 격자의 결과와 구별되지 않는다.
  const spread = (src: Float32Array) => {
    const out = new Float32Array(s.N);
    for (let z = 0; z < s.NZ; z++)
      for (let y = 0; y < s.NY; y++) {
        const a = s.NX * y + XY * z, b = s.NX * z;
        for (let x = 0; x < s.NX; x++) out[a + x] = src[b + x];
      }
    return out;
  };
  return {
    ...r,
    V: spread(r.V),
    sigma: spread(r.sigma),
    depletion: spread(r.depletion),
    slab: true,
  };
}

/**
 * 어느 전극이 **막다른 골목**인가 — 다른 전극에 이어져 있지 않은가.
 *
 * σ가 0인 칸은 스텐실이 아예 안 잇는다(fillSigma가 문턱 아래를 정확히 0으로
 * 만들고, 면 전도도는 양쪽이 다 0보다 커야 생긴다). 그러니 `σ > 0`으로 이어진
 * 덩어리는 **솔버가 푸는 연립방정식 그 자체**다.
 *
 * 그 그래프에서 다른 전극에 못 닿는 전극은, 정확해에서 단자 전류가 0이다 —
 * 흘러 나갈 곳이 없으니 물리 이전에 방정식이 그렇다. 그런데 반복으로 푸는 한
 * 그 자리에는 늘 찌꺼기가 남고, 닿는 면이 많으면 그 찌꺼기가 합쳐져 큰 값이
 * 된다. CMOS 예제의 게이트가 그랬다 — 폴리의 전위가 1mV 어긋난 것이 면
 * 2,352개에 곱해져 0.93으로 찍혔다. 참값은 0이다.
 *
 * 재는 값이 0인지 아닌지는 **바이어스마다 다르다** — 채널이 열리면 이어지고
 * 닫히면 끊긴다. 그래서 스윕의 점마다 다시 본다.
 */
export function deadEndTerminals(
  s: Sim, sigma: Float32Array, cells: Int32Array[],
): boolean[] {
  const N = s.N;
  const label = new Int32Array(N).fill(-1);
  const stack: number[] = [];
  let next = 0;
  // σ>0 인 칸들의 연결 성분에 번호를 매긴다. 전극 칸에서 출발하면 충분하다 —
  // 전극이 안 닿는 덩어리는 어차피 답에 안 쓰인다.
  for (const cs of cells)
    for (let t = 0; t < cs.length; t++) {
      const i = cs[t];
      if (sigma[i] <= 0 || label[i] >= 0) continue;
      const id = next++;
      label[i] = id;
      stack.push(i);
      while (stack.length) {
        const q = stack.pop()!;
        forEachNeighbor(s, q, (j) => {
          if (sigma[j] > 0 && label[j] < 0) { label[j] = id; stack.push(j); }
        });
      }
    }
  // 성분마다 어떤 전극이 올라타 있는가
  const owners: Set<number>[] = Array.from({ length: next }, () => new Set<number>());
  cells.forEach((cs, e) => {
    for (let t = 0; t < cs.length; t++) {
      const l = label[cs[t]];
      if (l >= 0) owners[l].add(e);
    }
  });
  return cells.map((cs) => {
    for (let t = 0; t < cs.length; t++) {
      const l = label[cs[t]];
      // 나 말고 다른 전극이 같은 덩어리에 있으면 막다른 골목이 아니다.
      if (l >= 0 && owners[l].size > 1) return false;
    }
    return true;
  });
}

/**
 * 전류가 **지나갈 수 있는** 칸인가 — 전극 둘에 이어져 있는가.
 *
 * `deadEndTerminals`와 같은 규칙을 칸 단위로 편 것이다. 정상 상태에서 전류는
 * 들어온 곳과 나가는 곳이 있어야 흐른다. σ>0로 이어진 덩어리가 전극을 하나
 * 이하로 품고 있으면 그 덩어리 안에서는 아무것도 지나갈 수 없다.
 *
 * 이걸 안 걸러서 실제로 그림이 망가졌다. CMOS에서 배선까지 안 이어진 게이트
 * 실리사이드 조각(816칸)이 떠 있었는데, 거기 남은 잔차가 |J| 2.5e-2로 찍혀
 * **색 눈금의 봉우리**가 됐다. 로그 여섯 자릿수라 진짜 전류가 그보다 백만 배
 * 아래로 밀려 화면이 통째로 검게 나왔다.
 */
export function conductingMask(
  s: Sim, sigma: Float32Array, cells: Int32Array[],
): Uint8Array {
  const N = s.N;
  const label = new Int32Array(N).fill(-1);
  const stack: number[] = [];
  let next = 0;
  for (const cs of cells)
    for (let t = 0; t < cs.length; t++) {
      const i = cs[t];
      if (sigma[i] <= 0 || label[i] >= 0) continue;
      const idx = next++;
      label[i] = idx;
      stack.push(i);
      while (stack.length) {
        const q = stack.pop()!;
        forEachNeighbor(s, q, (j) => {
          if (sigma[j] > 0 && label[j] < 0) { label[j] = idx; stack.push(j); }
        });
      }
    }
  const owners: Set<number>[] = Array.from({ length: next }, () => new Set<number>());
  cells.forEach((cs, e) => {
    for (let t = 0; t < cs.length; t++) {
      const l = label[cs[t]];
      if (l >= 0) owners[l].add(e);
    }
  });
  const out = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const l = label[i];
    if (l >= 0 && owners[l].size > 1) out[i] = 1;
  }
  return out;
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

/* ------------------------------------------------------------ 전류밀도 */

/**
 * 각 칸의 전류밀도 크기 |J| = |σ∇V|.
 *
 * **전위 그림으로는 전류를 읽을 수 없다.** 전위는 잘 통하는 곳에서 오히려
 * 평평하고(금속 패드 전체가 한 색이다), 아무것도 안 흐르는 절연체 옆에서도
 * 이웃 값이 그대로 이어져 보인다. "어디로 흘러가는가"는 σ와 ∇V를 **곱해야**
 * 나온다 — 잘 통하면서 동시에 전위가 기울어진 곳만 밝아진다. 채널이 열리고
 * 닫히는 것이 눈에 보이는 것은 이 그림이지 전위 그림이 아니다.
 *
 * 면마다의 전도도는 이완에 쓴 것과 같은 조화평균이다. 한 축의 성분은 그 칸의
 * 양쪽 면을 지나는 전류의 평균으로 잡는다 — 칸 하나를 통과해 지나가는 양이다.
 */
export function currentDensity(s: Sim, r: CurrentResult): Float32Array {
  const { N, NX, NY, NZ } = s;
  const { V, sigma } = r;
  const out = new Float32Array(N);
  const step = [1, NX, NX * NY];
  const lim = [NX, NY, NZ];
  for (let i = 0; i < N; i++) {
    const si = sigma[i];
    if (!(si > 0)) continue;
    const c = [XOF(s, i), YOF(s, i), ZOF(s, i)];
    let sum = 0;
    for (let d = 0; d < 3; d++) {
      const st = step[d];
      // 들어오는 쪽과 나가는 쪽 — 둘 다 +방향 흐름을 양으로 잰다.
      let inflow = 0, outflow = 0, n = 0;
      if (c[d] > 0) {
        const j = i - st, sj = sigma[j];
        if (sj > 0) { inflow = ((2 * si * sj) / (si + sj)) * (V[j] - V[i]); n++; }
      }
      if (c[d] < lim[d] - 1) {
        const j = i + st, sj = sigma[j];
        if (sj > 0) { outflow = ((2 * si * sj) / (si + sj)) * (V[i] - V[j]); n++; }
      }
      if (n === 0) continue;
      const comp = (inflow + outflow) / n;
      sum += comp * comp;
    }
    out[i] = Math.sqrt(sum);
  }
  return out;
}

/* ------------------------------------------------------------------ 전극 */

/** 탐침이 마스크가 덮은 컬럼에서 무엇에 닿는가. */
export type ElectrodeReach = "metal" | "surface" | "bottom";

/**
 * 마스크 하나를 전극 칸 목록으로 바꾼다.
 *
 * 전극은 구조를 바꾸지 않는다 — 이미 만들어 놓은 것 **위에 탐침을 내리는**
 * 일이다. 그래서 여기서 하는 일은 전부 지금 있는 재질 배열을 읽는 것뿐이고,
 * 같은 레시피의 다른 단계에서 부르면 그 단계의 구조에 맞는 답이 나온다.
 *
 * `metal`이 기본인 이유: 실제로 패드에 탐침을 대면 그 금속 덩어리 **전체**가
 * 같은 전위가 된다. 그래서 마스크가 덮은 컬럼에서 시작해 이어진 금속을 끝까지
 * 따라간다 — 옆으로도 아래로도.
 *
 * 컬럼만 잡았을 때 무슨 일이 났는지 적어 둔다. MOSFET 예제의 실리사이드는
 * 콘택 창 전체(x 117~178)에 생기는데 탐침 마스크는 그 일부(134~167)만 덮었다.
 * 남은 실리사이드가 **떠 있는 도체**로 남았고, σ가 2000이라 전위가 1e-5만
 * 어긋나도 전류로는 1e-2가 된다. 해가 수렴하기 한참 전에 키르히호프가 깨져
 * 드레인 전류의 90%가 어디에도 도착하지 않는 답이 나왔다.
 */
export function electrodeCells(
  s: Sim,
  mat: Uint8Array,
  mask: Uint8Array,
  reach: ElectrodeReach,
): Int32Array {
  const m = s.lib.mat;
  const out: number[] = [];
  const isMetal = (mi: number) => !m.dopedConduction[mi] && m.conductivity[mi] > 0;
  for (let y = 0; y < s.NY; y++)
    for (let x = 0; x < s.NX; x++) {
      if (!mask[x + s.NX * y]) continue;
      if (reach === "bottom") {
        for (let z = 0; z < s.NZ; z++) {
          const i = at(s, x, y, z);
          if (mat[i] !== EMPTY) { out.push(i); break; }
        }
        continue;
      }
      let top = -1;
      for (let z = s.NZ - 1; z >= 0; z--)
        if (mat[at(s, x, y, z)] !== EMPTY) { top = z; break; }
      if (top < 0) continue;
      out.push(at(s, x, y, top));
    }

  // 표면이 금속이면 이어진 금속 덩어리 전체가 한 전극이다.
  if (reach !== "metal") return Int32Array.from(out);
  const seen = new Uint8Array(s.N);
  const cells: number[] = [];
  const stack: number[] = [];
  for (const i of out) {
    if (seen[i]) continue;
    seen[i] = 1;
    cells.push(i);
    // 금속이 아니면(실리콘에 직접 대는 경우) 그 한 칸이 전부다.
    if (isMetal(mat[i])) stack.push(i);
  }
  while (stack.length) {
    const i = stack.pop()!;
    forEachNeighbor(s, i, (j) => {
      if (seen[j] || !isMetal(mat[j])) return;
      seen[j] = 1;
      cells.push(j);
      stack.push(j);
    });
  }
  return Int32Array.from(cells);
}
