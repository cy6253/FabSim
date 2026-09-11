/**
 * 앱 껍데기와 화면 배치.
 *
 * 배치 원칙은 하나다 — **처음 보는 사람이 설명 없이 쓸 수 있어야 한다.**
 * 그래서 화면을 세 칸으로만 나눴다:
 *
 *   왼쪽   무엇을 하는가 (레시피 = 단계 목록)
 *   가운데 그 결과 (3D 형상)
 *   오른쪽 무엇을 만질 수 있는가 (지금 단계의 노브)
 *
 * 3D 아래 탭에 진단·도핑 그래프·프로브가 있고, 기본은 접혀 있다 — 절단면을
 * 3D 자체가 보여 주므로(도구줄에서 자르고, 3D를 클릭해 프로브 지점을 고른다)
 * 아래 탭은 "더 알고 싶을 때"만 연다. 예전 화면은 패널을 여덟 개 동시에
 * 띄워서 "여기서 시작하세요"가 없었다.
 *
 * 가장 큰 정리는 **선택과 시점을 하나로 합친 것**이다. 예전에는 "선택한 노드"와
 * "보고 있는 단계"가 따로 놀아 사용자가 둘을 각각 조작해야 했다. 지금은 목록에서
 * 한 줄을 누르면 그게 곧 선택이자 시점이다.
 *
 * Run 버튼은 여전히 없다 — 노브를 움직이면 그 지점부터 자동으로 다시 돈다(결정 ⑥).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EXAMPLES, exampleById } from "../core/project/examples";
import { BYTES_PER_VOXEL, parseProject, serializeProject, libraryOf, newProject } from "../core/project/serialize";
import { insertStep, removeStep, moveStepDown, moveStepUp } from "../core/project/edit";
import type { Project } from "../core/project/types";
import { EMPTY } from "../core/materials";
import { acceptorsOf, donorsOf } from "../core/library";
import { lengthLabel, nmPerVoxelOf } from "../core/project/types";
import { useSimulation } from "./useSimulation";
import { View3D } from "./View3D";
import { RecipeList } from "./RecipeList";
import { StepInspector } from "./StepInspector";
import { Details } from "./Details";
import { Legend, StepBar } from "./Panels";
import type { SweepSetting } from "./Measure";
import { NumberEntry } from "./NumberEntry";
import { exportSlicePNG, exportStepsCSV, exportViewPNG } from "./exports";
import { MaskDesigner } from "./MaskDesigner";
import { LibraryEditor } from "./LibraryEditor";
import { Welcome } from "./Welcome";
import { Tour } from "./Tour";
import { TOUR, TOUR_EXAMPLE } from "./tourStops";
import { feedbackReady, openFeedback } from "./feedback";
import { loadState, saveState } from "./persist";
import { useUndoable } from "./useUndoable";
import "./styles.css";
import { t, lang, setLang } from "../i18n";
import { rich } from "./rich";

const HINT_KEY = "fabsim3d.hint.dismissed";
/* 안내 카드는 힌트줄과 따로 센다 — 힌트줄을 이미 끈 옛 사용자에게도 한 번은 보여야 한다. */
const WELCOME_KEY = "fabsim3d.welcome.seen";

/**
 * 자동 진행에서 한 단계를 보여 주는 시간.
 *
 * 계산 시간에 **더해지는** 값이다. 무거운 단계는 저절로 오래 머문다. 여기 있는
 * 숫자는 "그림이 다 온 뒤 얼마나 더 보여 줄까"뿐이고, 아래 메모 한 줄을 읽을
 * 만큼은 되어야 한다.
 *
 * **1100에서 800으로 내린 이유.** 이 값을 1100으로 정했을 때, 넘어갈 시각을
 * 재는 기준이던 `sim.view`는 메시가 만들어지기 **전에** 도착했다 — 메인
 * 스레드에서 등위면을 뽑던 시절이라 그림은 그로부터 400ms 뒤에나 나왔다.
 * 즉 학생이 실제로 그림을 본 시간은 1100이 아니라 700ms였고, 1100은 그
 * 400ms를 모르고 붙인 값이다.
 *
 * 메시가 워커로 가면서 그림과 자료가 같이 도착하게 됐다. 그러자 이 값이
 * 글자 그대로 지켜져서 한 단계가 1.67초에서 2.02초로 늘었다 — 결과는 더
 * 정확해졌는데 보기에는 느려진 것이다. 800이면 예전과 같은 박자(≈1.6초)로
 * 돌면서, 그 800ms 동안은 **그림이 처음부터 끝까지 떠 있다.**
 */
const PLAY_DWELL_MS = 800;

