/**
 * 재질·공정 라이브러리 — 데이터에서 코어가 쓰는 조회표로.
 *
 * 왜 필요한가: 코어에 재질 판정이 하드코딩돼 있었다 — `m === OX || m === NIT`
 * (확산 장벽), `mat[i] === SI` (산화 가능), `m === PR` (노광 대상) 같은 식으로
 * 여덟 군데. 새 재질을 넣으려면 연산자 코드를 고쳐야 했고, 사용자가 표를 편집한다는
 * 설계(fabsim3d-project-review)는 아예 불가능했다.
 *
 * 여기서 JSON을 읽어 **숫자 재질 ID로 색인되는 배열**로 펴 둔다. 핫루프에서
 * 문자열·객체 조회를 하면 안 되기 때문이다. 연산자는 `sim.lib.mat.oxidizesTo[m]`
 * 처럼 배열 한 번 읽는 것으로 끝난다.
 *
 * 재질 ID 순서는 JSON의 배열 순서다. 0~7은 프로토타입과 호환을 위해 고정이며
 * parity 테스트가 그 동일성을 지킨다.
 */
import materialsJson from "./data/materials.json";
import processesJson from "./data/processes.json";
import { t as tr } from "../i18n";

/* ---------------------------------------------------------------- 원본 형태 */

export type MaterialKind =
  | "vacuum"
  | "semiconductor"
  | "insulator"
  | "resist"
  | "metal"
  | "silicide";

export type ExposureBehavior = "transparent" | "resist" | "opaque";

export interface MaterialDef {
  id: string;
  name: string;
  kind: MaterialKind;
  color: [number, number, number];
  diffusionFactor: number;
  exposure: ExposureBehavior;
  carriesOxidant?: boolean;
  oxidantPermeable?: boolean;
  oxidizesTo?: string;
  expansion?: number;
  exposedForm?: string;
  unexposedForm?: string;
  /** 전도도 [임의 단위]. 절연체는 0, 금속은 크다. */
  conductivity?: number;
  /** 전도도를 net doping에서 얻는가 — 반도체만. */
  dopedConduction?: boolean;
  /** 도핑이 없을 때의 전도도. dopedConduction인 재질에만 쓴다. */
  intrinsicSigma?: number;
}

export interface SpeciesDef {
  id: string;
  name: string;
  type: "donor" | "acceptor";
  /** 도핑 보기에서 이 이온을 칠하는 색. 없으면 형에 따른 기본색. */
  color?: [number, number, number];
  /** 코어가 실제로 쓰는 상대 확산계수. */
  relD: number;
  /** 계면 편석 계수 m = C_Si / C_oxide. */
  segregation: number;
  /** 아레니우스 계수. D(T) = D0·exp(−Ea/kT), D0 [cm²/s], Ea [eV]. */
  D0?: number;
  Ea?: number;
}

export interface EtchantDef {
  id: string;
  name: string;
  phase: "dry" | "wet";
  anisotropy: number;
  baseRate: number;
  selectivity: Record<string, number>;
  teaches?: string;
}

export interface DepositionDef {
  id: string;
  name: string;
  coverage: number;
  /**
   * 입자가 오는 각도 분포의 지수 n (cosⁿ). 1이면 램버트(열 가스), 클수록
   * 수직에 몰린다. 없으면 1로 본다.
   */
  directionality?: number;
  teaches?: string;
}

export interface SlurryDef {
  id: string;
  name: string;
  baseRate: number;
  removal: Record<string, number>;
  stopOn: string[];
  teaches?: string;
}

export interface OxidationDef {
  id: string;
  name: string;
  ambience: "dry" | "wet";
  temperature: number;
  A: number;
  B: number;
}

