/**
 * 실행기 — 공정 그래프를 돌려 단계별 상태를 만든다.
 *
 * 세 가지가 이 파일의 존재 이유다:
 *
 * **① 지연 평가 (결정 Q).** 편집 루프를 성립시키는 건 속도가 아니라 지연 평가다.
 * 20노드 레시피의 3번째를 고치면 끝까지 계산하는 데 기본 격자에서 7초가 걸리지만,
 * 지금 보고 있는 단계까지만 계산하면 0.7초다. `run(leaf, upTo)`의 upTo가 그것이다.
 *
 * **② 서명 기반 캐시.** 각 노드의 결과는 (부모 결과, 노드 종류, 파라미터, 마스크)
 * 로만 정해진다. 그 넷을 해시한 것이 서명이고, 서명이 같으면 다시 계산하지 않는다.
 * 그래서 뒤쪽 노드를 고치면 앞쪽은 그대로 재사용되고, 분기끼리 공통 앞부분을
 * 공짜로 공유한다(결정 ⑦).
 *
 * **③ 취소.** 슬라이더를 드래그하면 계산이 여러 번 겹쳐 들어온다. 노드 사이마다
 * 취소 신호를 확인해 진행 중인 계산을 버린다.
 *
 * φ는 스냅샷에 넣지 않는다 — 단계마다 4N 바이트라 20단계면 격자보다 무겁다.
 * 대신 **재개 지점 몇 개만 원본으로** 들고(LRU), 나머지는 RLE 재질만 남긴다.
 * φ를 재질에서 다시 만들 수 없다는 점이 핵심이다: 봉인이 있는 균일 증착 뒤의 φ는
 * 부호거리장이 아니라서 redistance로 복원되지 않는다.
 */
import { createSim, newMat, newPhi, newConc, type Sim } from "../grid";
import { EMPTY } from "../materials";
import { ambient } from "../connectivity";
import { selectivityOf, stopLayersOf, removalOf, silicideOf, type Library } from "../library";
import {
  opSubstrate, opDeposit, opEtch, opPRCoat, opExpose, opDevelop,
  opStrip, opCMP, opImplant, opAnneal, annealPlan, opOxidize, opSilicide,
  dopantFollowsMaterial,
  solveCurrent, terminalCurrent, deadEndTerminals, conductingMask, currentDensity,
  electrodeCells, DEFAULT_KNOBS,
  type CurrentResult, type ElectrodeReach,
} from "../ops";
import { NODE_SPEC_BY_TYPE } from "../project/nodes";
import { chainTo, indexGraph, type GraphIndex } from "../project/graph";
import { libraryOf } from "../project/serialize";
import { unpackMask, nmPerVoxelOf, type Project, type RecipeNode } from "../project/types";
import { rleEncode, rleDecode, rleBytes, type RLE } from "./snapshot";
import { t } from "../../i18n";

/** 한 단계의 결과. 화면이 스크럽할 때 읽는 것. */
export interface Frame {
  nodeId: string;
  /** 노드 종류의 표시 이름 + 핵심 파라미터. */
  label: string;
  /** 이 단계가 무슨 일을 했는지 한 줄. */
  note: string;
  ms: number;
  signature: string;
  /** RLE로 압축한 재질 배열. */
  mat: RLE;
  /**
   * 봉인된 보이드 마스크, 역시 RLE.
   *
   * 통계를 낼 때 이미 flood fill을 한 번 돌았는데, 화면이 보이드를 보여 달라고
   * 하면 `voidsOf`가 **같은 것을 또** 돌았다. 단계당 124ms — 식각 한 단계의
   * 27%가 같은 답을 두 번 구하는 데 갔다. 보이드는 대개 작아서 RLE로 몇 KB다.
   */
  voids: RLE;
  /** 도핑 필드. 안 바뀐 단계는 이전 것과 같은 배열을 가리킨다. */
  conc: Float32Array[];
  /** 이 단계에서 도핑이 바뀌었는가. */
  concChanged: boolean;
  /**
   * 재질별 셀 수와 봉인 보이드 수.
   *
   * 진단과 범례가 이걸 읽는다. 프레임을 만들 때 한 번 재 두면 이후로는 공짜다 —
   * 사용자가 진단 패널을 열 때마다 92만 격자를 다시 훑을 이유가 없다.
   */
  counts: Record<number, number>;
  voidCount: number;
  /**
   * 격자 꼭대기 층(z = nz-1)을 채우고 있는 셀 수.
   *
   * 0이 아니면 구조가 천장에 닿은 것이다. 그러면 바깥(ambient)으로 나가는 길이
   * 막혀 **이후 증착·산화가 조용히 아무 일도 하지 않는다** — 봉인 판정이
   * 모든 빈 칸을 "시작 전부터 갇힘"으로 보기 때문이다. 물리적으로는 맞지만
   * 사용자에게는 원인 모를 정지로 보이므로 진단이 짚어 준다.
   */
  topOccupied: number;
  /**
   * 이 단계가 실제로 바꾼 셀 수.
   *
   * `mutated`가 따로 있는 이유: 노광(PR→노광PR)이나 산화(Si→SiO2)는 빈 칸이
   * 되지도 채워지지도 않고 **재질만** 바뀐다. 그걸 안 세면 "아무 일도 안 한
   * 단계"로 잘못 진단해 진짜 경고를 묻는다.
   */
  changed: { added: number; removed: number; mutated: number };
  /** 컬럼별로 이 단계가 더한 두께. 증착의 실측 커버리지를 여기서 낸다. */
  addedPerColumn?: { top: number; min: number; median: number };
  /**
   * 이번 주입이 PR에 앉힌 몫 (0~1).
   *
   * PR이 이온을 막는 것이 마스크의 원리다. 그런데 화면에서는 그게 "주입은
   * 됐다는데 PR을 벗기니 아무것도 없다"로만 보인다 — 물리는 맞고 말해 주지
   * 않는 것이 문제라, 진단이 이 값을 읽어 짚어 준다.
   */
  implantInResist?: number;
}

export interface RunOptions {
  /** 여기까지만 계산한다 (0-기반, 포함). 생략하면 끝까지. */
  upTo?: number;
  /** 노드 하나가 끝날 때마다 부른다. */
  onFrame?: (frame: Frame, index: number, total: number) => void;
  /** true를 돌려주면 그 자리에서 멈춘다. */
  cancelled?: () => boolean;
}

/* ------------------------------------------------------------------ 측정 */

/** 레시피가 놓은 전극 하나와, 그것이 이 단계의 구조에서 실제로 닿은 칸. */
export interface ElectrodeSpec {
  nodeId: string;
  name: string;
  volts: number;
  reach: ElectrodeReach;
  /** 비어 있으면 마스크 아래에 닿을 것이 없다는 뜻이다. 화면이 그걸 짚어야 한다. */
  cells: Int32Array;
}

