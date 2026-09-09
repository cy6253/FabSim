/**
 * 단면 렌더링.
 *
 * 단면 뷰가 주인공이다 — 가장 크고 항상 보인다(fabsim3d-project-review의 UI 결정).
 * 3D는 보조이고, 실제로 무슨 일이 일어났는지는 단면에서 읽힌다.
 *
 * 여기서는 RGBA 버퍼만 만든다. 캔버스에 올리는 것은 UI의 일이고, 그래야 이
 * 파일이 Worker에서도 돌 수 있다.
 */
import { EMPTY, MATCOL, VOIDCOL, NSP } from "../materials";

export interface SliceOptions {
  nx: number;
  ny: number;
  nz: number;
  /** 자를 y 평면. */
  y: number;
  /** 봉인된 보이드를 붉게 칠한다. */
  voids?: Uint8Array;
  /** 도핑 보기 — 재질 대신 net doping을 칠한다. */
  doping?: DopingField;
  hidden?: Set<number>;
  /**
   * 변경분 하이라이트 — 1은 이번 단계가 더한 곳, 2는 없앤 곳.
   * 열네 단계짜리 레시피에서 "이 노드가 뭘 했지"를 눈으로 찾는 것이
   * 의외로 어렵다. 색을 덮지 않고 섞어서 재질도 같이 읽히게 한다.
   */
  diff?: Uint8Array;
}

const BG: [number, number, number] = [16, 21, 29];
/** 변경분 하이라이트 색. 추가는 초록, 제거는 자홍 — 재질 색과 겹치지 않게 골랐다. */
const ADDED: [number, number, number] = [90, 230, 140];
const REMOVED: [number, number, number] = [235, 90, 200];