export interface SilicideDef {
  id: string;
  name: string;
  /**
   * 이 금속과 반응하는 반도체들.
   *
   * **목록인 이유.** salicide는 노출된 실리콘이면 단결정이든 폴리든 가리지 않고
   * 반응한다 — 게이트 폴리와 소스·드레인이 한 번에 실리사이드가 되는 것이 이
   * 공정의 요점이다. 하나만 적어 두면 게이트가 맨 폴리로 남아, 정작 "자기정렬"이
   * 무엇인지 보여 주지 못한다.
   */
  semiconductors?: string[];
  /** 옛 형식(하나만). 사용자가 저장해 둔 라이브러리 편집본을 위해 남긴다. */
  semiconductor?: string;
  metal: string;
  product: string;
  siFraction: number;
  teaches?: string;
}

/** 레시피가 반응하는 반도체 목록. 옛 단수 형식도 받아 준다. */
export function semiconductorsOf(r: SilicideDef): string[] {
  if (r.semiconductors?.length) return r.semiconductors;
  return r.semiconductor ? [r.semiconductor] : [];
}

export interface ImplantDef {
  id: string;
  name: string;
  species: string;
  rp: number;
  drp: number;
}

/* ------------------------------------------------------------ 해석된 조회표 */

/** 노광 광선이 이 재질을 만났을 때. 숫자로 둬야 핫루프에서 싸다. */
export const EXP_TRANSPARENT = 0;
export const EXP_RESIST = 1;
export const EXP_OPAQUE = 2;

export interface MaterialTable {
  count: number;
  /** 숫자 ID → 문자열 키. */
  key: string[];
  /** 문자열 키 → 숫자 ID. */
  index: Record<string, number>;
  name: string[];
  kind: MaterialKind[];
  color: [number, number, number][];
  /** 도펀트 확산계수에 곱하는 배수. 0 = 확산 없음. */
  diffusionFactor: Float64Array;
  exposure: Uint8Array;
  /** 산화제가 이 재질을 점유할 수 있는가 (진공·산화막). */
  carriesOxidant: Uint8Array;
  /** 산화제가 이 고체를 **통과**해 퍼질 수 있는가 (산화막만). */
  oxidantPermeable: Uint8Array;
  /** 산화되면 되는 재질의 ID. -1이면 산화 안 됨. */
  oxidizesTo: Int32Array;
  /** 산화 부피비. 산화 가능한 재질에만 의미가 있다. */
  expansion: Float64Array;
  /** 노광되면 되는 재질 (-1 없음). */
  exposedForm: Int32Array;
  /** 노광 전 형태 (-1 없음). 현상 후 되돌릴 때 쓴다. */
  unexposedForm: Int32Array;
  /** PR인가 — PR 제거가 이 표를 본다. */
  isResist: Uint8Array;
  /**
   * 전기 전도도 [임의 단위]. 전류 계산에만 쓴다.
   *
   * 절대값이 아니라 **자릿수 차이**가 중요하다 — 금속과 도핑된 실리콘과 절연체가
   * 몇 자리씩 벌어져야 전류가 갈 길을 고른다. 정성적 근사라 실제 단위와 맞추지
   * 않는다.
   */
  conductivity: Float64Array;
  /** 전도도를 net doping에서 얻는가 (반도체). */
  dopedConduction: Uint8Array;
  /** 도핑이 0일 때의 전도도 — 진성 실리콘은 절연체가 아니다. */
  intrinsicSigma: Float64Array;
}

export interface SpeciesTable {
  count: number;
  key: string[];
  index: Record<string, number>;
  name: string[];
  /** 도핑 보기 색. 농도가 짙을수록 이 색에 가까워진다. */
  color: [number, number, number][];
  /**
   * 도너인가 (1) 억셉터인가 (0).
   *
   * net doping은 도너에서 억셉터를 빼는 값이라 이 구분이 화면 색을 정한다.
   * 예전에는 화면이 `id !== "B"`로 추측했는데, 그러면 사용자가 표에 Ga이나 In을
   * 더하는 순간 억셉터가 도너로 세어져 접합이 통째로 뒤집힌다. 표가 이미 아는
   * 것을 화면이 다시 추측할 이유가 없다.
   */
  isDonor: Uint8Array;
  relD: Float64Array;
  segregation: Float64Array;
  /** 아레니우스 계수. 없으면 0 — 그러면 relD를 기준 온도의 배수로 본다. */
  D0: Float64Array;
  Ea: Float64Array;
}

