/**
 * 측정 패널 — 전극을 고르고 전압을 훑어 I–V를 그린다.
 *
 * 다른 패널과 다른 점이 하나 있다. **자동으로 돌지 않는다.** 앱을 통틀어 유일한
 * 실행 버튼이 여기 있다(결정 ⑥의 예외). 전류는 공정 한 단계보다 무거워서 편집
 * 루프에 얹으면 노브를 만질 때마다 화면이 멈추기 때문이다. y로 균일한 단면
 * 구조는 1초 안쪽이지만, 평면으로 퍼진 구조는 점당 십수 초가 든다.
 *
 * 그리고 이 패널은 자기가 내놓는 숫자가 무엇인지 **화면에서 밝힌다.** 전류값은
 * 임의 단위이고 실제 소자의 암페어가 아니다. 뜻이 있는 것은 **비**뿐이다 —
 * 정류비, on/off, 그리고 전압을 올릴 때 전류가 어느 쪽으로 가는가. 그걸 안
 * 적으면 학생이 그 숫자를 mA로 읽는다.
 */
import { useEffect, useMemo, useRef } from "react";
import type { MeasurePoint } from "../core/runner/executor";
import type { Measurement } from "./useSimulation";
import { t } from "../i18n";
import { rich } from "./rich";

/** 측정을 마친 뒤 단면을 무엇으로 칠할까. */
export type PaintMode = "none" | "voltage" | "current";

export interface SweepSetting {
  sweepId: string;
  from: number;
  to: number;
  points: number;
  /** 곡선으로 그릴 전극. 빈 값이면 자동으로 고른다. */
  readId?: string;
  /**
   * 전극별 전압 (노드 id → V). 없는 것은 레시피 값을 쓴다.
   *
   * 레시피를 안 고치고 여기서 조건을 잡는다. 예전에는 출력을 1.8V로 놓고
   * 보려면 전극 노드까지 찾아 들어가야 했다.
   */
  bias: Record<string, number>;
  /**
   * 무엇을 재는가.
   *
   * 노브가 아니라 **질문**이다. 예전에는 "어느 전극을 훑고, 어느 것을 열고,
   * 어느 곡선을 볼까"를 따로 골라야 했는데, 그 셋의 조합 중 뜻이 있는 것은
   * 사실 몇 가지뿐이다. 사용자는 "출력이 어떻게 변하나"를 묻지 "3번 전극을
   * 열까"를 묻지 않는다.
   */
  mode: "point" | "current" | "transfer";
  /** 전압을 안 걸고 전위를 재기만 할 전극. 비면 없다. */
  openId: string;
}