/** 스윕 한 점. 모든 전극의 전류를 같이 담는다 — 합이 0에 가까운지가 검산이다. */
export interface MeasurePoint {
  volts: number;
  /** 전극 노드 id → 그 전극에서 빠져나가는 전류. 열린 단자는 0이다. */
  currents: Record<string, number>;
  /**
   * 전극 노드 id → 그 전극의 전위.
   *
   * 강제한 단자는 건 값 그대로이고, **열린 단자는 풀린 값**이다 — 그쪽이
   * 이 필드를 둔 이유다.
   */
  potentials: Record<string, number>;
  converged: boolean;
  /**
   * 단자 전류의 합이 0에서 얼마나 먼가 — 가장 큰 단자 전류에 대한 비.
   *
   * 흘러 들어간 만큼 나와야 한다(키르히호프). 0이 아니면 그만큼이 어디에도
   * 도착하지 않은 것이고, 그건 물리가 아니라 **덜 수렴한 잔차**다. 실측으로
   * MOSFET 예제는 0.3%인데 MOS 커패시터(참값이 정확히 0인 구조)에서는 100%가
   * 나왔다 — 즉 이 값이 크면 그 측정은 통째로 못 믿는다.
   *
   * 푸는 데 든 것에 비하면 재는 값은 공짜다. 화면이 이걸 보고 사용자에게
   * "믿지 마세요"라고 말할 수 있어야 한다.
   */
  imbalance: number;
  ms: number;
}

/** 전극 둘이 같은 칸을 나눠 가진 것. 그런 배치는 잴 수 없다. */
export interface ElectrodeOverlap {
  a: string;
  b: string;
  cells: number;
}

export interface MeasureRequest {
  leaf: string;
  /** 이 단계의 구조에서 잰다 (0-기반, 포함). */
  upTo: number;
  /**
   * 전압을 훑을 전극 노드 id. 없으면 레시피에 적힌 전압 그대로 한 점만 푼다.
   * 그 한 점이 곧 단면 전압 그림이 된다.
   */
  sweepId?: string;
  from?: number;
  to?: number;
  points?: number;
  /**
   * 전극별 전압 덮어쓰기 (노드 id → V).
   *
   * 레시피를 안 고치고 그 자리에서 조건을 바꾼다. 예전에는 OUT을 1.8V로
   * 놓고 보려면 레시피의 전극 노드까지 찾아 들어가야 했고, 그러면 "지금
   * 무슨 조건을 보고 있나"가 화면 두 곳에 흩어졌다.
   */
  bias?: Record<string, number>;
  /**
   * 전압을 **강제하지 않고 전위를 재기만** 할 전극들.
   *
   * 인버터 출력처럼 "그래서 여기가 몇 볼트가 되나"가 답인 단자가 있다. 그걸
   * 전압원으로 물리면 답을 미리 정해 놓고 재는 꼴이라 전달 곡선이 안 나온다.
   * 열어 두면 솔버가 그 전위를 풀고, 단자 전류는 0이다(붙은 전원이 없다).
   */
  open?: string[];
  iters?: number;
  sweeps?: number;
}

export interface MeasureResult {
  step: number;
  electrodes: ElectrodeSpec[];
  points: MeasurePoint[];
  /** 마지막으로 푼 점의 결과. 단면 색칠이 읽는다. */
  field: CurrentResult;
  /**
   * 마지막 점의 전류밀도 |J|와 그 최대값.
   *
   * 실행기가 만들어 준다 — 화면 쪽에서 만들려면 Sim이 필요한데, 그것 하나
   * 때문에 격자를 밖으로 내보내는 것은 값이 안 맞는 거래다.
   */
  J: Float32Array;
  jPeak: number;
  /**
   * 전극별로 **실제로 통하는** 칸 수 (σ > 0).
   *
   * `cells.length`와 다르다. 탐침은 마스크가 덮은 컬럼의 맨 위 고체를 집는데,
   * 그게 산화막일 수도 있다. 그러면 칸은 잡히지만 전류는 지나갈 수 없다 —
   * 화면에서는 "안 흐른다"와 "안 닿았다"가 구별되지 않는 채로 0이 뜬다.
   */
  live: Record<string, number>;
  /** 전극끼리 칸을 나눠 가진 쌍. 비어 있어야 정상이다. */
  overlap: ElectrodeOverlap[];
  ms: number;
}

export class Cancelled extends Error {
  constructor() {
    super(t("계산이 취소되었습니다"));
    this.name = "Cancelled";
  }
}

/**
 * 어느 단계에서 무엇이 잘못됐는가.
 *
 * 실행기가 던지는 말은 노드 **id**를 짚는다 — "노드 'n7'이 모르는 식각액을
 * 씁니다". 사용자는 id를 모른다. 화면이 "7단계 식각"이라고 바꿔 말하고 그
 * 자리로 데려가려면 단계 번호가 필요하고, 그건 실행기만 안다.
 *
 * 라이브러리를 고친 프로젝트를 다른 사람이 열 때 실제로 나는 오류다.
 */
export class StepError extends Error {
  constructor(
    readonly step: number,
    readonly nodeId: string,
    readonly label: string,
    message: string,
  ) {
    super(message);
    this.name = "StepError";
  }
}

/**
 * 재개 지점 — 여기서부터는 앞을 다시 안 돌아도 된다.
 *
 * 재질과 도핑은 프레임이 이미 들고 있으므로(RLE와 공유 배열) 여기서 또 복사하지
 * 않는다. 추가로 필요한 것은 φ뿐이고, **그마저도 대부분의 단계에서는 필요 없다** —
 * φ를 더럽힌 채 끝난 단계는 다음 증착이 어차피 다시 만들기 때문이다.
 *
 * φ를 지켜야 하는 단계는 균일 증착처럼 φ를 유효한 채로 남기는 것들뿐이고,
 * 그건 재질에서 복원할 수 없다(봉인이 있으면 부호거리장이 아니게 된다).
 * 그래서 재개 지점은 거의 공짜이고, 모든 단계에 하나씩 남길 수 있다.
 */
interface Resume {
  signature: string;
  /** phiDirty가 false일 때만 채워진다. */
  phi?: Float32Array;
  phiDirty: boolean;
}