const mix = (
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

/**
 * 아래 세 함수는 3D 메시도 같이 쓴다 (core/render/mesh.ts).
 *
 * 같은 양을 두 화면이 다른 색으로 칠하면 그것만으로 틀린 화면이 된다 —
 * 규칙은 한 군데만 두고 양쪽이 불러 쓴다.
 */

/** 변경분 하이라이트를 색에 섞는다. 1은 이번 단계가 더한 곳, 2는 없앤 곳. */
export function mixDiff(
  c: [number, number, number],
  d: number,
): [number, number, number] {
  if (d === 1) return mix(c, ADDED, 0.55);
  if (d === 2) return mix(c, REMOVED, 0.45);
  return c;
}

/** 한 칸의 net doping — 도너에서 억셉터를 뺀 값. */
export function netDoping(
  conc: Float32Array[],
  donors: number[],
  acceptors: number[],
  i: number,
): number {
  let net = 0;
  for (const s of donors) net += conc[s][i];
  for (const s of acceptors) net -= conc[s][i];
  return net;
}

/** 색을 안 준 라이브러리를 위한 기본 한 쌍. 예전 화면이 쓰던 파랑/붉은색 그대로다. */
const NCOL: [number, number, number] = [45, 85, 195];
const PCOL: [number, number, number] = [195, 75, 65];

/**
 * 그 칸을 실제로 지배하는 이온을 고른다.
 *
 * 부호만 칠하면 P를 넣은 자리와 As를 넣은 자리가 똑같은 파랑이 되어, 화면이
 * "n형이다"까지만 말하고 만다. 어느 이온인지가 확산 깊이와 접합 모양을 정하는
 * 바로 그 값이므로 그것을 색으로 보인다.
 *
 * 고르는 범위는 **부호가 정한 쪽**뿐이다. 보상된 자리에서 소수 캐리어 쪽 색이
 * 나오면 그건 거짓말이 된다.
 */
function dopantHue(
  conc: Float32Array[],
  group: number[],
  colors: [number, number, number][] | undefined,
  fallback: [number, number, number],
  i: number,
): [number, number, number] {
  if (!colors) return fallback;
  let best = -1;
  let bv = 0;
  for (const s of group) {
    const v = conc[s][i];
    if (v > bv) { bv = v; best = s; }
  }
  return best < 0 ? fallback : colors[best] ?? fallback;
}

/**
 * net doping을 색으로. 로그 네 자릿수.
 *
 * 진성(t=0)은 회색이고 짙어질수록 그 이온의 색에 다가간다. 접합면에서 net이
 * 0을 지나므로 색이 회색을 통과한다 — 접합 깊이가 그대로 눈에 보인다.
 */
function dopingColor(
  net: number,
  peak: number,
  hue: [number, number, number] = net >= 0 ? NCOL : PCOL,
): [number, number, number] {
  const a = Math.abs(net);
  const t = a <= 0 || peak <= 0 ? 0 : Math.max(0, Math.min(1, (Math.log10(a / peak) + 4) / 4));
  const base = 45;
  return [base + (hue[0] - base) * t, base + (hue[1] - base) * t, base + (hue[2] - base) * t];
}

/* ------------------------------------------------------------- 전압 보기 */

/** 전압 보기가 필요로 하는 것 전부. 마지막으로 푼 결과를 그대로 들고 다닌다. */
export interface VoltageField {
  V: Float32Array;
  /** 각 칸의 전도도. 0인 칸에는 전위가 정의되지 않는다 — 회색으로 둔다. */
  sigma: Float32Array;
  lo: number;
  hi: number;
  /** 공핍 정도 0..1. 공핍된 곳을 어둡게 해 접합이 어디까지 벌어졌는지 보인다. */
  depletion?: Float32Array;
}

/** 낮은 쪽 파랑, 가운데 회색, 높은 쪽 붉은색. */
const VLO: [number, number, number] = [58, 122, 224];
const VMID: [number, number, number] = [130, 130, 138];
const VHI: [number, number, number] = [226, 86, 62];

/**
 * 전위를 색으로.
 *
 * 도핑과 달리 **선형 눈금**이다. 전위는 자릿수로 읽는 양이 아니라 차이로 읽는
 * 양이고, 학생이 보아야 하는 것은 "어디서 전압이 떨어지는가"다 — 로그로 칠하면
 * 그 기울기가 사라진다.
 *
 * σ가 0인 칸은 방정식이 없어 V가 그냥 0으로 남아 있다. 그걸 그대로 칠하면
 * 절연체가 전부 "중간 전위"로 보인다. 어두운 회색으로 빼 둔다.
 */
export function voltageTint(f: VoltageField, i: number): [number, number, number] {
  if (!(f.sigma[i] > 0)) return [56, 60, 66];
  const span = f.hi - f.lo;
  const t = span > 0 ? Math.max(0, Math.min(1, (f.V[i] - f.lo) / span)) : 0.5;
  const u = t < 0.5 ? t * 2 : (t - 0.5) * 2;
  const a = t < 0.5 ? VLO : VMID;
  const b = t < 0.5 ? VMID : VHI;
  let c: [number, number, number] = [
    a[0] + (b[0] - a[0]) * u,
    a[1] + (b[1] - a[1]) * u,
    a[2] + (b[2] - a[2]) * u,
  ];
  // 공핍된 곳은 어둡게. 접합이 어디까지 벌어졌는지가 색의 밝기로 읽힌다.
  const d = f.depletion?.[i] ?? 0;
  if (d > 0) { const k = 1 - 0.55 * Math.min(1, d); c = [c[0] * k, c[1] * k, c[2] * k]; }
  return c;
}

/* --------------------------------------------- 노브를 바꿨을 때의 차이 */

/**
 * 노브 하나를 바꿔 돌린 것과 지금 것의 차이.
 *
 * 값은 `diffMask`와 같은 규칙이다 — 1은 지금 것에만 있는 자리, 2는 바꾼 쪽에만
 * 있는 자리. 변경분(단계 사이의 차이)과 색을 달리한다. 그쪽은 시간축의 차이고
 * 이쪽은 **가능성의 차이**라, 같은 색이면 무엇을 보고 있는지 헷갈린다.
 */
const ONLY_NOW: [number, number, number] = [255, 214, 102];   // 지금 값에만 있다
const ONLY_ALT: [number, number, number] = [122, 162, 255];   // 바꾼 값에만 있다

export function mixCompare(
  c: [number, number, number],
  d: number,
): [number, number, number] {
  if (d === 1) return mix(c, ONLY_NOW, 0.6);
  if (d === 2) return mix(c, ONLY_ALT, 0.6);
  return c;
}

/* ------------------------------------------------ 이 단계가 작용하는 자리 */

/** 마스크가 덮는 컬럼, 또는 전극이 잡은 칸. 둘 중 하나만 온다. */
export interface Footprint {
  /** (nx × ny). 마스크가 덮는 컬럼. */
  mask?: Uint8Array;
  /** (N). 전극이 실제로 잡은 칸. */
  cells?: Uint8Array;
}

/**
 * 작용하는 자리에 밝은 청록을 섞는다.
 *
 * 변경분(초록·자홍)과 색을 겹치면 안 된다 — 둘은 같이 켤 수 있고 뜻이 다르다.
 * 변경분은 "이 단계가 무엇을 바꿨나"이고 이것은 "이 단계가 **어디를 겨누나**"다.
 * 마스크는 겨눴지만 아무 일도 안 일어난 자리까지 포함한다(정렬이 어긋났거나
 * 아래가 이미 없어졌을 때) — 그 어긋남을 보는 것이 이 표시의 값어치다.
 */
const FOOTPRINT: [number, number, number] = [90, 240, 235];

export function mixFootprint(
  c: [number, number, number],
  f: Footprint,
  i: number,
  x: number,
  y: number,
  nx: number,
): [number, number, number] {
  const on = f.cells ? f.cells[i] : f.mask ? f.mask[x + nx * y] : 0;
  return on ? mix(c, FOOTPRINT, 0.5) : c;
}

/* ------------------------------------------------------------- 전류 보기 */

/** 전류 보기가 필요로 하는 것. |J|와, 눈금을 정할 최대값. */
export interface CurrentField {
  /** 각 칸의 전류밀도 크기. */
  J: Float32Array;
  /** 격자 전체의 최대 |J|. 로그 눈금의 기준이다. */
  peak: number;
  /**
   * 각 칸의 전도도. **"못 지나가는 곳"과 "지나갈 수 있는데 안 흐르는 곳"을
   * 가르는 데 쓴다.**
   *
   * 둘은 뜻이 전혀 다르다. 산화막은 어떤 전압을 걸어도 안 통하고, 꺼진 채널은
   * 게이트를 올리면 통한다. 전위 보기는 이미 절연체를 회색으로 빼 두는데
   * 전류 보기만 둘을 같은 검정으로 칠하고 있었다.
   */
  sigma?: Float32Array;
}

/**
 * 전류가 흐르는 곳은 밝고 안 흐르는 곳은 어둡다. **로그 눈금**이다.
 *
 * 선형으로 칠하면 아무것도 안 보인다 — 금속 배선과 채널이 자릿수로 차이 나서
 * 채널이 통째로 검게 눌린다. 이 모델이 옳게 보여 주는 것도 값이 아니라
 * 자릿수이므로(정성적 근사), 눈금도 자릿수로 잡는 편이 정직하다.
 *
 * 색은 도핑(파랑↔붉은색)이나 전위(파랑–회색–붉은색)와 겹치지 않게 **달아오르는**
 * 쪽으로 잡았다 — 어두운 남색에서 보라·주황을 지나 흰색으로. 같은 화면에서 셋을
 * 번갈아 켜므로 어느 보기인지가 색만으로 구별돼야 한다.
 */
const JRAMP: [number, number, number][] = [
  [16, 18, 30],
  [58, 26, 96],
  [140, 40, 110],
  [216, 92, 60],
  [246, 176, 62],
  [255, 246, 214],
];

/** 못 지나가는 곳. 전위 보기의 "안 통함"과 같은 회색을 쓴다 — 같은 뜻이므로. */
const JBLOCK: [number, number, number] = [56, 60, 66];

export function currentTint(f: CurrentField, i: number): [number, number, number] {
  if (f.sigma && !(f.sigma[i] > 0)) return JBLOCK;
  const v = f.J[i];
  // 여섯 자릿수 아래는 "안 흐른다"로 본다. 그 아래를 살려 두면 수치 잡음이
  // 격자 전체에 희미하게 깔려 정작 채널이 안 보인다.
  const DEC = 6;
  const t =
    v > 0 && f.peak > 0
      ? Math.max(0, Math.min(1, (Math.log10(v / f.peak) + DEC) / DEC))
      : 0;
  const u = t * (JRAMP.length - 1);
  const k = Math.min(JRAMP.length - 2, Math.floor(u));
  const a = JRAMP[k], b = JRAMP[k + 1], w = u - k;
  return [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w, a[2] + (b[2] - a[2]) * w];
}

/** 도핑 보기가 필요로 하는 것 전부. 단면·3D·내보내기가 같은 모양을 쓴다. */
export interface DopingField {
  conc: Float32Array[];
  donors: number[];
  acceptors: number[];
  /** 이온별 색. 없으면 n형 파랑 / p형 붉은색 한 쌍으로만 칠한다. */
  colors?: [number, number, number][];
}

/** 한 칸의 최종 도핑 색 — 세기는 net이, 색상은 지배 이온이 정한다. */
export function dopingTint(d: DopingField, i: number, peak: number, net?: number): [number, number, number] {
  const v = net ?? netDoping(d.conc, d.donors, d.acceptors, i);
  const hue = dopantHue(d.conc, v >= 0 ? d.donors : d.acceptors, d.colors, v >= 0 ? NCOL : PCOL, i);
  return dopingColor(v, peak, hue);
}

/**
 * (nx × nz) RGBA. z는 위가 하늘이므로 뒤집어서 담는다 — 그대로 캔버스에 올리면
 * 위가 위다.
 */
export function renderSlice(mat: Uint8Array, o: SliceOptions): ImageDataLike {
  const { nx, ny, nz, y } = o;
  const out = new Uint8ClampedArray(nx * nz * 4);
  const dope = o.doping;

  // 도핑 보기는 로그 눈금이라 최대값을 먼저 구해야 한다.
  let peak = 0;
  if (dope) {
    for (let z = 0; z < nz; z++)
      for (let x = 0; x < nx; x++) {
        const i = x + nx * (y + ny * z);
        peak = Math.max(peak, Math.abs(netDoping(dope.conc, dope.donors, dope.acceptors, i)));
      }
  }

  for (let z = 0; z < nz; z++)
    for (let x = 0; x < nx; x++) {
      const i = x + nx * (y + ny * z);
      const m = mat[i];
      let c: [number, number, number];

      if (dope && m !== EMPTY && peak > 0) {
        c = dopingTint(dope, i, peak);
      } else if (m === EMPTY) {
        c = o.voids?.[i] ? VOIDCOL : BG;
      } else if (o.hidden?.has(m)) {
        c = BG;
      } else {
        c = MATCOL[m] ?? [200, 200, 200];
      }

      if (o.diff) c = mixDiff(c, o.diff[i]);

      // z를 뒤집어 화면 위쪽이 웨이퍼 위쪽이 되게 한다.
      const p = ((nz - 1 - z) * nx + x) * 4;
      out[p] = c[0];
      out[p + 1] = c[1];
      out[p + 2] = c[2];
      out[p + 3] = 255;
    }
  return { data: out, width: nx, height: nz };
}

/** 브라우저의 ImageData와 같은 모양. Worker/Node에서도 만들 수 있게 직접 정의한다. */
export interface ImageDataLike {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface ProfilePoint {
  /** 표면으로부터의 깊이 (복셀). */
  depth: number;
  /** 종별 농도. */
  values: number[];
  /** net doping (도너 − 억셉터). */
  net: number;
}

/**
 * 한 컬럼의 농도 vs 깊이. 지점 프로브와 접합 깊이 측정의 기반이다.
 * 표면(첫 재질)부터 아래로 내려간다.
 */
export function dopingProfile(
  mat: Uint8Array,
  conc: Float32Array[],
  o: { nx: number; ny: number; nz: number; x: number; y: number; donors: number[]; acceptors: number[] },
): ProfilePoint[] {
  const { nx, ny, nz, x, y } = o;
  let top = -1;
  for (let z = nz - 1; z >= 0; z--)
    if (mat[x + nx * (y + ny * z)] !== EMPTY) { top = z; break; }
  if (top < 0) return [];
  const out: ProfilePoint[] = [];
  for (let z = top; z >= 0; z--) {
    const i = x + nx * (y + ny * z);
    const values = new Array(NSP);
    for (let s = 0; s < NSP; s++) values[s] = conc[s]?.[i] ?? 0;
    let net = 0;
    for (const s of o.donors) net += values[s];
    for (const s of o.acceptors) net -= values[s];
    out.push({ depth: top - z, values, net });
  }
  return out;
}

/**
 * 접합 깊이 — net doping의 부호가 처음 뒤집히는 깊이. 없으면 -1.
 * 교육 계층의 측정 도구 중 가장 자주 쓰일 것.
 */
export function junctionDepth(profile: ProfilePoint[]): number {
  if (profile.length < 2) return -1;
  const s0 = Math.sign(profile[0].net);
  if (s0 === 0) return -1;
  for (let i = 1; i < profile.length; i++) {
    const s = Math.sign(profile[i].net);
    if (s !== 0 && s !== s0) return profile[i].depth;
  }
  return -1;
}