export interface ProcessTable {
  etchants: EtchantDef[];
  depositions: DepositionDef[];
  slurries: SlurryDef[];
  oxidations: OxidationDef[];
  silicides: SilicideDef[];
  implants: ImplantDef[];
  byId: {
    etchant: Record<string, EtchantDef>;
    deposition: Record<string, DepositionDef>;
    slurry: Record<string, SlurryDef>;
    oxidation: Record<string, OxidationDef>;
    silicide: Record<string, SilicideDef>;
    implant: Record<string, ImplantDef>;
  };
}

export interface Library {
  mat: MaterialTable;
  sp: SpeciesTable;
  proc: ProcessTable;
}

/* -------------------------------------------------------------------- 해석 */

function fail(msg: string): never {
  throw new Error(tr("라이브러리 오류: {0}", msg));
}

export function resolveMaterials(defs: MaterialDef[]): MaterialTable {
  if (!defs.length) fail(tr("재질이 하나도 없습니다"));
  if (defs[0].kind !== "vacuum")
    fail(tr("0번 재질은 반드시 vacuum이어야 합니다 (연결성 검사가 그렇게 판정합니다)"));

  const n = defs.length;
  const index: Record<string, number> = {};
  defs.forEach((d, i) => {
    if (index[d.id] !== undefined) fail(tr("재질 id 중복: {0}", d.id));
    index[d.id] = i;
  });

  const ref = (key: string | undefined, where: string): number => {
    if (key === undefined) return -1;
    const i = index[key];
    if (i === undefined) fail(tr("{0}가 없는 재질을 가리킵니다: {1}", where, key));
    return i;
  };

  const t: MaterialTable = {
    count: n,
    key: defs.map((d) => d.id),
    index,
    name: defs.map((d) => d.name),
    kind: defs.map((d) => d.kind),
    color: defs.map((d) => d.color),
    diffusionFactor: new Float64Array(n),
    exposure: new Uint8Array(n),
    carriesOxidant: new Uint8Array(n),
    oxidantPermeable: new Uint8Array(n),
    oxidizesTo: new Int32Array(n).fill(-1),
    expansion: new Float64Array(n),
    exposedForm: new Int32Array(n).fill(-1),
    unexposedForm: new Int32Array(n).fill(-1),
    isResist: new Uint8Array(n),
    conductivity: new Float64Array(n),
    dopedConduction: new Uint8Array(n),
    intrinsicSigma: new Float64Array(n),
  };

  defs.forEach((d, i) => {
    t.diffusionFactor[i] = d.diffusionFactor;
    t.exposure[i] =
      d.exposure === "transparent" ? EXP_TRANSPARENT
      : d.exposure === "resist" ? EXP_RESIST
      : EXP_OPAQUE;
    t.carriesOxidant[i] = d.carriesOxidant ? 1 : 0;
    t.oxidantPermeable[i] = d.oxidantPermeable ? 1 : 0;
    t.oxidizesTo[i] = ref(d.oxidizesTo, tr("{0}의 oxidizesTo", d.id));
    t.expansion[i] = d.expansion ?? 0;
    t.exposedForm[i] = ref(d.exposedForm, tr("{0}의 exposedForm", d.id));
    t.unexposedForm[i] = ref(d.unexposedForm, tr("{0}의 unexposedForm", d.id));
    t.isResist[i] = d.kind === "resist" ? 1 : 0;
    t.conductivity[i] = d.conductivity ?? 0;
    t.dopedConduction[i] = d.dopedConduction ? 1 : 0;
    t.intrinsicSigma[i] = d.intrinsicSigma ?? 0;
  });
  return t;
}