/** 32비트 FNV-1a. 두 시드로 두 번 돌려 64비트를 만든다 (아래 signatureOf). */
function hashString(s: string, seed = 0x811c9dc5): number {
  let h = seed >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i) & 0xff;
    h = Math.imul(h, 0x01000193);
    h ^= s.charCodeAt(i) >>> 8;
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export class Executor {
  private project: Project;
  private lib: Library;
  private sim: Sim;
  private graph: GraphIndex;
  /** 서명 → 재개 지점. φ를 든 것만 개수를 제한한다. */
  private resumes = new Map<string, Resume>();
  /** φ 원본을 들고 있는 재개 지점의 서명. 오래된 것부터 버린다. */
  private phiHolders: string[] = [];
  private maxPhiHolders = 4;
  /** 서명 → 프레임. 화면 스크럽이 여기서 읽는다. Map은 넣은 순서를 지키므로 앞이 오래된 것이다. */
  private frames = new Map<string, Frame>();
  /**
   * 프레임 캐시 예산.
   *
   * 이게 없으면 캐시가 **끝없이 자란다.** 노브를 한 번 만질 때마다 서명이
   * 달라지고 그 값의 프레임이 통째로 새로 쌓이는데, 예전에는 버리는 곳이
   * 없었다 — 식각 시간 하나를 서른 번 만지면 56MB에서 814MB가 됐다. 슬라이더를
   * 잠깐 훑는 것만으로 탭이 죽는다.
   *
   * 버려도 정확성에는 영향이 없다. 캐시가 없으면 그 단계를 다시 돌 뿐이다.
   * 예산은 무거운 예제 한 벌(allops 77MB)에 여유를 얹은 값이다.
   */
  private maxCacheBytes: number;
  /** 지금 돌고 있는 갈래의 서명. 이건 방금 만들었거나 곧 쓸 것이라 안 버린다. */
  private activeSigs = new Set<string>();
  /** 펼친 마스크. 열쇠에 비트 해시가 들어가므로 다시 그리면 저절로 갈린다. */
  private maskCache = new Map<string, Uint8Array>();
  /** 이 갈래에서 주입이 한 번이라도 있었는가. 없으면 산화가 어닐을 건너뛴다. */
  private doped = false;
  /** 방금 돈 주입이 PR에 앉힌 몫. 프레임에 실어 진단으로 넘긴다. */
  private lastImplantInResist = 0;
  /**
   * 실행기가 매 단계 쓰는 N바이트 버퍼들.
   *
   * 코어의 스크래치(Sim.S)는 연산자가 쓰는 중이라 빌릴 수 없다. 단계마다
   * `new Uint8Array(N)`을 세 개씩 잡아 버리면 격자가 클 때 그것만으로 GC가 돈다.
   */
  private bufs = new Map<string, Uint8Array>();

  private buf(name: string): Uint8Array {
    let b = this.bufs.get(name);
    if (!b || b.length !== this.sim.N) {
      b = new Uint8Array(this.sim.N);
      this.bufs.set(name, b);
    }
    return b;
  }

  constructor(project: Project, opts: { maxCacheBytes?: number } = {}) {
    // 기본값은 무거운 예제 한 벌(allops 77MB)에 여유를 얹은 값이다. 테스트는
    // 작은 값을 넣어 실제로 버려지는지 본다.
    this.maxCacheBytes = opts.maxCacheBytes ?? 128 * 1024 * 1024;
    this.project = project;
    this.lib = libraryOf(project);
    this.sim = createSim(project.grid.nx, project.grid.ny, project.grid.nz, this.lib);
    this.graph = indexGraph(project);
  }

  /** 그래프만 바뀌었을 때 — 격자와 라이브러리가 같으면 캐시를 살린다. */
  update(project: Project): void {
    const sameGrid =
      project.grid.nx === this.project.grid.nx &&
      project.grid.ny === this.project.grid.ny &&
      project.grid.nz === this.project.grid.nz;
    const lib = libraryOf(project);
    this.project = project;
    this.graph = indexGraph(project);
    if (!sameGrid || lib !== this.lib) {
      this.lib = lib;
      this.sim = createSim(project.grid.nx, project.grid.ny, project.grid.nz, lib);
      this.resumes.clear();
      this.phiHolders = [];
      this.frames.clear();
      // 마스크는 격자 크기에 맞춰 늘려 둔 것이라 격자가 바뀌면 남의 것이 된다.
      this.maskCache.clear();
    }
  }

  /** 복셀 한 변의 물리 크기 [nm]. 어닐이 확산 길이를 풀 때 쓴다. */
  get nmPerVoxel(): number {
    return nmPerVoxelOf(this.project);
  }

  get grid() {
    return { nx: this.sim.NX, ny: this.sim.NY, nz: this.sim.NZ, n: this.sim.N };
  }

  get library() {
    return this.lib;
  }

  /** 테스트가 "같은 답을 두 번 구하지 않는다"를 확인하는 창. */
  get floodCount(): number {
    return this.sim.floodCount;
  }

  /** 캐시가 들고 있는 대략적인 바이트 수. 화면에 예산을 보여주기 위한 것. */
  cacheBytes(): number {
    let b = 0;
    for (const f of this.frames.values()) b += rleBytes(f.mat) + rleBytes(f.voids);
    const seen = new Set<Float32Array>();
    for (const f of this.frames.values())
      for (const c of f.conc) if (!seen.has(c)) { seen.add(c); b += c.byteLength; }
    for (const r of this.resumes.values()) b += r.phi?.byteLength ?? 0;
    return b;
  }

  /** 프레임의 재질 배열을 편다. 호출자가 버퍼를 재사용할 수 있게 out을 받는다. */
  materialOf(f: Frame, out?: Uint8Array): Uint8Array {
    return rleDecode(f.mat, this.sim.N, out);
  }

  /**
   * 봉인된 보이드 마스크.
   *
   * 프레임을 만들 때 이미 구해 둔 것을 편다. 예전에는 여기서 재질을 다시 풀고
   * flood fill을 다시 돌았는데, 통계가 방금 같은 답을 냈다는 것을 몰라서였다.
   */
  voidsOf(f: Frame, out?: Uint8Array): Uint8Array {
    return rleDecode(f.voids, this.sim.N, out);
  }

  /**
   * leaf까지의 경로를 실행한다. upTo가 있으면 거기까지만.
   * 이미 계산된 앞부분은 서명이 같으면 다시 안 돈다.
   */
  run(leafId: string, opt: RunOptions = {}): Frame[] {
    const chain = chainTo(this.project, leafId, this.graph).filter(
      (n) => !NODE_SPEC_BY_TYPE[n.type]?.asset,
    );
    const last = opt.upTo === undefined ? chain.length - 1 : Math.min(opt.upTo, chain.length - 1);
    if (last < 0) return [];

    // 1) 서명을 먼저 전부 계산한다 — 계산 없이 문자열 해시만 하므로 싸다.
    const sigs: string[] = [];
    let parent = "root";
    for (const n of chain) {
      parent = this.signatureOf(parent, n);
      sigs.push(parent);
    }

    // 2) 재개할 수 있는 가장 깊은 지점을 찾는다. 프레임과 재개 지점이 둘 다
    //    있어야 한다 — 프레임이 재질·도핑을, 재개 지점이 φ를 준다.
    let startAt = 0;
    let resume: Resume | undefined;
    for (let i = last; i >= 0; i--) {
      const r = this.resumes.get(sigs[i]);
      if (r && this.frames.has(sigs[i])) { resume = r; startAt = i + 1; break; }
    }

    // 3) 상태를 준비한다.
    const s = this.sim;
    let mat: Uint8Array, phi: Float32Array, conc: Float32Array[];
    if (resume) {
      const f = this.frames.get(resume.signature)!;
      mat = this.materialOf(f);
      conc = f.conc.map((c) => c.slice());
      phi = resume.phi ? resume.phi.slice() : newPhi(s);
      s.phiDirty = resume.phiDirty;
      s.concDirty = false;
      if (resume.phi) this.touchPhi(resume.signature);
    } else {
      mat = newMat(s);
      phi = newPhi(s);
      conc = newConc(s);
      s.phiDirty = false;
      s.concDirty = false;
    }

    this.activeSigs = new Set(sigs);

    const out: Frame[] = [];
    for (let i = 0; i < startAt; i++) {
      const f = this.frames.get(sigs[i]);
      // 다시 넣어 맨 뒤로 보낸다 — 지금 보고 있는 갈래가 가장 최근이 되어야
      // 버릴 때 예전 노브 값의 프레임부터 나간다.
      if (f) { this.frames.delete(sigs[i]); this.frames.set(sigs[i], f); out.push(f); }
    }

    for (let i = startAt; i <= last; i++) {
      if (opt.cancelled?.()) throw new Cancelled();
      const node = chain[i];
      const cached = this.frames.get(sigs[i]);
      // 이 단계가 무엇을 바꿨는지 재려면 직전 상태가 필요하다. 캐시가 있으면
      // 다시 계산할 일이 없으므로 그때는 뜨지 않는다.
      let before: Uint8Array | null = null;
      if (!cached) {
        before = this.buf("before");
        before.set(mat);
      }
      const t0 = Date.now();
      this.lastImplantInResist = 0;
      let note: string;
      try {
        note = this.apply(node, mat, phi, conc);
      } catch (e) {
        // 어느 단계인지는 여기서만 안다. 화면이 그 자리로 데려갈 수 있게 싣는다.
        if (e instanceof Cancelled) throw e;
        throw new StepError(i, node.id, this.labelOf(node), (e as Error).message);
      }
      // 재질이 없어진 칸의 도펀트도 같이 내보낸다. 연산자마다 넣으면 하나
      // 빠뜨렸을 때 조용히 틀리므로, 모든 단계가 지나는 이 한 자리에서 한다.
      dopantFollowsMaterial(s, mat, conc);
      const ms = Date.now() - t0;

      const concChanged = s.concDirty;
      const prev = out[out.length - 1];
      const stats = cached ? null : this.frameStats(mat, before);
      const frame: Frame = cached ?? {
        nodeId: node.id,
        label: this.labelOf(node),
        note,
        ms,
        signature: sigs[i],
        mat: rleEncode(mat),
        // 도핑이 안 바뀐 단계는 이전 배열을 그대로 가리킨다 — 3×4N을 아낀다.
        conc: concChanged || !prev ? conc.map((c) => c.slice()) : prev.conc,
        concChanged,
        ...stats!,
        ...(node.type === "implant" ? { implantInResist: this.lastImplantInResist } : {}),
      };
      s.concDirty = false;
      this.frames.delete(sigs[i]);
      this.frames.set(sigs[i], frame);
      this.evict();
      out.push(frame);
      opt.onFrame?.(frame, i, last + 1);

      // 단계마다 재개 지점을 남긴다. φ를 지켜야 하는 단계에서만 실제로 메모리를 쓴다.
      this.remember(sigs[i], phi, s.phiDirty);
    }
    return out;
  }

  /* ------------------------------------------------------------------ 내부 */

  /** 프레임에 붙일 통계. 한 단계에 한 번만 돈다. */
  private frameStats(mat: Uint8Array, before: Uint8Array | null) {
    const s = this.sim;
    const counts: Record<number, number> = {};
    for (let i = 0; i < s.N; i++) counts[mat[i]] = (counts[mat[i]] ?? 0) + 1;

    // flood fill은 단계당 **한 번**이다. 여기서 낸 마스크를 프레임에 실어 두면
    // 화면이 보이드를 그릴 때 다시 돌 이유가 없다.
    const reach = ambient(s, mat, this.buf("reach"));
    const voidMask = this.buf("voidMask");
    let voidCount = 0;
    for (let i = 0; i < s.N; i++) {
      const v = mat[i] === EMPTY && !reach[i] ? 1 : 0;
      voidMask[i] = v;
      voidCount += v;
    }
    const voids = rleEncode(voidMask);

    let topOccupied = 0;
    const topBase = s.NX * s.NY * (s.NZ - 1);
    for (let k = 0; k < s.NX * s.NY; k++) if (mat[topBase + k] !== EMPTY) topOccupied++;

    let added = 0, removed = 0, mutated = 0;
    const perCol: number[] = [];
    if (before) {
      const col = new Int32Array(s.NX * s.NY);
      for (let i = 0; i < s.N; i++) {
        if (before[i] === mat[i]) continue;
        const was = before[i] !== EMPTY, now = mat[i] !== EMPTY;
        if (was === now) { mutated++; continue; }
        const k = (i % s.NX) + s.NX * (((i / s.NX) | 0) % s.NY);
        if (now) { added++; col[k]++; } else { removed++; col[k]--; }
      }
      for (let k = 0; k < col.length; k++) if (col[k] > 0) perCol.push(col[k]);
    }

    let addedPerColumn: Frame["addedPerColumn"];
    if (perCol.length > 0) {
      perCol.sort((a, b) => a - b);
      addedPerColumn = {
        top: perCol[perCol.length - 1],
        min: perCol[0],
        median: perCol[perCol.length >> 1],
      };
    }
    return {
      counts, voids, voidCount, topOccupied,
      changed: { added, removed, mutated }, addedPerColumn,
    };
  }

  /**
   * 예산을 넘으면 오래 안 쓴 프레임부터 버린다.
   *
   * 지금 갈래의 것은 건드리지 않는다. 방금 만든 것을 곧바로 버리면 다음 단계가
   * 다시 만들고 또 버리는 헛돌기가 된다 — 격자가 커서 갈래 하나가 예산을
   * 통째로 넘길 때 그렇게 된다. 그럴 때는 예산을 넘긴 채로 두는 것이 맞다.
   */
  private evict() {
    /*
     * 예전에는 프레임을 하나 지울 때마다 `cacheBytes()`를 다시 셌다. 그건 캐시에
     * 든 프레임 전부를 훑고 도핑 배열을 Set에 모으는 일이라, 지울 것이 많을수록
     * 제곱으로 비싸진다. 한 번 세고 지운 만큼 빼면 같은 답이다.
     */
    let bytes = this.cacheBytes();
    if (bytes <= this.maxCacheBytes) return;
    // 도핑 배열은 프레임끼리 공유하므로, 마지막 주인이 나갈 때만 실제로 줄어든다.
    const users = new Map<Float32Array, number>();
    for (const f of this.frames.values())
      for (const c of new Set(f.conc)) users.set(c, (users.get(c) ?? 0) + 1);
    for (const sig of [...this.frames.keys()]) {
      if (this.activeSigs.has(sig)) continue;
      const f = this.frames.get(sig)!;
      bytes -= rleBytes(f.mat) + rleBytes(f.voids);
      for (const c of new Set(f.conc)) {
        const left = (users.get(c) ?? 1) - 1;
        users.set(c, left);
        if (left === 0) bytes -= c.byteLength;
      }
      this.frames.delete(sig);
      // 프레임이 없으면 그 지점에서 재개할 수도 없다. 짝을 같이 버린다 —
      // 안 그러면 노브를 오래 훑는 동안 재개 지점만 수만 개가 남는다.
      this.resumes.delete(sig);
      this.phiHolders = this.phiHolders.filter((x) => x !== sig);
      if (bytes <= this.maxCacheBytes) return;
    }
  }

  private touchPhi(sig: string) {
    const i = this.phiHolders.indexOf(sig);
    if (i > 0) { this.phiHolders.splice(i, 1); this.phiHolders.unshift(sig); }
  }

  private remember(sig: string, phi: Float32Array, phiDirty: boolean) {
    if (phiDirty) {
      // φ는 다음 증착이 다시 만든다 — 복사할 이유가 없다.
      this.resumes.set(sig, { signature: sig, phiDirty: true });
      return;
    }
    this.resumes.set(sig, { signature: sig, phi: phi.slice(), phiDirty: false });
    this.phiHolders = [sig, ...this.phiHolders.filter((x) => x !== sig)];
    // φ 사본이 너무 쌓이면 오래된 재개 지점을 통째로 버린다. 버려도 정확성에는
    // 영향이 없고, 그 지점에서 재개를 못 해 앞에서부터 다시 돌 뿐이다.
    while (this.phiHolders.length > this.maxPhiHolders) {
      const drop = this.phiHolders.pop()!;
      this.resumes.delete(drop);
    }
  }

  /**
   * 노드 결과를 결정하는 모든 것을 한 문자열로.
   * 마스크는 id만으로 부족하다 — 사용자가 마스크를 다시 그리면 내용이 바뀐다.
   */
  private signatureOf(parent: string, n: RecipeNode): string {
    const maskId = this.graph.maskOf[n.id];
    let maskPart = "";
    if (maskId) {
      const mn = this.graph.byId[maskId];
      const aid = mn?.params.maskId as string | undefined;
      const asset = this.project.masks.find((m) => m.id === aid);
      maskPart = asset ? `${asset.id}:${asset.w}x${asset.h}:${hashString(asset.bits)}` : "none";
    }
    const keys = Object.keys(n.params).sort();
    const params = keys.map((k) => `${k}=${String(n.params[k])}`).join(",");
    const text = `${parent}|${n.type}|${params}|${maskPart}`;
    /*
     * 64비트로 잇는다.
     *
     * 서명이 같으면 **다시 계산하지 않는다.** 그러니 충돌은 오류가 아니라
     * 조용한 오답이다 — 다른 노브 값의 프레임이 그대로 화면에 뜨고, 사용자는
     * 자기가 방금 돌린 값을 보고 있다고 믿는다. 노브를 훑는 동안 서명이
     * 수백 개씩 생기므로 32비트에서는 생일 문제가 무시할 만하지 않다.
     * 시드를 바꿔 한 번 더 도는 비용은 문자열 길이만큼이고 단계당 한 번이다.
     */
    const a = hashString(text).toString(16);
    const b = hashString(text, 0x27220a95).toString(16);
    return `${a}${b}`;
  }

  private labelOf(n: RecipeNode): string {
    const spec = NODE_SPEC_BY_TYPE[n.type];
    if (!spec) return n.type;
    const first = spec.params[0];
    const v = first ? n.params[first.key] : undefined;
    return v === undefined || v === "" ? spec.label : `${spec.label} · ${String(v)}`;
  }

  /**
   * 마스크 입력을 (nx*ny) 배열로. 연결이 없으면 전면 개방.
   *
   * 편 결과를 기억해 둔다 — 같은 마스크가 단계마다 base64 디코드와 비트 풀기를
   * 다시 거칠 이유가 없다. 열쇠에 비트 해시가 들어가므로 사용자가 마스크를
   * 다시 그리면 저절로 다른 항목이 된다.
   */
  private maskFor(n: RecipeNode): Uint8Array {
    const s = this.sim;
    const maskNodeId = this.graph.maskOf[n.id];
    const full = () => new Uint8Array(s.NX * s.NY).fill(1);
    if (!maskNodeId) return full();
    const mn = this.graph.byId[maskNodeId];
    const asset = this.project.masks.find((m) => m.id === mn?.params.maskId);
    if (!asset) return full();
    const key = `${asset.id}:${asset.w}x${asset.h}:${hashString(asset.bits)}:${s.NX}x${s.NY}`;
    const hit = this.maskCache.get(key);
    if (hit) return hit;
    const out = this.buildMask(asset);
    // 몇 장 넘게 들고 있을 이유가 없다 — 한 레시피가 쓰는 마스크는 손에 꼽는다.
    if (this.maskCache.size > 12) this.maskCache.clear();
    this.maskCache.set(key, out);
    return out;
  }

  private buildMask(asset: { w: number; h: number; bits: string; id: string; name: string }): Uint8Array {
    const s = this.sim;
    const px = unpackMask(asset);
    if (asset.w === s.NX && asset.h === s.NY) return px;
    // 격자와 크기가 다르면 최근접 이웃으로 늘린다. 마스크를 다시 그리게 하는 것보다
    // 격자 프리셋을 바꿔도 레시피가 계속 도는 편이 낫다.
    const out = new Uint8Array(s.NX * s.NY);
    for (let y = 0; y < s.NY; y++)
      for (let x = 0; x < s.NX; x++) {
        const sx = Math.min(asset.w - 1, Math.floor((x * asset.w) / s.NX));
        const sy = Math.min(asset.h - 1, Math.floor((y * asset.h) / s.NY));
        out[x + s.NX * y] = px[sx + asset.w * sy];
      }
    return out;
  }

  /**
   * 이 단계가 **어디에 작용하는가.**
   *
   * 결과가 보이는 단계는 변경분 토글이 이미 말해 준다 — 무엇이 늘고 줄고
   * 바뀌었는지. 그런데 그걸로 안 되는 것이 둘 있다:
   *
   *  · **마스크.** 마스크를 보려면 디자이너를 열어야 하는데 거기서는 2D
   *    비트맵이라 3D 구조와 이어지지 않는다. "게이트 마스크가 이 핀들 어디를
   *    가로지르나"를 머릿속에서 겹쳐야 한다.
   *  · **전극.** 구조를 하나도 안 바꾸므로 변경분에 아무것도 안 뜬다. 잡은
   *    칸 수는 측정 탭이 말해 주지만 그게 어디인지는 어디에도 안 나온다.
   *
   * 전극이면 **실제로 잡은 칸**을 준다 — 마스크보다 정확하다. 마스크는 컬럼을
   * 고를 뿐이고, 탐침이 그 컬럼에서 무엇에 닿았는지는 구조가 정한다.
   */
  footprintAt(
    leafId: string,
    step: number,
    mat: Uint8Array,
  ): { kind: "mask" | "cells"; mask?: Uint8Array; cells?: Uint8Array } | null {
    const chain = chainTo(this.project, leafId, this.graph).filter(
      (n) => !NODE_SPEC_BY_TYPE[n.type]?.asset,
    );
    const n = chain[Math.min(step, chain.length - 1)];
    if (!n) return null;

    if (n.type === "electrode") {
      const reach = String(n.params.reach ?? "metal") as ElectrodeReach;
      const cells = electrodeCells(this.sim, mat, this.maskFor(n), reach);
      const flag = new Uint8Array(this.sim.N);
      for (let t = 0; t < cells.length; t++) flag[cells[t]] = 1;
      return { kind: "cells", cells: flag };
    }

    // 마스크 입력이 없는 노드는 보여 줄 것이 없다. `maskFor`는 연결이 없으면
    // 전면 개방을 돌려주는데, 그걸 그리면 웨이퍼 전체가 칠해져 뜻이 없다.
    if (!NODE_SPEC_BY_TYPE[n.type]?.wantsMask || !this.graph.maskOf[n.id]) return null;
    return { kind: "mask", mask: this.maskFor(n) };
  }

  /**
   * 이 갈래에서 upTo 단계까지 놓인 전극들.
   *
   * 전극이 닿는 칸은 **그 단계의 구조**가 정한다 — 같은 노드라도 나중 단계에서
   * 위에 금속을 덮으면 탐침이 닿는 곳이 달라진다. 그래서 mat을 받아야 한다.
   */
  electrodesAt(leafId: string, upTo: number, mat: Uint8Array): ElectrodeSpec[] {
    const chain = chainTo(this.project, leafId, this.graph).filter(
      (n) => !NODE_SPEC_BY_TYPE[n.type]?.asset,
    );
    const last = Math.min(upTo, chain.length - 1);
    const out: ElectrodeSpec[] = [];
    for (let i = 0; i <= last; i++) {
      const n = chain[i];
      if (n.type !== "electrode") continue;
      const reach = String(n.params.reach ?? "metal") as ElectrodeReach;
      out.push({
        nodeId: n.id,
        name: String(n.params.name ?? t("전극")),
        volts: Number(n.params.volts ?? 0),
        reach,
        cells: electrodeCells(this.sim, mat, this.maskFor(n), reach),
      });
    }
    return out;
  }

  /**
   * 전류를 푼다. 스윕이면 여러 점을, 아니면 한 점을.
   *
   * 점 사이에 전위를 물려준다 — 전압을 조금 옮긴 다음 점은 앞 해가 이미 거의
   * 답이라 훨씬 적은 스윕으로 끝난다. 첫 점만 제값을 치른다.
   */
  measure(
    req: MeasureRequest,
    opt: { onPoint?: (i: number, total: number, p: MeasurePoint) => void; cancelled?: () => boolean } = {},
  ): MeasureResult {
    const t0 = Date.now();
    const frames = this.run(req.leaf, { upTo: req.upTo, cancelled: opt.cancelled });
    if (!frames.length) throw new Error(t("계산된 단계가 없습니다"));
    const f = frames[frames.length - 1];
    const step = frames.length - 1;
    const mat = this.materialOf(f);
    const conc = f.conc;
    const els = this.electrodesAt(req.leaf, step, mat);
    if (els.length < 2)
      throw new Error(
        t("전극이 {0}개입니다. 전류가 흐르려면 최소 둘이 필요합니다 — 레시피에 전극 노드를 더하세요", els.length),
      );

    /*
     * 전극끼리 칸이 겹치는지 먼저 본다.
     *
     * 겹치면 솔버가 나중 전극의 전압으로 앞의 것을 덮어써, 두 단자가 같은
     * 전위에 묶인다. 실측으로 한 금속 덩어리에 탐침 둘을 놓았더니 두 전류가
     * 크기도 **부호도** 같게 나왔다 — 단자 전류는 부호가 반대여야 하므로
     * 그 자체로 말이 안 되는 값이다. 푸는 것을 막지는 않는다(구조를 고치는
     * 중일 수 있다). 대신 결과에 실어 화면이 짚게 한다.
     */
    const owner = new Map<number, string>();
    const pairs = new Map<string, ElectrodeOverlap>();
    for (const e of els)
      for (let t = 0; t < e.cells.length; t++) {
        const c = e.cells[t];
        const prev = owner.get(c);
        if (prev === undefined) { owner.set(c, e.nodeId); continue; }
        if (prev === e.nodeId) continue;
        const key = prev < e.nodeId ? `${prev}|${e.nodeId}` : `${e.nodeId}|${prev}`;
        const hit = pairs.get(key);
        if (hit) hit.cells++;
        else pairs.set(key, { a: prev, b: e.nodeId, cells: 1 });
      }
    const overlap = [...pairs.values()];

    const openSet = new Set(req.open ?? []);
    if (req.sweepId && openSet.has(req.sweepId))
      throw new Error(t("훑을 전극은 열어 둘 수 없습니다 — 훑는다는 것이 곧 전압을 거는 것입니다"));
    if (els.length - openSet.size < 2)
      throw new Error(
        t("전압을 건 전극이 {0}개입니다. 전류가 흐르려면 최소 둘에 전압을 걸어야 합니다 — 열어 둔 것을 하나 닫으세요", els.length - openSet.size),
      );

    const npt = Math.max(1, Math.min(41, req.points ?? 1));
    const sweeping = req.sweepId !== undefined && npt > 1;
    const from = req.from ?? 0;
    const to = req.to ?? 0;
    const points: MeasurePoint[] = [];
    /** 이번 스윕이 쓰는 안쪽 스윕 수. 모자라면 한 번 올리고 그 뒤로는 그대로 쓴다. */
    let budget = 150;
    let seed: Float32Array | undefined;
    let field: CurrentResult | undefined;

    for (let k = 0; k < npt; k++) {
      if (opt.cancelled?.()) throw new Cancelled();
      const v = sweeping ? from + ((to - from) * k) / (npt - 1) : 0;
      const voltsOf = (e: ElectrodeSpec) =>
        sweeping && e.nodeId === req.sweepId ? v : req.bias?.[e.nodeId] ?? e.volts;
      // 열어 둔 것은 전압원으로 안 물린다 — 솔버가 그 전위를 풀게 둔다.
      const live = els
        .filter((e) => !openSet.has(e.nodeId))
        .map((e) => ({ cells: e.cells, volts: voltsOf(e) }));
      const pt0 = Date.now();
      const floating = els.filter((e) => openSet.has(e.nodeId)).map((e) => e.cells);
      const solve = (sweeps: number, from?: Float32Array) =>
        solveCurrent(this.sim, mat, conc, live, DEFAULT_KNOBS, {
          iters: req.iters ?? 8,
          sweeps,
          floating,
          seedV: from,
          cancelled: opt.cancelled,
        });
      const balance = (x: CurrentResult) => {
        let sum = 0, big = 0;
        for (let q = 0; q < els.length; q++) {
          if (openSet.has(els[q].nodeId) || !els[q].cells.length) continue;
          const c = terminalCurrent(this.sim, x, els[q].cells);
          sum += c;
          if (Math.abs(c) > big) big = Math.abs(c);
        }
        return big > 0 ? Math.abs(sum) / big : 0;
      };

      /*
       * 안 맞으면 **한 번 더, 네 배로** 푼다.
       *
       * 기본 150스윕은 1.08M 격자에 맞춘 값이다. CMOS처럼 1.92M에 y로 균일하지도
       * 않은 구조는 그 예산으로 못 간다 — 열어 둔 출력이 전원 한가운데에 붙박여
       * 있고 단자 전류가 90%나 안 맞았다. 그렇다고 기본값을 올리면 쉬운 구조도
       * 같이 느려진다. 그래서 **결과를 보고** 정한다: 키르히호프가 5% 안에
       * 들어오면 거기서 끝이고, 아니면 앞 해를 씨앗으로 한 번 더 간다.
       *
       * 사용자가 sweeps를 직접 줬으면 그 뜻을 존중해 손대지 않는다.
       */
      let r = solve(req.sweeps ?? budget, seed);
      if (req.sweeps === undefined && budget < 600 && balance(r) > 0.05 && !opt.cancelled?.()) {
        // 한 점에서 모자랐으면 남은 점도 모자란다. 배운 값을 계속 쓴다 —
        // 점마다 두 번씩 풀면 스윕 하나가 271초가 된다.
        budget = 600;
        r = solve(budget, r.V);
      }
      seed = r.V;
      field = r;
      /*
       * 어디에도 안 이어진 전극은 **재기 전에** 0으로 못 박는다.
       *
       * 게이트가 그렇다 — 산화막 너머로는 갈 데가 없다. 그래도 재면 반복이
       * 남긴 찌꺼기가 닿는 면 수만큼 곱해져 큰 수가 되고, 그 가짜가 제일 큰
       * 값이 되면서 키르히호프 검산까지 통째로 망가진다(불균형 100%).
       */
      const dead = deadEndTerminals(this.sim, r.sigma, els.map((q) => q.cells));
      const currents: Record<string, number> = {};
      const potentials: Record<string, number> = {};
      for (let q = 0; q < els.length; q++) {
        const e = els[q];
        // 열린 단자에는 전원이 안 붙어 있다. 전류는 0이고, 볼 것은 전위다.
        currents[e.nodeId] =
          e.cells.length && !dead[q] && !openSet.has(e.nodeId)
            ? terminalCurrent(this.sim, r, e.cells)
            : 0;
        let sum = 0;
        for (let t = 0; t < e.cells.length; t++) sum += r.V[e.cells[t]];
        potentials[e.nodeId] = e.cells.length ? sum / e.cells.length : voltsOf(e);
      }
      let sum = 0, big = 0;
      for (const q of els) {
        const c = currents[q.nodeId];
        sum += c;
        if (Math.abs(c) > big) big = Math.abs(c);
      }
      const p: MeasurePoint = {
        volts: sweeping ? v : NaN,
        currents,
        potentials,
        converged: r.converged,
        imbalance: big > 0 ? Math.abs(sum) / big : 0,
        ms: Date.now() - pt0,
      };
      points.push(p);
      opt.onPoint?.(k, npt, p);
    }

    /*
     * 전극 둘에 안 이어진 덩어리는 지워 놓고 봉우리를 잰다.
     *
     * 거기 남은 값은 흐름이 아니라 잔차다. 안 지우면 그 잔차가 봉우리가 되고,
     * 색 눈금이 로그 여섯 자릿수라 진짜 전류가 통째로 검게 밀려난다.
     */
    const J = currentDensity(this.sim, field!);
    const flows = conductingMask(this.sim, field!.sigma, els.map((e) => e.cells));
    let jPeak = 0;
    for (let i = 0; i < J.length; i++) {
      if (!flows[i]) J[i] = 0;
      else if (J[i] > jPeak) jPeak = J[i];
    }

    // 실제로 통하는 칸을 센다. 마지막으로 푼 σ가 기준이다 — 반전층까지 든
    // 값이라 "게이트를 켜야 통하는 칸"도 제대로 세어진다.
    const live: Record<string, number> = {};
    for (const e of els) {
      let n = 0;
      for (let t = 0; t < e.cells.length; t++) if (field!.sigma[e.cells[t]] > 0) n++;
      live[e.nodeId] = n;
    }

    return {
      step, electrodes: els, points, field: field!, J, jPeak, live, overlap,
      ms: Date.now() - t0,
    };
  }

  private apply(n: RecipeNode, mat: Uint8Array, phi: Float32Array, conc: Float32Array[]): string {
    const s = this.sim;
    const lib = this.lib;
    const p = n.params;
    const num = (k: string) => Number(p[k]);
    const str = (k: string) => String(p[k]);
    const matId = (k: string) => {
      const i = lib.mat.index[str(k)];
      if (i === undefined) throw new Error(t("노드 '{0}'가 모르는 재질을 씁니다: {1}", n.id, str(k)));
      return i;
    };

    switch (n.type) {
      case "substrate": {
        opSubstrate(s, mat, phi, matId("material"), num("thickness"));
        return t("두께 {0}", num("thickness"));
      }
      case "deposit": {
        const method = lib.proc.byId.deposition[str("method")];
        const cov = num("coverage") >= 0 ? num("coverage") : (method?.coverage ?? 1);
        const r = opDeposit(s, mat, phi, matId("material"), num("thickness"), cov, method?.directionality ?? 1);
        return t("성장 {0} · 커버리지 {1} · {2}", r.n.toLocaleString(), cov, r.note);
      }
      case "etch": {
        const et = lib.proc.byId.etchant[str("etchant")];
        if (!et) throw new Error(t("노드 '{0}'가 모르는 식각액을 씁니다: {1}", n.id, str("etchant")));
        const aniso = num("anisotropy") >= 0 ? num("anisotropy") : et.anisotropy;
        // 식각액마다 속도가 다르다. 표가 baseRate로 그걸 적고 있었는데 코어가
        // 안 읽어서, 같은 10초에 BOE와 RIE가 같은 깊이를 팠다.
        const rate = et.baseRate > 0 ? et.baseRate : 1;
        const r = opEtch(s, mat, phi, selectivityOf(lib, et.id), num("seconds") * rate, aniso);
        const speed = rate === 1 ? "" : t(" · 속도 ×{0}", rate);
        return t("제거 {0} · 이방성 {1}{2} · FMM {3}%", r.removed.toLocaleString(), aniso, speed, ((r.touched / s.N) * 100).toFixed(1));
      }
      case "prCoat": {
        const nn = opPRCoat(s, mat, phi, num("thickness"), num("planarization"));
        return t("PR {0} · 평탄화 {1}", nn.toLocaleString(), num("planarization"));
      }
      case "expose": {
        const nn = opExpose(s, mat, this.maskFor(n), num("dx"), num("dy"));
        return t("노광 {0} · 오프셋 ({1}, {2})", nn.toLocaleString(), num("dx"), num("dy"));
      }
      case "develop": {
        const positive = str("tone") === "positive";
        const nn = opDevelop(s, mat, phi, positive);
        return t("{0} · 제거 {1}", positive ? "positive" : "negative", nn.toLocaleString());
      }
      case "strip": {
        return t("제거 {0}", opStrip(s, mat, phi).toLocaleString());
      }
      case "cmp": {
        const r = opCMP(
          s, mat, phi, num("amount"),
          stopLayersOf(lib, str("slurry")),
          removalOf(lib, str("slurry")),
        );
        const dish = r.dish > 0 ? t(" · 디싱 {0}", r.dish) : "";
        const ero = r.eroded > 0 ? t(" · 침식 {0}", r.eroded.toLocaleString()) : "";
        return t("절단 z{0} · 제거 {1}{2}{3}", r.cut, r.n.toLocaleString(), dish, ero);
      }
      case "implant": {
        this.doped = true;
        const sp = lib.sp.index[str("species")];
        if (sp === undefined) throw new Error(t("노드 '{0}'가 모르는 도펀트를 씁니다: {1}", n.id, str("species")));
        const into = new Float64Array(256);
        const d = opImplant(
          s, mat, conc, sp, this.maskFor(n),
          num("rp"), num("drp"), num("dose"), num("dx"), num("dy"), into,
        );
        let inResist = 0;
        for (let m = 0; m < lib.mat.count; m++) if (lib.mat.isResist[m]) inResist += into[m];
        this.lastImplantInResist = d > 0 ? inResist / d : 0;
        return t("{0} 도즈 {1} · Rp {2}", str("species"), d.toFixed(1), num("rp"));
      }
      case "anneal": {
        const tC = num("temperature"), sec = num("seconds");
        const pl = annealPlan(lib.sp, tC, sec, this.nmPerVoxel);
        opAnneal(s, mat, conc, pl.steps, pl.dt, pl.rel);
        // 학생이 볼 것은 노브 둘과 그 결과인 확산 폭이다. 스텝 수는 솔버 사정이다.
        return t("{0}°C {1}s · 확산 폭 σ {2}복셀", tC, sec, Math.sqrt(2 * pl.Dt).toFixed(1));
      }
      case "oxidize": {
        const r = opOxidize(s, mat, phi, conc, str("condition"), num("seconds"));
        // 산화는 고온이다. 그 동안 도펀트도 움직인다 — 필드 산화가 채널스톱
        // 주입을 밀어 넣는 것이 LOCOS 실습의 일부다. 도펀트가 없으면 건너뛴다.
        const ox = lib.proc.byId.oxidation[str("condition")];
        // 주입이 한 번도 없었으면 3×N을 훑어 볼 것도 없다.
        if (ox && this.doped && conc.some((f) => f.some((v) => v > 0))) {
          const pl = annealPlan(lib.sp, ox.temperature, num("seconds"), this.nmPerVoxel);
          opAnneal(s, mat, conc, pl.steps, pl.dt, pl.rel);
        }
        /*
         * 이번에 자란 양을 앞에 놓고, 이미 있던 것은 **괄호 안에** 둔다.
         *
         * 예전에는 "두께 +1.45 → 6.45"라고 적었는데, 그 6.45가 "여기 산화막이
         * 이만큼"으로 읽힌다. FinFET 레시피에서 실제로 그렇게 읽혀 정상 동작을
         * 고장으로 오해하는 일이 있었다 — 게이트 산화막은 2복셀인데 6.45가
         * 찍혔다. 그 값은 산화제가 계면까지 오면서 **지나온** 산화막이고,
         * 거기에는 STI처럼 이 단계와 상관없는 것까지 들어 있다.
         *
         * 그러니 총합으로 보이면 안 된다. 대신 "왜 이만큼밖에 안 자랐는가"의
         * 답으로 보여야 한다 — 지나온 것이 두꺼울수록 느리다(Deal-Grove).
         */
        const grew = (r.x - r.x0).toFixed(2);
        const th =
          r.x0 > 0
            ? t("이번 +{0} (이미 있던 {1}을 지나서)", grew, r.x0.toFixed(2))
            : t("두께 {0}", r.x.toFixed(2));
        return t("{0} · 소비 {1} · 성장 {2}", th, r.c.toLocaleString(), r.g.toLocaleString());
      }
      case "electrode": {
        // 구조를 하나도 안 바꾼다. 프레임은 앞 단계와 같고, 이 노드가 남기는
        // 것은 "여기에 탐침이 있다"는 사실뿐이다 — 그걸 읽는 것은 측정이다.
        const cells = electrodeCells(s, mat, this.maskFor(n), str("reach") as ElectrodeReach);
        return cells.length
          ? t("{0} · {1}V · {2}칸", str("name"), num("volts"), cells.length.toLocaleString())
          : t("{0} · 마스크 아래에 닿을 것이 없습니다", str("name"));
      }
      case "silicide": {
        const rec = silicideOf(lib, str("recipe"));
        const r = opSilicide(s, mat, phi, num("thickness"), rec.siFraction, rec);
        return t("반도체 {0} + 금속 {1}", r.si.toLocaleString(), r.me.toLocaleString());
      }
      default:
        throw new Error(t("실행기가 모르는 노드 종류: {0}", n.type));
    }
  }
}