export function App() {
  /*
   * 프로젝트는 되돌릴 수 있다. 레시피도 노브도 마스크 그림도 재질 표도 전부
   * 이 한 값으로 흐르므로, 되돌리기를 화면마다 두지 않고 여기 하나만 둔다.
   */
  const {
    value: project, set: setProject, undo, redo, canUndo, canRedo, reset: resetProject,
  } = useUndoable<Project>(() => exampleById("trench"));
  const [doping, setDoping] = useState(false);
  /**
   * 단면을 전압으로 칠하는가.
   *
   * 프로젝트에 저장하지 않는다. 도핑과 달리 전압은 **파생 결과**라, 열자마자
   * 켜져 있으면 아직 풀지 않은 답을 보여 주는 화면이 된다 — 색이 없는 회색
   * 덩어리가 뜨고 왜 그런지 알 방법이 없다. 측정을 한 번 돌린 뒤에만 켜진다.
   */
  const [voltage, setVoltage] = useState(false);
  /**
   * 단면을 전류밀도로 칠하는가.
   *
   * 전압과 조건은 같지만(측정을 한 번 돌렸어야 한다) 읽는 것이 다르다. 전위는
   * 잘 통하는 곳에서 오히려 평평해서, 그림만 보고는 전류가 어디로 흘러가는지
   * 알 수 없다 — 그걸 보려면 σ와 ∇V를 곱한 이 그림이어야 한다.
   */
  const [current, setCurrent] = useState(false);
  /** 측정 탭의 스윕 설정. 프로젝트가 아니라 화면 상태다. */
  const [sweep, setSweep] = useState<SweepSetting>({
    sweepId: "", from: 0, to: 3, points: 7, readId: "",
    bias: {}, mode: "point", openId: "",
  });
  const [showVoids, setShowVoids] = useState(true);
  const [showDiff, setShowDiff] = useState(false);
  /**
   * 이 단계가 겨누는 자리를 겹쳐 볼까.
   *
   * 프로젝트에 저장하지 않는다 — 단계마다 있고 없고가 달라서, 저장해 두면
   * 겹쳐 볼 것이 없는 단계에서 켜진 채로 남는다.
   */
  const [showFootprint, setShowFootprint] = useState(false);
  /** 비교 중인 노브. "노드id|열쇠" — 어느 노브에 비교 줄이 열려 있는지 표시한다. */
  const [hidden, setHidden] = useState<Set<number>>(new Set());
  const [sliceY, setSliceY] = useState(-1);
  const [probeX, setProbeX] = useState(-1);
  const [cutX, setCutX] = useState(-1);
  const [cutAxis, setCutAxis] = useState<0 | 1 | 2>(0);
  const [smooth, setSmooth] = useState(3);
  const [mode, setMode] = useState<"smooth" | "voxel">("smooth");
  /**
   * 좁은 화면에서 지금 보고 있는 칸.
   *
   * 폰에는 세 칸을 나란히 놓을 폭이 없다. 억지로 밀어 넣으면 레시피(250)와
   * 인스펙터(300)가 폭을 다 먹고 정작 3D가 화면 밖으로 나간다 — 앱의 요점이
   * 안 보이는 것이다. 그래서 한 번에 한 칸만 보이고 탭으로 오간다.
   * 넓은 화면에서는 이 값이 아무 일도 안 한다 (CSS가 셋 다 보인다).
   */
  const [pane, setPane] = useState<"recipe" | "view" | "step">("view");
  const [playing, setPlaying] = useState(false);
  const [modal, setModal] = useState<null | "mask" | "library">(null);
  const [menu, setMenu] = useState(false);
  const [restored, setRestored] = useState(false);
  const [hint, setHint] = useState(false);
  const [welcome, setWelcome] = useState(false);
  /** 둘러보기의 몇 번째 대목인가. null이면 안 하는 중. */
  const [tour, setTour] = useState<number | null>(null);
  /** 한 번 하고 사라지는 알림. 힌트줄 자리를 같이 쓴다. */
  const [notice, setNotice] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  /** 3D 화면을 PNG로 뜨는 함수. View3D가 여기 꽂아 준다. */
  const captureRef = useRef<(() => Promise<Blob | null>) | null>(null);

  const lib = useMemo(() => libraryOf(project), [project]);

  const y = sliceY >= 0 ? sliceY : Math.floor(project.grid.ny / 2);
  const px = probeX >= 0 ? probeX : Math.floor(project.grid.nx / 2);
  // 절단면 기본값은 끝까지 — 자르지 않은 온전한 형상에서 시작한다. 잘라 보고
  // 싶으면 슬라이더를 당기면 되고, 축도 골라 쓸 수 있다.
  const cutDim =
    cutAxis === 0 ? project.grid.nx : cutAxis === 1 ? project.grid.ny : project.grid.nz;
  const cut = cutX >= 0 ? Math.min(cutX, cutDim) : cutDim;
  const nmPerVoxel = nmPerVoxelOf(project);

  /**
   * 워커에 넘길 화면 설정.
   *
   * 메시를 워커가 만들므로 이 값들이 거기까지 가야 한다. 객체를 매번 새로 만들면
   * 절단과 무관한 렌더마다 메시를 다시 요청하게 되므로 값으로 메모해 둔다.
   */
  const viewOpts = useMemo(
    () => ({
      cutX: cut,
      cutAxis,
      smooth,
      mode,
      hidden: [...hidden].sort((a, b) => a - b),
      doping,
      voltage,
      current,
      showVoids,
      showDiff,
      footprint: showFootprint,
      // 비교는 결과가 있을 때만 그린다. 토글을 따로 두지 않는 이유: 비교를 건
      // 순간 보고 싶은 것이 그 차이이고, 끄는 것은 "끄기" 단추가 한다.
    }),
    [cut, cutAxis, smooth, mode, hidden, doping, voltage, current, showVoids, showDiff, showFootprint],
  );

  const sim = useSimulation(project, viewOpts);

  /** 지금 보고 있는 단계 = 지금 선택된 노드. 둘은 같은 것이다. */
  const currentId = sim.chain[sim.step]?.id;
  const currentNode = project.nodes.find((n) => n.id === currentId) ?? null;

  // 도너·억셉터 구분은 재질 표가 이미 안다. 예전에는 여기서 id로 추측했는데,
  // 그러면 표에 Ga을 더하는 순간 억셉터가 도너로 세어져 접합이 뒤집힌다.
  const donors = useMemo(() => donorsOf(lib.sp), [lib]);
  const acceptors = useMemo(() => acceptorsOf(lib.sp), [lib]);

  const present = useMemo(() => {
    const s = new Set<number>();
    if (!sim.view) return s;
    const m = sim.view.mat;
    for (let i = 0; i < m.length; i++) if (m[i] !== EMPTY) s.add(m[i]);
    return s;
  }, [sim.view]);

  const voidCount = useMemo(() => {
    if (!sim.view) return 0;
    let n = 0;
    for (let i = 0; i < sim.view.voids.length; i++) if (sim.view.voids[i]) n++;
    return n;
  }, [sim.view]);

  /** 단계별 진단 수 — 레시피 목록의 점 표시에 쓴다. */
  const issues = useMemo(() => {
    const m: Record<number, { error: number; warn: number }> = {};
    for (const d of sim.diagnostics) {
      if (d.severity === "info") continue;
      m[d.step] ??= { error: 0, warn: 0 };
      if (d.severity === "error") m[d.step].error++;
      else m[d.step].warn++;
    }
    return m;
  }, [sim.diagnostics]);

  /* ------------------------------------------------------------- 보던 자리 */

  /**
   * 지금 보고 있는 시점.
   *
   * 프로젝트 **상태에는 안 넣는다.** 넣으면 절단 슬라이더 한 번에 프로젝트가
   * 바뀐 것이 되어 되돌리기 역사에 쌓이고 시뮬레이션이 다시 돈다. 저장하거나
   * 내보낼 때만 프로젝트에 얹는다.
   */
  const currentView = useMemo(
    () => ({
      step: sim.step,
      cutAxis,
      // 격자를 바꿔도 "가운데를 자른다"는 뜻이 살아남게 비율로 담는다.
      cutX: cut / cutDim,
      smooth,
      mode,
      doping,
      voids: showVoids,
      hidden: [...hidden].map((m) => lib.mat.key[m]).filter(Boolean),
    }),
    [sim.step, cutAxis, cut, cutDim, smooth, mode, doping, showVoids, hidden, lib],
  );

  /*
   * 측정 결과가 사라지면 전압 보기도 같이 꺼진다.
   *
   * 결과는 단계와 레시피에 묶여 있어 편집하면 버려진다. 토글만 켜진 채로
   * 남으면 도구줄에서 사라진 토글이 화면 설정에는 살아 있는 상태가 된다 —
   * 다음 측정을 마치는 순간 사용자가 켠 적 없는 색으로 튄다.
   */
  useEffect(() => {
    if (!sim.measurement) { setVoltage(false); setCurrent(false); }
  }, [sim.measurement]);

  /** 프로젝트가 담고 있는 시점을 화면에 편다. 예제·파일·되살리기가 같이 쓴다. */
  const applyView = useCallback((p: Project) => {
    const v = p.view ?? {};
    const dim = v.cutAxis === 1 ? p.grid.ny : v.cutAxis === 2 ? p.grid.nz : p.grid.nx;
    setCutAxis(v.cutAxis ?? 0);
    // 1이면 안 자른 것이다 — -1로 두면 격자 끝까지라는 뜻이 된다.
    setCutX(v.cutX !== undefined && v.cutX < 1 ? Math.max(1, Math.round(v.cutX * dim)) : -1);
    setSmooth(v.smooth ?? 3);
    setMode(v.mode ?? "smooth");
    setDoping(v.doping ?? false);
    setShowVoids(v.voids ?? true);
    const idx = libraryOf(p).mat.index;
    setHidden(
      new Set(
        (v.hidden ?? []).map((k) => idx[k]).filter((i): i is number => i !== undefined),
      ),
    );
    setPlaying(false);
    sim.setStep(v.step ?? 0);
  }, [sim.setStep]);

  /* ---------------------------------------------------------------- 되살리기 */
  useEffect(() => {
    let alive = true;
    loadState().then((s) => {
      if (!alive) return;
      if (s) {
        resetProject(s.project);
        applyView(s.project);
      } else {
        /*
         * 처음 온 사람. 되살릴 것이 없어도 **처음 들어 있는 레시피의 시점은
         * 펴야 한다** — 예제가 "보이드는 꺼 놓고 열어라" 같은 것을 담고 있는데,
         * 저장된 것이 없다고 건너뛰면 그 지시가 첫 방문자에게만 안 먹는다.
         * 하필 그 사람이 제일 그 지시가 필요한 사람이다.
         */
        applyView(project);
      }
      setRestored(true);
      try {
        const first = localStorage.getItem(WELCOME_KEY) !== "1";
        setWelcome(first);
        // 둘을 같이 띄우면 읽을 것이 두 겹이 된다. 카드를 닫은 뒤에 줄이 뜬다.
        setHint(!first && localStorage.getItem(HINT_KEY) !== "1");
      } catch {
        setWelcome(true);
      }
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!restored) return;
    const t = setTimeout(() => void saveState({ ...project, view: currentView }), 600);
    return () => clearTimeout(t);
  }, [project, currentView, restored]);

  /* ------------------------------------------------------------------ 동작 */

  /**
   * 사람이 직접 옮기는 이동. 자동 진행을 멈춘다 — 눌렀는데 곧바로 자동이
   * 덮어써 버리면 화면을 뺏긴 것처럼 느껴진다.
   */
  const goTo = useCallback((n: number) => {
    setPlaying(false);
    sim.setStep(n);
  }, [sim.setStep]);

  /**
   * 자동 진행.
   *
   * 넘어가는 시점은 **그 단계의 그림이 실제로 온 뒤**다. 고정 간격으로 밀면
   * 4초 걸리는 산화 단계에서 화면이 못 따라와, 본 적 없는 단계를 지나쳐 버린다.
   * 그러면 자동 진행이 공정을 보여 주는 것이 아니라 감추는 것이 된다.
   */
  useEffect(() => {
    if (!playing) return;
    if (sim.busy || sim.view?.step !== sim.step) return;
    if (sim.step >= sim.chain.length - 1) { setPlaying(false); return; }
    const t = setTimeout(() => sim.setStep(sim.step + 1), PLAY_DWELL_MS);
    return () => clearTimeout(t);
  }, [playing, sim.busy, sim.view, sim.step, sim.chain.length, sim.setStep]);

  /**
   * 레시피를 건드리면 자동 진행을 멈춘다. 노브를 돌려 놓고 결과를 보려는데
   * 화면이 다음 단계로 떠나 버리면 무엇을 바꿨는지 확인할 방법이 없다.
   */
  useEffect(() => { setPlaying(false); }, [project]);

  /*
   * Ctrl+Z / Ctrl+Shift+Z.
   *
   * 입력칸 안에서는 넘긴다 — 거기서는 브라우저가 글자를 되돌려 주는 것이 맞고,
   * 그걸 가로채면 오타 하나 고치려다 레시피가 통째로 되돌아간다.
   */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      const t = e.target as HTMLElement | null;
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey) { e.preventDefault(); undo(); }
      else if ((k === "z" && e.shiftKey) || k === "y") { e.preventDefault(); redo(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo]);

  /** 마지막에서 누르면 처음부터 다시 — 한 번 더 보려고 되감는 수고를 없앤다. */
  const togglePlay = () => {
    if (playing) { setPlaying(false); return; }
    if (sim.step >= sim.chain.length - 1) sim.setStep(0);
    setPlaying(true);
  };

  const openExample = (id: string) => {
    const p = exampleById(id);
    resetProject(p);
    // 예제가 제 볼 자리를 들고 있으면 그대로 편다.
    applyView(p);
  };

  /** 빈 프로젝트로 시작한다. 지금 것을 버리므로 한 번 묻는다. */
  const newBlank = () => {
    setMenu(false);
    if (project.nodes.length > 0 && !confirm(t("지금 레시피를 버리고 새로 시작할까요?"))) return;
    const p = newProject(t("새 프로젝트"), project.grid);
    p.nmPerVoxel = nmPerVoxel;
    resetProject(p);
    goTo(0);
    setCutX(-1);
    setHidden(new Set());
  };

  const addStep = (type: string) => {
    const { project: next } = insertStep(project, type, currentId);
    setProject(next);
    // 새로 넣은 단계로 바로 옮겨 간다 — 넣었는데 안 보이면 넣은 줄 모른다.
    goTo(currentId ? sim.step + 1 : 0);
    // 폰에서는 방금 넣은 단계를 맞춰야 하니 설정 칸으로 데려간다.
    setPane("step");
  };

  const load = (file: File) =>
    file.text().then((t) => {
      try {
        const p = parseProject(t);
        resetProject(p);
        applyView(p);
      } catch (e) {
        alert((e as Error).message);
      }
      setMenu(false);
    });

  const save = () => {
    // 보던 자리를 같이 담는다 — 받은 사람이 같은 그림에서 시작한다.
    const blob = new Blob([serializeProject({ ...project, view: currentView })], {
      type: "application/json",
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${project.name.replace(/\s+/g, "_")}.fabsim.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    setMenu(false);
  };

  /** 안내 카드를 닫는다. 예제를 돌려 달라고 했으면 걸어 두고 닫는다. */
  const closeWelcome = (run: boolean) => {
    setWelcome(false);
    try {
      localStorage.setItem(WELCOME_KEY, "1");
      setHint(localStorage.getItem(HINT_KEY) !== "1");
    } catch {
      setHint(true);
    }
    if (run) startTour();
  };

  /**
   * 둘러보기.
   *
   * 대목마다 "몇 단계째를 보고 있어야 하는가"가 붙어 있어, 넘길 때 화면도 같이
   * 옮긴다. 설명은 트렌치 예제를 전제로 쓰여 있으므로 그 예제를 연다 —
   * 예제 목록에서 고르는 것과 같은 일이고, 되돌리기(Ctrl+Z)가 받쳐 준다.
   */
  const startTour = () => {
    setMenu(false);
    setWelcome(false);
    setPlaying(false);
    openExample(TOUR_EXAMPLE);
    sim.setStep(0);
    setTour(0);
  };

  const tourAt = (i: number) => {
    const s = TOUR[i];
    if (s?.step !== undefined) sim.setStep(s.step);
    setTour(i);
  };

  // 알림은 손대지 않아도 사라진다. 읽고 나면 자리만 차지한다.
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 9000);
    return () => clearTimeout(t);
  }, [notice]);

  const dismissHint = () => {
    setHint(false);
    try {
      localStorage.setItem(HINT_KEY, "1");
    } catch {
      /* 저장 못 해도 그만 */
    }
  };

  /**
   * 의견 창구.
   *
   * 사람이 쓰는 말만으로는 못 고친다. 보고 있던 단계·격자·브라우저는 여기서
   * 붙이고, 레시피는 주소에 안 들어가므로 클립보드에 얹는다.
   */
  const sendFeedback = () => {
    setMenu(false);
    const node = sim.chain[sim.step];
    void openFeedback(
      {
        project: project.name,
        step: sim.step + 1,
        steps: sim.chain.length,
        label: node ? sim.meta[sim.step]?.label : undefined,
        grid: project.grid,
        error: sim.error?.message,
      },
      serializeProject({ ...project, view: currentView }),
    ).then(({ copied }) => {
      if (copied) setNotice(t("레시피를 복사해 뒀습니다 — 폼의 마지막 칸에 붙여 넣어 주세요"));
    });
  };

  return (
    <div className="app">
      <header className="topbar">
        <strong className="brand">FabSim3D</strong>

        <select value="" onChange={(e) => e.target.value && openExample(e.target.value)}>
          <option value="">{t("예제 열기…")}</option>
          {EXAMPLES.filter((e) => !e.hidden).map((e) => (
            <option key={e.id} value={e.id}>
              {e.title} — {e.summary}
            </option>
          ))}
        </select>

        <input
          className="name"
          value={t(project.name)}
          onChange={(e) => setProject({ ...project, name: e.target.value })}
        />

        {/* 폰에는 Ctrl+Z가 없다. 버튼이 없으면 되돌리기가 없는 것과 같다. */}
        <span className="undogroup">
          <button className="ghost" onClick={undo} disabled={!canUndo} title={t("되돌리기 (Ctrl+Z)")}>↶</button>
          <button className="ghost" onClick={redo} disabled={!canRedo} title={t("다시 실행 (Ctrl+Shift+Z)")}>↷</button>
        </span>

        <span className="spacer" />
        {sim.busy && <span className="meta">{t("계산 중…")}</span>}

        {/* 단추에는 지금 언어가 아니라 바꿀 언어를 적는다 — 누르면 무엇이 되는지가 보여야 한다. */}
        <button
          className="ghost lang"
          onClick={() => setLang(lang === "ko" ? "en" : "ko")}
          title={lang === "ko" ? "Switch to English" : "한국어로 바꾸기"}
        >
          {lang === "ko" ? "EN" : "한"}
        </button>

        {/* 부차적인 것은 메뉴 안으로 — 상단에 버튼이 여덟 개 늘어서 있으면
            무엇이 중요한지 알 수 없다. */}
        <div className="menuwrap">
          <button onClick={() => setMenu((v) => !v)} title={t("더 보기")}>⋯</button>
          {menu && (
            <div className="menu" onMouseLeave={() => setMenu(false)}>
              <button onClick={newBlank}>{t("새 프로젝트")}</button>
              <button onClick={save}>{t("프로젝트 저장")}</button>
              <button onClick={() => fileRef.current?.click()}>{t("프로젝트 열기")}</button>
              <hr />
              <button onClick={() => { setModal("mask"); setMenu(false); }}>{t("마스크 편집")}</button>
              <button onClick={() => { setModal("library"); setMenu(false); }}>{t("재질·공정 표")}</button>
              <hr />
              {/* 학생이 보고서에 붙이는 것은 3D 쪽이다. 단면은 2D 패널이 있던
                  시절의 내보내기라 무엇인지 이름에 적어 둔다. */}
              <button
                disabled={!sim.mesh}
                onClick={() => {
                  const cap = captureRef.current;
                  if (cap)
                    void exportViewPNG(project.name, sim.step, cap, { axis: cutAxis, at: cut });
                  setMenu(false);
                }}
              >
                {t("3D 화면 PNG 내보내기")}
              </button>
              <button
                disabled={!sim.view}
                onClick={() => {
                  if (sim.view)
                    exportSlicePNG(project.name, sim.step, {
                      view: sim.view, sliceY: y, doping, donors, acceptors, hidden,
                      spColors: lib.sp.color,
                      diff: showDiff ? sim.view.diff : undefined,
                    });
                  setMenu(false);
                }}
              >
                {t("단면(2D) PNG 내보내기")}
              </button>
              <button
                onClick={() => {
                  exportStepsCSV(project.name, sim.chain, sim.meta, sim.diagnostics);
                  setMenu(false);
                }}
              >
                {t("단계표 CSV 내보내기")}
              </button>
              <hr />
              <button onClick={startTour}>{t("사용법 둘러보기")}</button>
              <button onClick={() => { setMenu(false); setWelcome(true); }}>{t("처음 안내 다시 보기")}</button>
              {/*
                의견 창구가 안 붙어 있으면 단추를 아예 안 낸다. 눌러도 아무 일
                없는 단추는 없는 것보다 나쁘다 — 보냈다고 생각하고 떠난다.
              */}
              {feedbackReady() && <button onClick={sendFeedback}>{t("의견 보내기")}</button>}
              <hr />
              {/* 다이 크기와 격자는 기판 단계에 있다. 웨이퍼의 성질이지 메뉴 설정이 아니다. */}
              <div className="menurow dim">
                {rich(t("다이 크기·격자는 **기판** 단계에서 정합니다"))}
              </div>
            </div>
          )}
        </div>
        <input
          ref={fileRef}
          type="file"
          accept=".json"
          hidden
          onChange={(e) => e.target.files?.[0] && load(e.target.files[0])}
        />
      </header>

      {welcome && <Welcome onRun={() => closeWelcome(true)} onSkip={() => closeWelcome(false)} />}

      {tour !== null && <Tour index={tour} onIndex={tourAt} onClose={() => setTour(null)} />}

      {notice && (
        <div className="hintbar">
          {notice}
          <button onClick={() => setNotice(null)}>{t("닫기")}</button>
        </div>
      )}

      {hint && !notice && tour === null && (
        <div className="hintbar">
          {rich(t("왼쪽에서 **단계**를 고르고 오른쪽 **값**을 움직여 보세요. 결과는 바로 다시 계산됩니다."))}
          <button onClick={dismissHint}>{t("알겠습니다")}</button>
        </div>
      )}

      {/*
        오류는 어느 단계에서 났는지까지 말해야 쓸모가 있다. 실행기가 던지는 말은
        노드 id를 짚는데("노드 'n7'이 모르는 식각액을 씁니다") 사용자는 id를
        모른다. 라이브러리를 고친 프로젝트를 다른 사람이 열 때 실제로 나는 오류다.
      */}
      {sim.error && (
        <div className="error">
          ⚠{" "}
          {sim.error.step !== undefined && (
            <b>
              {t("{0}단계", sim.error.step + 1)} {sim.error.label} —{" "}
            </b>
          )}
          {sim.error.message}
          {sim.error.step !== undefined && (
            <button className="ghost tiny" onClick={() => goTo(sim.error!.step!)}>
              {t("그 단계 보기")}
            </button>
          )}
          {/* 오류를 본 그 순간이 의견을 받기 제일 좋은 때다. */}
          {feedbackReady() && (
            <button className="ghost tiny" onClick={sendFeedback}>
              {t("이 오류 알리기")}
            </button>
          )}
        </div>
      )}

      {modal === "mask" && (
        <MaskDesigner project={project} onChange={setProject} onClose={() => setModal(null)} />
      )}
      {modal === "library" && (
        <LibraryEditor project={project} onChange={setProject} onClose={() => setModal(null)} />
      )}
      {/* 좁은 화면 전용 칸 전환. 넓은 화면에서는 CSS가 통째로 숨긴다. */}
      <nav className="panebar">
        {([["recipe", t("레시피")], ["view", t("화면")], ["step", t("설정")]] as const).map(([k, label]) => (
          <button key={k} className={pane === k ? "on" : ""} onClick={() => setPane(k)}>
            {label}
          </button>
        ))}
      </nav>

      <div className="body" data-pane={pane}>
        <section className="left">
          <RecipeList
            project={project}
            chain={sim.chain}
            meta={sim.meta}
            step={sim.step}
            onStep={(n) => { goTo(n); setPane("view"); }}
            onAdd={addStep}
            onRemove={(id) => {
              setProject(removeStep(project, id));
              goTo(Math.max(0, sim.step - 1));
            }}
            onMove={(id, dir) =>
              setProject(dir < 0 ? moveStepUp(project, id) : moveStepDown(project, id))
            }
            issues={issues}
          />
        </section>

        <section className="center">
          <div className="viewtools">
            <Legend
              lib={lib}
              doping={doping}
              voltage={
                voltage && sim.measurement
                  ? { lo: sim.measurement.vLo, hi: sim.measurement.vHi }
                  : undefined
              }
              current={current && sim.measurement ? { peak: sim.measurement.jPeak } : undefined}
              present={present}
              hidden={hidden}
              voidCount={voidCount}
              onToggle={(m) =>
                setHidden((prev) => {
                  const n = new Set(prev);
                  if (n.has(m)) n.delete(m);
                  else n.add(m);
                  return n;
                })
              }
            />
            <span className="spacer" />
            <label className="toggle" title={t("바깥과 끊긴 빈 공간을 붉게")}>
              <input type="checkbox" checked={showVoids} onChange={(e) => setShowVoids(e.target.checked)} />
              {t("보이드")}
            </label>
            <label className="toggle" title={t("재질 대신 도펀트 농도를 색으로 — 이온마다 제 색이 있고, 접합면에서 회색을 지난다")}>
              <input
                type="checkbox"
                checked={doping}
                onChange={(e) => {
                  setDoping(e.target.checked);
                  if (e.target.checked) { setVoltage(false); setCurrent(false); }
                }}
              />
              {t("도핑")}
            </label>
            {sim.measurement && (
              <label
                className="toggle"
                title={t("방금 푼 전위를 색으로 — 낮은 쪽 파랑, 높은 쪽 붉은색. 공핍된 곳은 어둡다")}
              >
                <input
                  type="checkbox"
                  checked={voltage}
                  onChange={(e) => {
                    setVoltage(e.target.checked);
                    if (e.target.checked) { setDoping(false); setCurrent(false); }
                  }}
                />
                {t("전압")}
              </label>
            )}
            {sim.measurement && (
              <label
                className="toggle"
                title={t("전류가 실제로 흐르는 곳 — 밝을수록 많이 흐른다. 로그 여섯 자릿수. 채널이 열리고 닫히는 것은 이 그림에서 보인다")}
              >
                <input
                  type="checkbox"
                  checked={current}
                  onChange={(e) => {
                    setCurrent(e.target.checked);
                    if (e.target.checked) { setDoping(false); setVoltage(false); }
                  }}
                />
                {t("전류")}
              </label>
            )}
            {sim.view?.footprint && (
              <label
                className="toggle"
                title={
                  sim.view.footprint === "cells"
                    ? t("탐침이 실제로 잡은 칸을 청록으로 — 마스크가 아니라 구조가 정한 자리다")
                    : t("이 단계의 마스크가 덮는 컬럼을 청록으로. 변경분과 같이 켜면 겨눴는데 아무 일도 안 일어난 자리가 보인다")
                }
              >
                <input
                  type="checkbox"
                  checked={showFootprint}
                  onChange={(e) => setShowFootprint(e.target.checked)}
                />
                {sim.view.footprint === "cells" ? t("탐침 자리") : t("마스크")}
              </label>
            )}
            <label className="toggle" title={t("이번 단계가 더한 곳(초록)과 없앤 곳(자홍)")}>
              <input type="checkbox" checked={showDiff} onChange={(e) => setShowDiff(e.target.checked)} />
              {t("변경분")}
            </label>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as "smooth" | "voxel")}
              title={t("부드럽게는 등위면을, 복셀은 면을 그대로 그립니다")}
            >
              <option value="smooth">{t("부드럽게")}</option>
              <option value="voxel">{t("복셀")}</option>
            </select>
            {mode === "smooth" && (
              <label className="slider" title={t("클수록 매끄럽지만, 너무 크면 얇은 층이 뭉개집니다")}>
                {t("완화")} {smooth}
                <input
                  type="range" min={0} max={6} value={smooth}
                  onChange={(e) => setSmooth(Number(e.target.value))}
                />
              </label>
            )}
            {/*
              절단은 이 앱에서 **가장 자주 만지는 값**이다 — 구조는 대부분
              안쪽에 있고, 그걸 보려면 여기를 움직여야 한다. 그런데 오래도록
              슬라이더 하나뿐이라 "z=48을 보고 싶다"를 픽셀로 맞춰야 했고,
              한 칸씩 훑어보는 것은 사실상 불가능했다. 오른쪽 노브들이 이미
              쳐 넣기와 끌기를 같이 주고 있으므로 같은 것을 여기에도 둔다.

                ◀ ▶  한 칸씩 — 층을 하나하나 지나며 볼 때 쓴다
                입력칸 아는 자리로 바로
                슬라이더 훑어보기
                가운데/전체  가장 잦은 두 자리를 한 번에
            */}
            <span className="slider cutrow">
              {t("절단")}
              <select
                value={cutAxis}
                // 축을 바꾸면 값의 범위가 달라진다. 자동으로 되돌려 놔야
                // 새 축에서도 층 구조가 보이는 자리에서 시작한다.
                onChange={(e) => { setCutAxis(Number(e.target.value) as 0 | 1 | 2); setCutX(-1); }}
                title={t("어느 축으로 자를지")}
              >
                <option value={0}>x</option>
                <option value={1}>y</option>
                <option value={2}>z</option>
              </select>
              <button
                className="ghost tiny"
                onClick={() => setCutX(Math.max(1, cut - 1))}
                disabled={cut <= 1}
                title={t("한 칸 앞으로 (입력칸에서 ↓ 키도 같습니다)")}
              >
                ◀
              </button>
              <NumberEntry
                value={cut}
                min={1}
                max={cutDim}
                step={1}
                className="cutnum"
                title={t("이 면보다 바깥을 잘라 내부를 봅니다 ({0})", lengthLabel(cut, nmPerVoxel))}
                onChange={setCutX}
              />
              <button
                className="ghost tiny"
                onClick={() => setCutX(Math.min(cutDim, cut + 1))}
                disabled={cut >= cutDim}
                title={t("한 칸 뒤로 (입력칸에서 ↑ 키도 같습니다)")}
              >
                ▶
              </button>
              <input
                type="range" min={1} max={cutDim} value={cut}
                onChange={(e) => setCutX(Number(e.target.value))}
              />
              {/*
                단추 하나가 왕복을 맡는다. 잘라서 안을 보다가 겉을 다시 보려면
                슬라이더를 끝까지 밀어야 했는데, 그건 가장 잦은 동작이다.
                글자가 **지금 상태**가 아니라 **누르면 될 일**을 말하므로
                무엇이 일어날지 읽고 누를 수 있다.
              */}
              {cut >= cutDim ? (
                <button
                  className="ghost tiny"
                  onClick={() => setCutX(Math.max(1, Math.round(cutDim / 2)))}
                  title={t("가운데를 자릅니다 — 대부분의 구조가 거기 있습니다")}
                >
                  {t("가운데")}
                </button>
              ) : (
                <button
                  className="ghost tiny"
                  onClick={() => setCutX(-1)}
                  title={t("자르지 않은 온전한 형상으로 되돌립니다")}
                >
                  {t("전체")}
                </button>
              )}
              <i className="nm">{lengthLabel(cut, nmPerVoxel)}</i>
            </span>
          </div>

          {sim.mesh ? (
            <View3D
              mesh={sim.mesh}
              mode={mode}
              captureRef={captureRef}
              onPick={(gx, gy) => { setProbeX(gx); setSliceY(gy); }}
            />
          ) : (
            <div className="placeholder">
              {sim.chain.length === 0
                ? t("왼쪽에서 첫 단계를 추가하거나 예제를 열어 보세요.")
                : t("계산 중…")}
            </div>
          )}

          <StepBar
            chain={sim.chain}
            meta={sim.meta}
            step={sim.step}
            onStep={goTo}
            playing={playing}
            onPlay={togglePlay}
            busy={sim.busy}
            progress={sim.progress}
            /* 그릴 것이 없으면 삼각형 수도 없다. 안 지우면 앞 프로젝트의 숫자다. */
            mesh={sim.mesh}
            cacheBytes={sim.cacheBytes}
            gridBytes={project.grid.nx * project.grid.ny * project.grid.nz * BYTES_PER_VOXEL}
          />

          {/* 메모는 프로젝트에 저장된 글이라 보일 때 옮긴다 — 언어를 바꾸기 전에 연 예제도 따라온다. */}
          {sim.chain[sim.step]?.note && <div className="nodenote">{t(sim.chain[sim.step].note!)}</div>}

          {sim.view && (
            <Details
              view={sim.view}
              lib={lib}
              diagnostics={sim.diagnostics}
              step={sim.step}
              onGoTo={goTo}
              probeX={px}
              sliceY={y}
              donors={donors}
              acceptors={acceptors}
              nmPerVoxel={nmPerVoxel}
              electrodes={sim.view.electrodes}
              measurement={sim.measurement}
              measuring={sim.measuring}
              sweep={sweep}
              setSweep={setSweep}
              onMeasure={sim.runMeasure}
              paint={current ? "current" : voltage ? "voltage" : "none"}
              onPaint={(m) => {
                setDoping(false);
                setVoltage(m === "voltage");
                setCurrent(m === "current");
              }}
            />
          )}
        </section>

        <section className="right">
          <StepInspector
            project={project}
            lib={lib}
            node={currentNode}
            stepNumber={sim.step + 1}
            onChange={setProject}
            onOpenMasks={() => setModal("mask")}
          />
        </section>
      </div>
    </div>
  );
}