function resolveSpecies(defs: SpeciesDef[]): SpeciesTable {
  const n = defs.length;
  const index: Record<string, number> = {};
  defs.forEach((d, i) => {
    if (index[d.id] !== undefined) fail(tr("도펀트 id 중복: {0}", d.id));
    index[d.id] = i;
  });
  const t: SpeciesTable = {
    count: n,
    key: defs.map((d) => d.id),
    index,
    name: defs.map((d) => d.name),
    // 색을 안 준 종도 화면에는 나와야 한다. 억셉터는 붉은 쪽, 도너는 푸른 쪽.
    color: defs.map((d) => d.color ?? (d.type === "acceptor" ? [195, 75, 65] : [45, 85, 195])),
    isDonor: Uint8Array.from(defs, (d) => (d.type === "acceptor" ? 0 : 1)),
    relD: new Float64Array(n),
    segregation: new Float64Array(n),
    D0: new Float64Array(n),
    Ea: new Float64Array(n),
  };
  defs.forEach((d, i) => {
    t.relD[i] = d.relD;
    t.segregation[i] = d.segregation;
    t.D0[i] = d.D0 ?? 0;
    t.Ea[i] = d.Ea ?? 0;
  });
  return t;
}

function byId<T extends { id: string }>(list: T[], what: string): Record<string, T> {
  const m: Record<string, T> = {};
  for (const d of list) {
    if (m[d.id]) fail(tr("{0} id 중복: {1}", what, d.id));
    m[d.id] = d;
  }
  return m;
}

function resolveProcesses(raw: {
  etchants: EtchantDef[];
  depositions: DepositionDef[];
  slurries: SlurryDef[];
  oxidations: OxidationDef[];
  silicides: SilicideDef[];
  implants: ImplantDef[];
}): ProcessTable {
  return {
    ...raw,
    byId: {
      etchant: byId(raw.etchants, tr("식각액")),
      deposition: byId(raw.depositions, tr("증착 방식")),
      slurry: byId(raw.slurries, tr("슬러리")),
      oxidation: byId(raw.oxidations, tr("산화 조건")),
      silicide: byId(raw.silicides, tr("실리사이드")),
      implant: byId(raw.implants, tr("주입 프리셋")),
    },
  };
}

export function buildLibrary(
  materials: { materials: MaterialDef[]; species: SpeciesDef[] },
  processes: Parameters<typeof resolveProcesses>[0],
): Library {
  const mat = resolveMaterials(materials.materials);
  const sp = resolveSpecies(materials.species);
  const proc = resolveProcesses(processes);

  // 공정 표가 없는 재질을 가리키면 조용히 0으로 깎이는 대신 여기서 터뜨린다.
  const check = (keys: string[], where: string) => {
    for (const k of keys) if (mat.index[k] === undefined) fail(tr("{0}가 모르는 재질을 가리킵니다: {1}", where, k));
  };
  for (const e of proc.etchants) check(Object.keys(e.selectivity), tr("식각액 {0}", e.id));
  for (const s of proc.slurries) {
    check(Object.keys(s.removal), tr("슬러리 {0}", s.id));
    check(s.stopOn, tr("슬러리 {0}의 stopOn", s.id));
  }
  for (const s of proc.silicides) {
    const semis = semiconductorsOf(s);
    if (semis.length === 0) fail(tr("실리사이드 {0}에 반응할 반도체가 없습니다", s.id));
    check([...semis, s.metal, s.product], tr("실리사이드 {0}", s.id));
  }
  for (const im of proc.implants)
    if (sp.index[im.species] === undefined) fail(tr("주입 {0}가 모르는 도펀트: {1}", im.id, im.species));

  return { mat, sp, proc };
}

/** 표의 이름과 설명을 화면 언어로 옮긴다. id는 건드리지 않는다 — 레시피가 id로 가리킨다. */
function localize<T extends { name?: string; teaches?: string }>(list: T[]): T[] {
  return list.map((d) => ({
    ...d,
    ...(d.name !== undefined ? { name: tr(d.name) } : {}),
    ...(d.teaches !== undefined ? { teaches: tr(d.teaches) } : {}),
  }));
}

