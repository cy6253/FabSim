/**
 * Worker 프로토콜.
 *
 * 시뮬레이션을 Worker로 보내는 이유는 속도가 아니라 **UI 비차단**이다(결정 Q).
 * 실측상 단일 스레드로 예산 안에 들어오므로 분할은 필요 없다. 다만 단계당
 * 0.2~0.7초가 메인 스레드를 잡으면 슬라이더가 끊긴다.
 *
 * 같은 이유로 **메시도 여기서 만든다.** 예전에는 워커가 재질 배열을 넘기고
 * 메인이 거기서 등위면을 뽑았는데, 그 한 번이 기본 격자에서 300ms였다 — 단계를
 * 옮길 때마다, 자동 진행 한 틱마다 화면 전체가 그만큼 굳었고 폰에서는 1초에
 * 가까웠다. 지금은 워커가 꼭짓점 배열까지 만들어 **전송**(transfer)하고 메인은
 * 그걸 GPU에 꽂기만 한다.
 *
 * 취소가 이 프로토콜의 핵심이다. Worker는 계산 중에 메시지를 못 받으므로,
 * 노드 하나마다 이벤트 루프에 양보해 새 요청이 들어올 틈을 준다. 새 run이
 * 오면 토큰이 올라가고 이전 계산은 다음 양보 지점에서 스스로 멈춘다.
 */
import type { Project } from "../core/project/types";
import type { Diagnostic } from "../core/education/diagnostics";
import type { ElectrodeOverlap, MeasurePoint, MeasureRequest } from "../core/runner/executor";

export interface StepMeta {
  nodeId: string;
  label: string;
  note: string;
  ms: number;
}

/**
 * 화면 설정 — 메시를 어떻게 뽑을지.
 *
 * 전부 UI 상태라 메인에만 있던 것들이다. 메시를 워커로 옮긴 이상 워커도 이걸
 * 알아야 하므로 요청마다 실어 보낸다. 숫자 몇 개뿐이라 비용은 없다.
 */
export interface ViewOptions {
  /** 이 좌표보다 큰 쪽을 잘라낸다 (복셀). */
  cutX: number;
  /** 절단 축. 0=x, 1=y, 2=z. */
  cutAxis: 0 | 1 | 2;
  /** 등위면을 뽑기 전 흐리기 횟수. */
  smooth: number;
  mode: "smooth" | "voxel";
  /** 숨긴 재질 번호들. Set은 구조적 복제가 안 되므로 배열로 보낸다. */
  hidden: number[];
  /** 재질 대신 net doping을 칠한다. */
  doping: boolean;
  /**
   * 재질 대신 마지막으로 푼 전위를 칠한다.
   *
   * 도핑과 같은 자리의 토글이지만 조건이 하나 더 있다 — 이 단계에서 측정을
   * 한 번은 돌렸어야 한다. 계산이 무거워서 화면을 바꿀 때마다 자동으로 풀 수
   * 없기 때문이다. 결과가 없으면 워커가 그냥 재질 색으로 돌려보낸다.
   */
  voltage: boolean;
  /**
   * 재질 대신 전류밀도 |J|를 칠한다. 전압과 같은 조건(측정을 한 번 돌렸어야
   * 한다)이지만 읽는 것이 다르다 — 전위는 어디가 높은가를, 이것은 **어디로
   * 흐르는가**를 보여 준다. 채널이 열리고 닫히는 것은 이쪽에서만 보인다.
   */
  current: boolean;
  /**
   * 이 단계가 겨누는 자리를 겹쳐 그린다 — 마스크가 덮는 컬럼, 전극이면 잡은 칸.
   *
   * 변경분과 뜻이 다르다. 변경분은 "무엇을 바꿨나"이고 이것은 "어디를 겨눴나"라,
   * 겨눴는데 아무 일도 안 일어난 자리가 둘의 차이로 드러난다.
   */
  footprint: boolean;
  /**
   * 노브 하나를 바꿨을 때 **무엇이 달라지는가**를 겹쳐 그린다.
   *
   * 나란히 두 개를 그리지 않는 이유: 알고 싶은 것은 "어디가 달라지나"이고,
   * 그건 두 그림을 눈으로 비교하는 것보다 차이를 직접 칠하는 쪽이 빠르다.
   * 화면 하나로 끝나므로 카메라도 절단도 하나만 맞추면 된다.
   */
  compare: boolean;
  showVoids: boolean;
  showDiff: boolean;
}

export type ToWorker =
  | { type: "setProject"; project: Project }
  /**
   * 여기까지 계산하고, 도착하면 그 단계의 화면 자료와 메시를 같이 보낸다.
   *
   * 예전에는 `run` 뒤에 `view`를 따로 보냈는데, 그 `view`가 run의 첫 양보
   * 순간에 처리되면서 **동기로 끝까지** 계산해 버렸다. 결과는 맞지만 진행
   * 표시가 1/93에서 멈춘 채 49초가 흘렀다. 계산과 표시를 한 요청으로 합치면
   * 그럴 자리가 없다.
   */
  | { type: "run"; leaf: string; upTo?: number; token: number; view: ViewOptions }
  /** 계산은 그대로 두고 보는 방식만 바꾼다 (절단·완화·숨김·도핑). */
  | { type: "mesh"; token: number; view: ViewOptions }
  /**
   * 전류를 푼다. 자동으로 돌지 않는 유일한 계산이다 — 공정 한 단계보다 훨씬
   * 무거워서 편집 루프에 얹으면 편집이 멈춘다. 사용자가 누를 때만 돈다.
   */
  | { type: "measure"; token: number; req: MeasureRequest; view: ViewOptions }
  /**
   * 노브 하나만 바꿔서 다시 돌리고, 지금 것과의 차이를 낸다.
   *
   * 레시피에 갈래를 만들지 않는다 — 일회성이다. 실행기의 서명 캐시가 바뀐
   * 노드 앞을 그대로 재사용하므로(실측 64% 절약) 갈라진 뒤만 다시 돈다.
   */
  | {
      type: "compare";
      token: number;
      leaf: string;
      upTo: number;
      nodeId: string;
      key: string;
      value: number | string | boolean;
      view: ViewOptions;
    }
  /** 비교를 끄고 들고 있던 차이를 버린다. */
  | { type: "compareOff"; token: number; view: ViewOptions };