export function Measure(p: {
  electrodes: { nodeId: string; name: string; volts: number; cells: number }[];
  measurement: Measurement | null;
  measuring: { index: number; total: number } | null;
  sweep: SweepSetting;
  setSweep: (s: SweepSetting) => void;
  onRun: (req: {
    sweepId?: string; from?: number; to?: number; points?: number;
    bias?: Record<string, number>; open?: string[];
  }) => void;
  /** 단면을 무엇으로 칠하고 있는가. 측정을 마쳐야 고를 수 있다. */
  paint: PaintMode;
  onPaint: (m: PaintMode) => void;
}) {
  const m = p.measurement;
  /*
   * 목록은 두 곳에서 온다. 단계 자료(`p.electrodes`)는 측정 **전에도** 있어서
   * 무엇을 훑을지 고를 수 있게 해 주지만, "실제로 통하는 칸"은 σ가 풀려야
   * 나오므로 측정 결과에만 있다. 둘을 합쳐 한 줄로 만든다 — 측정 전에는
   * live가 undefined이고, 그때는 칸 수만 보여 준다.
   */
  const els = p.electrodes.map((e) => ({
    ...e,
    live: m?.electrodes.find((x) => x.nodeId === e.nodeId)?.live,
  }));
  const swept = m?.sweepId ? m.points : [];

  /*
   * 열어 둔 전극은 "전달 곡선"과 "한 점"에서만 뜻이 있다. 훑는 전극을 동시에
   * 열 수는 없다(훑는다는 것이 곧 전압을 거는 것이다) — 코어도 그걸 거부한다.
   */
  const openId =
    p.sweep.mode !== "current" && p.sweep.openId !== p.sweep.sweepId ? p.sweep.openId : "";

  /**
   * 곡선으로 그릴 전극.
   *
   * 처음 판은 "훑는 것 말고 첫째"였는데, 그게 하필 소스였다. 소스와 드레인은
   * 키르히호프로 크기가 같아야 하지만 **꺼진 상태에서는 다르다** — 수렴하다 만
   * 잔차가 한쪽 단자에 얹히기 때문이다. 실측으로 같은 스윕에서 드레인은
   * on/off 23,952, 소스는 438이 나왔다. 곡선이 조용히 소스를 골라 정류비를
   * 54배 나쁘게 보여 주고 있었다.
   *
   * 그래서 기본값을 **스윕에 가장 크게 반응하는 전극**으로 바꿨다. 게이트를
   * 훑으면 드레인이 뽑히고, 다이오드처럼 둘뿐이면 나머지 하나가 뽑힌다.
   * 사용자가 직접 고르면 그쪽이 이긴다.
   */
  const readId = useMemo(() => {
    const pick = p.sweep.readId;
    if (pick && els.some((e) => e.nodeId === pick)) return pick;
    /*
     * 열어 둔 단자가 있으면 그쪽이 답이다. 전압을 안 걸었다는 것은 "그래서
     * 여기가 몇 볼트가 되나"를 묻고 있다는 뜻이라, 그 곡선을 먼저 보여 준다.
     */
    if (p.sweep.mode === "transfer" && openId) return openId;
    const cand = els.filter((e) => e.nodeId !== p.sweep.sweepId && e.cells > 0);
    const pool = cand.length ? cand : els;
    if (!m || m.points.length < 2) return pool[0]?.nodeId;
    let best = pool[0]?.nodeId, bestSpan = -1;
    for (const e of pool) {
      const a = Math.abs(m.points[0].currents[e.nodeId] ?? 0);
      const b = Math.abs(m.points[m.points.length - 1].currents[e.nodeId] ?? 0);
      const span = a > 0 && b > 0 ? Math.max(a / b, b / a) : 0;
      if (span > bestSpan) { bestSpan = span; best = e.nodeId; }
    }
    return best;
  }, [els, m, p.sweep.readId, p.sweep.sweepId, p.sweep.mode, openId]);

  if (els.length === 0)
    return (
      <div className="panel tight">
        <p className="hint">
          {rich(t("이 단계에는 전극이 없습니다. 레시피에 **전극** 노드를 더하고 마스크로 탐침 자리를 정하세요 — 전류가 흐르려면 최소 둘이 필요합니다."))}
        </p>
      </div>
    );

  const set = (patch: Partial<SweepSetting>) => p.setSweep({ ...p.sweep, ...patch });

  return (
    <div className="panel tight measure">
      <table className="stack els">
        {/*
          머리글이 없어서 전압칸을 "재어진 값"으로 읽는 일이 실제로 있었다.
          인버터에서 출력이 0V로 찍히는 것을 보고 "1.8V가 나와야 하는데"라고
          한 것인데, 그 0은 재어진 값이 아니라 **걸고 있는** 값이었다.
          여기서 한 글자로 갈라 준다 — 열어 둔 줄만 "재어진 값"이다.
        */}
        <thead>
          <tr>
            <th>{t("전극")}</th>
            <th className="num">{t("거는 전압")}</th>
            <th className="num" />
            <th className="num">{t("닿는 칸")}</th>
            <th className="num">{t("전류")}</th>
          </tr>
        </thead>
        <tbody>
          {els.map((e) => {
            const last = m?.points[m.points.length - 1];
            const cur = last?.currents[e.nodeId];
            const isOpen = openId === e.nodeId;
            const isSwept = p.sweep.sweepId === e.nodeId;
            const volt = p.sweep.bias[e.nodeId] ?? e.volts;
            const solved = isOpen ? last?.potentials?.[e.nodeId] : undefined;
            return (
              <tr key={e.nodeId} className={dead(e) ? "dim" : undefined}>
                <td>{e.name}</td>
                <td className="num">
                  {isSwept ? (
                    <span className="dim" title={t("이 전극을 훑는 중입니다")}>
                      {last && Number.isFinite(last.volts) ? `${last.volts.toFixed(2)} V` : t("훑는 중")}
                    </span>
                  ) : isOpen ? (
                    /* 열어 두면 값을 못 건다 — 그게 답이니까. 풀린 값을 보여 준다. */
                    <b title={t("전압을 안 걸고 재기만 합니다 — 이 값은 풀어서 나온 것입니다")}>
                      {solved === undefined ? t("열림") : `${solved.toFixed(2)} V`}
                      {solved !== undefined && <i className="tag">{t("잰 값")}</i>}
                    </b>
                  ) : (
                    <input
                      className="voltbox"
                      type="number" step={0.1} value={volt}
                      onChange={(ev) =>
                        set({ bias: { ...p.sweep.bias, [e.nodeId]: Number(ev.target.value) } })
                      }
                    />
                  )}
                </td>
                <td className="num dim">
                  {isSwept ? t("훑는 중") : isOpen ? t("열어 둠") : ""}
                </td>
                <td className="num dim" title={reachNote(e)}>
                  {reachLabel(e)}
                </td>
                <td className="num">{isOpen ? "—" : fmtI(cur)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <div className="sweeprow">
        <label className="wide">
          <span>{t("무엇을 재나")}</span>
          <select
            data-k="mode"
            value={p.sweep.mode}
            onChange={(e) => set({ mode: e.target.value as SweepSetting["mode"] })}
          >
            <option value="point">{t("한 점 — 지금 조건 그대로")}</option>
            <option value="current">{t("전류 곡선 — 전극 하나를 훑는다")}</option>
            <option value="transfer">{t("전달 곡선 — 하나를 열고 하나를 훑는다")}</option>
          </select>
        </label>

        {p.sweep.mode !== "point" && (
          <>
            <label>
              <span>{t("훑을 전극")}</span>
              <select data-k="sweep" value={p.sweep.sweepId} onChange={(e) => set({ sweepId: e.target.value })}>
                <option value="">{t("— 고르세요 —")}</option>
                {els.map((e) => (
                  <option key={e.nodeId} value={e.nodeId}>{e.name}</option>
                ))}
              </select>
            </label>
            <label className="narrow">
              <span>{t("부터")}</span>
              <input
                type="number" step={0.25} value={p.sweep.from}
                onChange={(e) => set({ from: Number(e.target.value) })}
              />
            </label>
            <label className="narrow">
              <span>{t("까지")}</span>
              <input
                type="number" step={0.25} value={p.sweep.to}
                onChange={(e) => set({ to: Number(e.target.value) })}
              />
            </label>
            <label className="narrow">
              <span>{t("점")}</span>
              <input
                type="number" min={2} max={41} step={1} value={p.sweep.points}
                onChange={(e) => set({ points: Math.round(Number(e.target.value)) })}
              />
            </label>
          </>
        )}

        {p.sweep.mode !== "current" && (
          <label>
            <span>{t("열어 둘 전극")}</span>
            <select data-k="open" value={p.sweep.openId} onChange={(e) => set({ openId: e.target.value })}>
              <option value="">{t("— 없음 (전부 전압을 건다) —")}</option>
              {els
                .filter((e) => e.nodeId !== p.sweep.sweepId)
                .map((e) => (
                  <option key={e.nodeId} value={e.nodeId}>{e.name}</option>
                ))}
            </select>
          </label>
        )}

        {p.sweep.mode === "current" && (
          <label>
            <span>{t("곡선으로 볼 전극")}</span>
            <select data-k="read" value={p.sweep.readId ?? ""} onChange={(e) => set({ readId: e.target.value })}>
              <option value="">{t("— 자동 (가장 크게 변하는 쪽) —")}</option>
              {els.map((e) => (
                <option key={e.nodeId} value={e.nodeId}>{e.name}</option>
              ))}
            </select>
          </label>
        )}
        <button
          className="primary"
          disabled={!!p.measuring || els.length < 2 || (p.sweep.mode !== "point" && !p.sweep.sweepId)}
          onClick={() =>
            p.onRun({
              bias: p.sweep.bias,
              open: openId ? [openId] : [],
              ...(p.sweep.mode !== "point" && p.sweep.sweepId
                ? {
                    sweepId: p.sweep.sweepId,
                    from: p.sweep.from,
                    to: p.sweep.to,
                    points: Math.max(2, Math.min(41, p.sweep.points)),
                  }
                : {}),
            })
          }
        >
          {p.measuring
            ? t("푸는 중 {0}/{1}", p.measuring.index + 1, p.measuring.total)
            : p.sweep.mode === "point"
              ? t("이 조건으로 풀기")
              : t("곡선 그리기")}
        </button>
        {m && (
          <label>
            <span>{t("단면 색칠")}</span>
            <select data-k="paint" value={p.paint} onChange={(e) => p.onPaint(e.target.value as PaintMode)}>
              <option value="none">{t("재질")}</option>
              <option value="voltage">{t("전위 — 어디가 높은가")}</option>
              <option value="current">{t("전류 — 어디로 흐르는가")}</option>
            </select>
          </label>
        )}
      </div>

      <p className="hint modehint">
        {p.sweep.mode === "point" ? (
          <>
            {rich(t("표의 **전압**을 고쳐 조건을 잡고 한 번 풉니다. 곡선은 안 나오고, 그 조건의 **단면 색칠**과 전극별 전류를 봅니다."))}
          </>
        ) : p.sweep.mode === "current" ? (
          <>
            {rich(t("전극 하나의 전압을 훑으며 **전류가 어떻게 변하는지** 봅니다. MOSFET이라면 게이트를 훑어 드레인 전류를 보는 그것입니다."))}
          </>
        ) : (
          <>
            {rich(t("하나는 **열어 두고**(전압을 안 걸고) 다른 하나를 훑습니다. 열어 둔 쪽이 **몇 볼트가 되는지**가 곡선입니다 — 인버터라면 이것이 전달 특성입니다."))}
          </>
        )}
      </p>

      {els.length < 2 && <p className="hint">{t("전류가 흐르려면 전극이 최소 둘이어야 합니다.")}</p>}

      {swept.length > 1 && readId && (
        <IVChart
          points={swept}
          readId={readId}
          label={els.find((e) => e.nodeId === readId)?.name ?? ""}
          volts={readId === openId}
        />
      )}

      {m && m.overlap.length > 0 && (
        <p className="alarm">
          <b>{t("단락입니다.")}</b>{" "}
          {m.overlap
            .map((o) => {
              const a = els.find((e) => e.nodeId === o.a)?.name ?? o.a;
              const b = els.find((e) => e.nodeId === o.b)?.name ?? o.b;
              return t("{0}·{1}가 같은 칸 {2}개를 나눠 가집니다", a, b, o.cells.toLocaleString());
            })
            .join(" · ")}
          {t(". 두 탐침이 한 덩어리에 놓이면 같은 전위에 묶여 전압을 걸 수 없습니다 — 아래 숫자에는 뜻이 없습니다. 탐침을 떨어진 곳으로 옮기거나, 잇는 부분을 끊는 단계를 넣으세요.")}
        </p>
      )}

      {m && els.some(dead) && (
        <p className="alarm">
          {rich(t("**{0}**이(가) 전류가 지나갈 수 없는 곳에 놓였습니다. 마스크 아래가 비었거나 절연체입니다 — 콘택을 여는 단계가 필요합니다.",
            els.filter(dead).map((e) => e.name).join("·")))}
        </p>
      )}

      {m && (
        <p className="voidline">
          {m.ms >= 1000 ? t("{0}초", (m.ms / 1000).toFixed(1)) : `${m.ms}ms`}
          {t(" · 공핍 반폭 {0}복셀", m.depletionW.toFixed(1))}
          {!m.converged && t(" · 일부 점이 끝까지 수렴하지 않았습니다 — 작은 값일수록 못 믿습니다")}
        </p>
      )}

      {m && worstImbalance(m.points) > 0.05 && (
        <p className="alarm">
          <b>{t("들어간 만큼 나오지 않았습니다 ({0}%).", (worstImbalance(m.points) * 100).toFixed(0))}</b>{" "}
          {t("단자 전류의 합은 0이어야 합니다. 그만큼이 어디에도 도착하지 않았다는 뜻이고, 물리가 아니라 덜 수렴한 잔차입니다 — 이 측정의 숫자는 자릿수까지만 믿으세요. 전극을 더 넓게 잡거나 구조를 단순하게 하면 줄어듭니다.")}
        </p>
      )}

      <p className="caveat">
        {rich(t("**정성적 근사입니다.** 전류는 임의 단위이고 실제 소자의 암페어가 아닙니다. 격자를 바꾸면 값도 바뀝니다. 뜻이 있는 것은 **비**입니다 — 정류비, on/off, 그리고 전압을 올릴 때 전류가 어느 쪽으로 움직이는가."))}
      </p>
    </div>
  );
}

type El = { cells: number; live?: number };

/** 스윕 전체에서 가장 나쁜 불균형. 한 점만 나빠도 그 곡선은 못 믿는다. */
function worstImbalance(points: MeasurePoint[]): number {
  let w = 0;
  for (const p of points) if (p.imbalance > w) w = p.imbalance;
  return w;
}

/** 전류가 지나갈 수 있는 칸이 하나도 없는가. */
const dead = (e: El) => e.live === 0;

/**
 * 칸 수를 말로.
 *
 * "0칸"과 "잡히긴 했는데 안 통함"을 갈라야 한다. 탐침은 마스크가 덮은 컬럼의
 * 맨 위 고체를 집으므로, 그 자리가 산화막이면 칸은 잡히되 전류는 못 지나간다.
 * 그때 화면이 그냥 0을 보여 주면 "안 흐른다"와 "안 닿았다"가 구별되지 않는다.
 */
function reachLabel(e: El): string {
  if (e.cells === 0) return t("닿는 곳 없음");
  if (e.live === undefined) return t("{0}칸", e.cells.toLocaleString());
  if (e.live === 0) return t("안 통하는 데 닿음");
  if (e.live < e.cells) return t("{0}칸 통함", e.live.toLocaleString());
  return t("{0}칸", e.cells.toLocaleString());
}
function reachNote(e: El): string {
  if (e.cells === 0) return t("마스크 아래가 비어 있습니다");
  if (e.live === undefined) return t("탐침이 잡은 칸 수입니다. 그중 몇 칸이 실제로 통하는지는 재 봐야 압니다");
  if (e.live === 0)
    return t("탐침이 절연체에 놓였습니다 (산화막 등). 전류가 지나갈 수 없으니 0이 나옵니다 — 흐르지 않는 것이 아니라 닿지 않은 것입니다");
  if (e.live < e.cells) return t("{0}칸 중 {1}칸만 통합니다", e.cells.toLocaleString(), e.live.toLocaleString());
  return "";
}

/** 임의 단위 전류. 자릿수가 널뛰므로 지수로 적는다. */
function fmtI(v: number | undefined): string {
  if (v === undefined || !Number.isFinite(v)) return "";
  const a = Math.abs(v);
  if (a === 0) return "0";
  return (v < 0 ? "−" : "") + a.toExponential(2);
}

/**
 * I–V 곡선.
 *
 * 세로가 로그인 이유: 이 모델이 옳게 보여 주는 것은 자릿수다. 정류비 수천,
 * on/off 수천 — 선형 눈금에서는 off 쪽이 통째로 바닥에 눌려 "0"으로 보이고,
 * 그러면 문턱 아래에서 전류가 어떻게 움직이는지가 사라진다.
 */
/**
 * 스윕 결과를 곡선으로.
 *
 * 두 가지를 그린다. **전류**는 로그 여섯 자릿수 — off 상태가 바닥선에 붙지
 * 않게 하려면 그만큼 필요하다. **전위**는 선형 — 열어 둔 단자의 답이고,
 * 인버터라면 이 곡선이 곧 전달 특성이다. 전류를 로그로, 전위를 선형으로
 * 그리는 것은 취향이 아니라 두 값의 성질이 다르기 때문이다.
 */
function IVChart(p: { points: MeasurePoint[]; readId: string; label: string; volts?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const w = (cv.width = cv.clientWidth * 2);
    const h = (cv.height = 260);
    const ctx = cv.getContext("2d")!;
    ctx.fillStyle = "#0f141b";
    ctx.fillRect(0, 0, w, h);

    const xs = p.points.map((q) => q.volts);
    const val = (q: MeasurePoint) =>
      p.volts ? (q.potentials?.[p.readId] ?? 0) : Math.abs(q.currents[p.readId] ?? 0);
    const ys = p.points.map(val);
    let peak = 0;
    for (const v of ys) peak = Math.max(peak, v);
    if (p.volts) {
      // 전위는 선형 눈금. 폭이 0이면(아무 데도 안 움직였으면) 조금 벌려 준다.
      const lo0 = Math.min(...ys), hi0 = Math.max(...ys);
      const span = hi0 - lo0 || 0.1;
      const lo = lo0 - span * 0.15, hi = hi0 + span * 0.15;
      const xlo0 = Math.min(...xs), xhi0 = Math.max(...xs);
      const pad0 = 40;
      const XX = (v: number) => pad0 + (xhi0 > xlo0 ? (v - xlo0) / (xhi0 - xlo0) : 0.5) * (w - pad0 * 2);
      const YY = (v: number) => h - pad0 - ((v - lo) / (hi - lo)) * (h - pad0 * 2);
      ctx.lineWidth = 2;
      ctx.font = "18px system-ui";
      for (let k = 0; k <= 4; k++) {
        const v = lo + ((hi - lo) * k) / 4;
        const yy = YY(v);
        ctx.strokeStyle = "#243040";
        ctx.beginPath(); ctx.moveTo(pad0, yy); ctx.lineTo(w - pad0, yy); ctx.stroke();
        ctx.fillStyle = "#5b6675";
        ctx.fillText(`${v.toFixed(2)}V`, 4, yy - 5);
      }
      ctx.strokeStyle = "#4da3ff";
      ctx.lineWidth = 4;
      ctx.beginPath();
      p.points.forEach((q, i) => {
        const yy = YY(val(q));
        if (i === 0) ctx.moveTo(XX(q.volts), yy); else ctx.lineTo(XX(q.volts), yy);
      });
      ctx.stroke();
      ctx.fillStyle = "#4da3ff";
      p.points.forEach((q) => {
        ctx.beginPath(); ctx.arc(XX(q.volts), YY(val(q)), 5, 0, Math.PI * 2); ctx.fill();
      });
      ctx.fillStyle = "#7d8794";
      ctx.fillText(`${xlo0} V`, pad0, h - 10);
      ctx.textAlign = "right";
      ctx.fillText(`${xhi0} V`, w - pad0, h - 10);
      ctx.textAlign = "left";
      return;
    }
    if (!(peak > 0)) {
      ctx.fillStyle = "#5b6675";
      ctx.font = "22px system-ui";
      ctx.fillText(t("전류가 흐르지 않았습니다"), 16, h / 2);
      return;
    }

    const xlo = Math.min(...xs);
    const xhi = Math.max(...xs);
    const pad = 40;
    const X = (v: number) => pad + (xhi > xlo ? (v - xlo) / (xhi - xlo) : 0.5) * (w - pad * 2);
    // 여섯 자릿수. 네 자릿수로는 off 상태가 바닥선에 붙어 버린다.
    const DEC = 6;
    const Y = (v: number) => {
      const t = v <= 0 ? 0 : Math.max(0, Math.min(1, (Math.log10(v / peak) + DEC) / DEC));
      return h - pad - t * (h - pad * 2);
    };

    ctx.lineWidth = 2;
    ctx.font = "18px system-ui";
    for (let d = 0; d <= DEC; d++) {
      const yy = Y(peak * Math.pow(10, -d));
      ctx.strokeStyle = "#243040";
      ctx.beginPath();
      ctx.moveTo(pad, yy);
      ctx.lineTo(w - pad, yy);
      ctx.stroke();
      ctx.fillStyle = "#5b6675";
      ctx.fillText((peak * Math.pow(10, -d)).toExponential(0), 4, yy - 5);
    }

    ctx.strokeStyle = "#4da3ff";
    ctx.lineWidth = 4;
    ctx.beginPath();
    p.points.forEach((q, i) => {
      const yy = Y(Math.abs(q.currents[p.readId] ?? 0));
      if (i === 0) ctx.moveTo(X(q.volts), yy);
      else ctx.lineTo(X(q.volts), yy);
    });
    ctx.stroke();

    // 부호가 바뀌는 점은 속을 비운다 — |I|를 그리므로 그러지 않으면 안 보인다.
    p.points.forEach((q) => {
      const cur = q.currents[p.readId] ?? 0;
      const cx = X(q.volts);
      const cy = Y(Math.abs(cur));
      ctx.beginPath();
      ctx.arc(cx, cy, 5, 0, Math.PI * 2);
      if (cur < 0) {
        ctx.fillStyle = "#0f141b";
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.stroke();
      } else {
        ctx.fillStyle = "#4da3ff";
        ctx.fill();
      }
    });

    ctx.fillStyle = "#7d8794";
    ctx.fillText(`${xlo} V`, pad, h - 10);
    ctx.textAlign = "right";
    ctx.fillText(`${xhi} V`, w - pad, h - 10);
    ctx.textAlign = "left";
  }, [p.points, p.readId, p.volts]);

  const a = Math.abs(p.points[0].currents[p.readId] ?? 0);
  const b = Math.abs(p.points[p.points.length - 1].currents[p.readId] ?? 0);
  const ratio = a > 0 && b > 0 ? (b > a ? b / a : a / b) : 0;
  /*
   * 한쪽 끝이 **정확히** 0인 경우가 생긴다 — 그 전압에서는 그 전극에서
   * 다른 전극으로 이어진 길이 아예 없다는 뜻이다(문턱 아래의 MOSFET이 그렇다).
   * 비를 내면 0으로 나누게 되니 "—배"라는 빈 말이 찍혔다. 0이 뜻을 가진
   * 값이므로 그대로 말해 주는 편이 낫다.
   */
  const oneEndZero = (a === 0) !== (b === 0);
  const anyNeg = p.points.some((q) => (q.currents[p.readId] ?? 0) < 0);

  return (
    <div className="ivchart">
      <canvas ref={ref} />
      <p className="voidline">
        {p.volts ? (
          <>
            <b>{p.label}</b> {t("전위 · 선형 눈금 · 양끝")}{" "}
            <b>
              {(p.points[0].potentials?.[p.readId] ?? 0).toFixed(2)}V →{" "}
              {(p.points[p.points.length - 1].potentials?.[p.readId] ?? 0).toFixed(2)}V
            </b>
            {t(" · 전압을 안 건 단자라 전류는 0입니다")}
          </>
        ) : (
          <>
        <b>{p.label}</b> {t("전류 · 로그 여섯 자릿수 ·")}{" "}
        {ratio > 0 ? (
          <>
            {rich(t("양끝 비 **{0}배**", ratio.toLocaleString(undefined, { maximumFractionDigits: 0 })))}
          </>
        ) : oneEndZero ? (
          <b>{t("한쪽 끝이 정확히 0 — 그 전압에서는 이어진 길이 없습니다")}</b>
        ) : (
          <b>{t("양끝 다 0 — 어느 전압에서도 길이 없습니다")}</b>
        )}
        {anyNeg && t(" · 속이 빈 점은 전류가 반대로 흐른 곳입니다")}
          </>
        )}
      </p>
    </div>
  );
}