/** 기본 표의 원본 정의 — 편집 UI의 출발점이자 DEFAULT_LIBRARY의 재료. JSON은 여기서만 읽는다. */
export const MATERIALS_DATA = (() => {
  const raw = materialsJson as unknown as { materials: MaterialDef[]; species: SpeciesDef[] };
  return { materials: localize(raw.materials), species: localize(raw.species) };
})();
export const PROCESSES_DATA = (() => {
  const raw = processesJson as unknown as Parameters<typeof resolveProcesses>[0];
  return {
    etchants: localize(raw.etchants),
    depositions: localize(raw.depositions),
    slurries: localize(raw.slurries),
    oxidations: localize(raw.oxidations),
    silicides: localize(raw.silicides),
    implants: localize(raw.implants),
  };
})();

/** 앱과 테스트가 쓰는 기본 라이브러리. 사용자 편집본은 이걸 덮어쓴 사본이다. */
export const DEFAULT_LIBRARY: Library = buildLibrary(MATERIALS_DATA, PROCESSES_DATA);

/* -------------------------------------------------------------- 사용 편의 */

/** 식각액 이름 → 연산자가 받는 숫자 선택비 표. */
export function selectivityOf(lib: Library, etchantId: string): Record<number, number> {
  const e = lib.proc.byId.etchant[etchantId];
  if (!e) fail(tr("모르는 식각액: {0}", etchantId));
  const out: Record<number, number> = {};
  for (const [k, v] of Object.entries(e.selectivity)) out[lib.mat.index[k]] = v;
  return out;
}

/** 슬러리 이름 → CMP가 받는 재질별 제거 속도. 표에 없으면 안 깎인다. */
export function removalOf(lib: Library, slurryId: string): Record<number, number> {
  const s = lib.proc.byId.slurry[slurryId];
  if (!s) fail(tr("모르는 슬러리: {0}", slurryId));
  const out: Record<number, number> = {};
  for (const [k, v] of Object.entries(s.removal)) out[lib.mat.index[k]] = v;
  return out;
}

/** 슬러리 이름 → CMP가 받는 정지층 표. */
export function stopLayersOf(lib: Library, slurryId: string): Record<number, number> {
  const s = lib.proc.byId.slurry[slurryId];
  if (!s) fail(tr("모르는 슬러리: {0}", slurryId));
  const out: Record<number, number> = {};
  for (const k of s.stopOn) out[lib.mat.index[k]] = 1;
  return out;
}

/**
 * 도너 종의 번호들. net doping을 낼 때 더하는 쪽이다.
 *
 * 화면과 워커가 둘 다 이걸 부른다 — 같은 웨이퍼를 두 곳이 다르게 세면
 * 3D 색과 프로브 숫자가 어긋난다.
 */
export function donorsOf(sp: SpeciesTable): number[] {
  const out: number[] = [];
  for (let i = 0; i < sp.count; i++) if (sp.isDonor[i]) out.push(i);
  return out;
}

/** 억셉터 종의 번호들. net doping에서 빼는 쪽이다. */
export function acceptorsOf(sp: SpeciesTable): number[] {
  const out: number[] = [];
  for (let i = 0; i < sp.count; i++) if (!sp.isDonor[i]) out.push(i);
  return out;
}

/** 실리사이드 레시피를 숫자 ID로. */
export function silicideOf(lib: Library, id: string) {
  const r = lib.proc.byId.silicide[id];
  if (!r) fail(tr("모르는 실리사이드: {0}", id));
  return {
    semiconductors: semiconductorsOf(r).map((m) => lib.mat.index[m]),
    metal: lib.mat.index[r.metal],
    product: lib.mat.index[r.product],
    siFraction: r.siFraction,
  };
}
