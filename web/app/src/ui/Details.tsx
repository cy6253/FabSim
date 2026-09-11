/**
 * 3D 아래 세부 패널 — 한 번에 하나만.
 *
 * 단면 탭은 걷어냈다. 3D가 절단면에서 같은 것을 제자리에, 맥락과 함께 보여
 * 주게 되면서 2D 단면이 같은 그림을 두 번 그리는 일이 됐기 때문이다.
 * 도핑·변경분 토글은 3D 도구줄로 올라갔고, 프로브 지점은 3D를 클릭해 고른다.
 *
 * 여기 남은 것은 그림이 아니라 읽을거리다: 진단, 도핑 그래프, 프로브.
 * 전부 접혀 있고, 진단에 문제가 있으면 배지가 붙어 볼 이유를 알려 준다.
 */
import { useState } from "react";
import { Profile, Diagnostics, Probe } from "./Panels";
import { Measure, type PaintMode, type SweepSetting } from "./Measure";
import type { Library } from "../core/library";
import type { Diagnostic } from "../core/education/diagnostics";
import type { Measurement, ViewData } from "./useSimulation";
import { t } from "../i18n";

type Tab = "diag" | "doping" | "probe" | "measure";

export function Details(p: {
  view: ViewData;
  lib: Library;
  diagnostics: Diagnostic[];
  step: number;
  onGoTo: (step: number) => void;
  probeX: number;
  sliceY: number;
  donors: number[];
  acceptors: number[];
  nmPerVoxel: number;
  /** 이 단계까지 놓인 전극들. 전극이 없으면 측정 탭이 그걸 짚어 준다. */
  electrodes: { nodeId: string; name: string; volts: number; cells: number }[];
  measurement: Measurement | null;
  measuring: { index: number; total: number } | null;
  sweep: SweepSetting;
  setSweep: (s: SweepSetting) => void;
  onMeasure: (req: { sweepId?: string; from?: number; to?: number; points?: number }) => void;
  paint: PaintMode;
  onPaint: (m: PaintMode) => void;
}) {
  // 기본은 접힘. 3D가 주인공이니 세로를 내주고, 진단 배지가 접힌 채로도
  // 볼 이유가 있는지 알려 준다.
  const [tab, setTab] = useState<Tab | null>(null);

  const errs = p.diagnostics.filter((d) => d.severity === "error").length;
  const warns = p.diagnostics.filter((d) => d.severity === "warn").length;

  const tabs: { id: Tab; label: string; badge?: number; tone?: "err" | "warn" }[] = [
    {
      id: "diag",
      label: t("진단"),
      badge: errs + warns || undefined,
      tone: errs > 0 ? "err" : warns > 0 ? "warn" : undefined,
    },
    { id: "doping", label: t("도핑 그래프") },
    { id: "probe", label: t("프로브") },
    // 전극이 있으면 몇 개인지 배지로 알려 준다 — 레시피에 전극을 놓고도
    // 잴 데가 있다는 걸 모르고 지나가는 것이 이 탭의 가장 큰 위험이다.
    { id: "measure", label: t("측정"), badge: p.electrodes.length || undefined },
  ];

  return (
    <div className="details">
      <div className="tabbar">
        {tabs.map((t) => (
          <button
            key={t.id}
            className={tab === t.id ? "on" : ""}
            onClick={() => setTab(tab === t.id ? null : t.id)}
          >
            {t.label}
            {t.badge !== undefined && <i className={`badge ${t.tone ?? ""}`}>{t.badge}</i>}
          </button>
        ))}

        <span className="spacer" />
        {(tab === "doping" || tab === "probe") && (
          <span className="pickhint">
            {t("지점 x {0} · y {1} — 3D를 클릭해 옮깁니다", p.probeX, p.sliceY)}
          </span>
        )}
        {tab && (
          <button className="ghost" onClick={() => setTab(null)} title={t("접기")}>▾</button>
        )}
      </div>

      {tab === "diag" && <Diagnostics items={p.diagnostics} step={p.step} onGoTo={p.onGoTo} />}

      {tab === "doping" && (
        <div className="tabbody">
          <Profile
            view={p.view}
            lib={p.lib}
            x={p.probeX}
            y={p.sliceY}
            donors={p.donors}
            acceptors={p.acceptors}
          />
        </div>
      )}

      {tab === "probe" && (
        <div className="tabbody">
          <Probe view={p.view} lib={p.lib} x={p.probeX} y={p.sliceY} nmPerVoxel={p.nmPerVoxel} />
        </div>
      )}

      {tab === "measure" && (
        <div className="tabbody">
          <Measure
            electrodes={p.electrodes}
            measurement={p.measurement}
            measuring={p.measuring}
            sweep={p.sweep}
            setSweep={p.setSweep}
            onRun={p.onMeasure}
            paint={p.paint}
            onPaint={p.onPaint}
          />
        </div>
      )}
    </div>
  );
}
