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

/** 측정을 마친 뒤 단면을 무엇으로 칠할까. */
export type PaintMode = "none" | "voltage" | "current";

export interface SweepSetting {
  sweepId: string;
  from: number;
  to: number;
  points: number;
  /** 곡선으로 그릴 전극. 빈 값이면 자동으로 고른다. */
  readId?: string;
}

export function Measure(p: {
  electrodes: { nodeId: string; name: string; volts: number; cells: number }[];
  measurement: Measurement | null;
  measuring: { index: number; total: number } | null;
  sweep: SweepSetting;
  setSweep: (s: SweepSetting) => void;
  onRun: (req: { sweepId?: string; from?: number; to?: number; points?: number }) => void;
  /** 단면을 무엇으로 칠하고 있는가. 측정을 마쳐야 고를 수 있다. */
  paint: PaintMode;
  onPaint: (m: PaintMode) => void;
}) {
  const els = p.electrodes;
  const m = p.measurement;
  const swept = m?.sweepId ? m.points : [];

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
  }, [els, m, p.sweep.readId, p.sweep.sweepId]);

  if (els.length === 0)
    return (
      <div className="panel tight">
        <p className="hint">
          이 단계에는 전극이 없습니다. 레시피에 <b>전극</b> 노드를 더하고 마스크로
          탐침 자리를 정하세요 — 전류가 흐르려면 최소 둘이 필요합니다.
        </p>
      </div>
    );

  const set = (patch: Partial<SweepSetting>) => p.setSweep({ ...p.sweep, ...patch });

  return (
    <div className="panel tight measure">
      <table className="stack els">
        <tbody>
          {els.map((e) => {
            const last = m?.points[m.points.length - 1];
            const cur = last?.currents[e.nodeId];
            return (
              <tr key={e.nodeId} className={e.cells === 0 ? "dim" : undefined}>
                <td>{e.name}</td>
                <td className="num">
                  {m?.sweepId === e.nodeId && last && Number.isFinite(last.volts)
                    ? `${last.volts.toFixed(2)} V`
                    : `${e.volts} V`}
                </td>
                <td className="num dim">
                  {e.cells === 0 ? "닿는 곳 없음" : `${e.cells.toLocaleString()}칸`}
                </td>
                <td className="num">{fmtI(cur)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <div className="sweeprow">
        <label>
          <span>훑을 전극</span>
          <select value={p.sweep.sweepId} onChange={(e) => set({ sweepId: e.target.value })}>
            <option value="">— 레시피의 전압 그대로 한 점 —</option>
            {els.map((e) => (
              <option key={e.nodeId} value={e.nodeId}>{e.name}</option>
            ))}
          </select>
        </label>
        {p.sweep.sweepId && (
          <>
            <label className="narrow">
              <span>부터</span>
              <input
                type="number" step={0.25} value={p.sweep.from}
                onChange={(e) => set({ from: Number(e.target.value) })}
              />
            </label>
            <label className="narrow">
              <span>까지</span>
              <input
                type="number" step={0.25} value={p.sweep.to}
                onChange={(e) => set({ to: Number(e.target.value) })}
              />
            </label>
            <label className="narrow">
              <span>점</span>
              <input
                type="number" min={2} max={41} step={1} value={p.sweep.points}
                onChange={(e) => set({ points: Math.round(Number(e.target.value)) })}
              />
            </label>
          </>
        )}
        {p.sweep.sweepId && (
          <label>
            <span>곡선으로 볼 전극</span>
            <select value={p.sweep.readId ?? ""} onChange={(e) => set({ readId: e.target.value })}>
              <option value="">— 자동 (가장 크게 변하는 쪽) —</option>
              {els.map((e) => (
                <option key={e.nodeId} value={e.nodeId}>{e.name}</option>
              ))}
            </select>
          </label>
        )}
        <button
          className="primary"
          disabled={!!p.measuring || els.length < 2}
          onClick={() =>
            p.onRun(
              p.sweep.sweepId
                ? {
                    sweepId: p.sweep.sweepId,
                    from: p.sweep.from,
                    to: p.sweep.to,
                    points: Math.max(2, Math.min(41, p.sweep.points)),
                  }
                : {},
            )
          }
        >
          {p.measuring ? `푸는 중 ${p.measuring.index + 1}/${p.measuring.total}` : "전류 풀기"}
        </button>
        {m && (
          <label>
            <span>단면 색칠</span>
            <select value={p.paint} onChange={(e) => p.onPaint(e.target.value as PaintMode)}>
              <option value="none">재질</option>
              <option value="voltage">전위 — 어디가 높은가</option>
              <option value="current">전류 — 어디로 흐르는가</option>
            </select>
          </label>
        )}
      </div>

      {els.length < 2 && <p className="hint">전류가 흐르려면 전극이 최소 둘이어야 합니다.</p>}

      {swept.length > 1 && readId && (
        <IVChart
          points={swept}
          readId={readId}
          label={els.find((e) => e.nodeId === readId)?.name ?? ""}
        />
      )}

      {m && (
        <p className="voidline">
          {m.ms >= 1000 ? `${(m.ms / 1000).toFixed(1)}초` : `${m.ms}ms`} · 공핍 반폭{" "}
          {m.depletionW.toFixed(1)}복셀
          {!m.converged && " · 일부 점이 끝까지 수렴하지 않았습니다 — 누설이 실제보다 크게 나옵니다"}
        </p>
      )}

      <p className="caveat">
        <b>정성적 근사입니다.</b> 전류는 임의 단위이고 실제 소자의 암페어가 아닙니다.
        격자를 바꾸면 값도 바뀝니다. 뜻이 있는 것은 <b>비</b>입니다 — 정류비, on/off,
        그리고 전압을 올릴 때 전류가 어느 쪽으로 움직이는가.
      </p>
    </div>
  );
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
function IVChart(p: { points: MeasurePoint[]; readId: string; label: string }) {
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
    const ys = p.points.map((q) => Math.abs(q.currents[p.readId] ?? 0));
    let peak = 0;
    for (const v of ys) peak = Math.max(peak, v);
    if (!(peak > 0)) {
      ctx.fillStyle = "#5b6675";
      ctx.font = "22px system-ui";
      ctx.fillText("전류가 흐르지 않았습니다", 16, h / 2);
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
  }, [p.points, p.readId]);

  const a = Math.abs(p.points[0].currents[p.readId] ?? 0);
  const b = Math.abs(p.points[p.points.length - 1].currents[p.readId] ?? 0);
  const ratio = a > 0 && b > 0 ? (b > a ? b / a : a / b) : 0;
  const anyNeg = p.points.some((q) => (q.currents[p.readId] ?? 0) < 0);

  return (
    <div className="ivchart">
      <canvas ref={ref} />
      <p className="voidline">
        <b>{p.label}</b> 전류 · 로그 여섯 자릿수 · 양끝 비{" "}
        <b>{ratio > 0 ? ratio.toLocaleString(undefined, { maximumFractionDigits: 0 }) : "—"}배</b>
        {anyNeg && " · 속이 빈 점은 전류가 반대로 흐른 곳입니다"}
      </p>
    </div>
  );
}