export type FromWorker =
  | { type: "ready" }
  | { type: "progress"; token: number; index: number; total: number; meta: StepMeta }
  | {
      type: "done";
      token: number;
      steps: StepMeta[];
      cacheBytes: number;
      /** 계산된 구간에 대한 진단. 아직 안 돈 단계는 포함되지 않는다. */
      diagnostics: Diagnostic[];
    }
  | {
      type: "error";
      token: number;
      message: string;
      /** 어느 단계에서 났는가 (0-기반). 모르면 없다. */
      step?: number;
      /** 그 단계의 이름. "7단계 식각"처럼 보여 주는 데 쓴다. */
      label?: string;
    }
  | {
      type: "viewData";
      token: number;
      step: number;
      nx: number;
      ny: number;
      nz: number;
      mat: Uint8Array;
      voids: Uint8Array;
      conc: Float32Array[];
      /** 직전 단계 대비 변경분. 1 = 추가, 2 = 제거. 첫 단계면 없다. */
      diff?: Uint8Array;
      /**
       * 이 단계까지 놓인 전극과, 그것이 이 구조에서 실제로 닿은 칸 수.
       *
       * 측정을 돌리기 **전에** 필요하다 — 훑을 전극을 고르는 것도, 마스크
       * 아래에 닿을 것이 없다고 짚어 주는 것도 측정 전에 해야 뜻이 있다.
       * 컬럼을 한 번 훑는 일이라 단계당 몇 ms다.
       */
      electrodes: { nodeId: string; name: string; volts: number; cells: number }[];
      /**
       * 이 단계에 겹쳐 그릴 것이 있는가. 없으면 화면이 토글을 아예 안 띄운다 —
       * 눌러도 아무 일이 없는 단추를 두는 것보다 없는 편이 낫다.
       */
      footprint: null | "mask" | "cells";
    }
  | {
      type: "meshData";
      token: number;
      /**
       * 메시만의 일련번호.
       *
       * 메시는 두 곳에서 나온다 — 계산이 한 단계에 도착했을 때와, 절단
       * 슬라이더가 움직였을 때. 토큰만으로는 둘의 선후를 못 가리므로 워커가
       * 매기는 번호로 늦게 도착한 옛 메시를 버린다.
       */
      seq: number;
      step: number;
      nx: number;
      ny: number;
      nz: number;
      position: Float32Array;
      normal: Float32Array;
      color: Float32Array;
      triangles: number;
      /** 메시를 만드는 데 걸린 시간 [ms]. 단계바에 보인다. */
      ms: number;
    }
  | {
      type: "compareData";
      token: number;
      /*
       * 무엇을 무엇으로 바꿨는지는 여기서 안 보낸다. 노브의 표시 규칙(단위,
       * "자동" 같은 특수값)을 아는 쪽은 그 노브를 그리는 화면이지 Worker가
       * 아니다. 여기서 만들었더니 커버리지 자동값이 "coverage -1 → 1"로 찍혔다.
       */
      /** 달라진 칸 수. 0이면 그 노브는 이 단계까지 아무 영향이 없다. */
      changed: number;
      ms: number;
    }
  | {
      type: "measureProgress";
      token: number;
      index: number;
      total: number;
      point: MeasurePoint;
    }
  | {
      type: "measureData";
      token: number;
      step: number;
      /**
       * 칸 수와 **실제로 통하는** 칸 수.
       *
       * 둘이 다를 수 있다. 탐침은 마스크가 덮은 컬럼의 맨 위 고체를 집는데
       * 그게 산화막이면 칸은 잡히되 전류는 못 지나간다 — `cells`는 크고
       * `live`는 0이다. 그 둘을 구별해야 화면이 "안 흐른다"와 "안 닿았다"를
       * 다르게 말할 수 있다.
       */
      electrodes: { nodeId: string; name: string; volts: number; cells: number; live: number }[];
      /** 전극끼리 칸을 나눠 가진 쌍. 비어 있어야 정상이다. */
      overlap: ElectrodeOverlap[];
      points: MeasurePoint[];
      /** 스윕한 전극. 없으면 한 점만 푼 것이다. */
      sweepId?: string;
      /** 마지막 점의 전위 범위. 단면 색 범례가 쓴다. */
      vLo: number;
      vHi: number;
      /** 최대 공핍 반폭 [복셀]. */
      depletionW: number;
      /**
       * 이 측정의 최대 전류밀도. 전류 색칠의 눈금 기준이라 범례가 같이 보여 준다 —
       * 색은 상대값이므로 이 숫자가 없으면 두 측정의 밝기를 견줄 수 없다.
       */
      jPeak: number;
      converged: boolean;
      ms: number;
    };
