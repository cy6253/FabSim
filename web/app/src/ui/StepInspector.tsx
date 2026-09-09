/**
 * 지금 보고 있는 단계의 노브만.
 *
 * 예전 화면은 오른쪽에 패널 다섯 개를 쌓아 두고 그중 하나가 속성이었다.
 * 사용자가 무엇을 만져야 하는지 한눈에 안 보였다. 여기는 **선택한 단계가
 * 가진 노브만** 놓는다. 다른 것은 전부 아래 탭으로 내려갔다.
 *
 * 노브 하나가 가르치는 개념 하나에 대응하므로(fabsim3d-operator-set), 그 개념을
 * 설명하는 문장을 맨 위에 같이 둔다 — 노브를 돌리기 전에 무엇을 보라는 것인지
 * 알아야 한다.
 */
import { useState } from "react";
import { dealGrove } from "../core/ops";
import { dgTableOf, EXPANSION } from "../core/materials";
import { NODE_SPEC_BY_TYPE, optionsFor, resolveMax } from "../core/project/nodes";
import { attachMask, maskOfStep, setNote, setParam } from "../core/project/edit";
import type { Library } from "../core/library";
import { lengthLabel, nmPerVoxelOf, type Project, type RecipeNode } from "../core/project/types";
import { GridFields } from "./GridFields";
import { NumberEntry } from "./NumberEntry";

export function StepInspector(p: {
  project: Project;
  lib: Library;
  node: RecipeNode | null;
  stepNumber: number;
  onChange: (p: Project) => void;
  /** 노브 하나를 바꿔 돌려 보기. 없으면 비교 UI를 안 그린다. */
  onCompare?: (nodeId: string, key: string, value: number) => void;
  onCompareOff?: () => void;
  /** 지금 비교 중인 노브 — "노드id|열쇠". */
  compareKey?: string | null;
  compareChanged?: number;
  onOpenMasks: () => void;
}) {
  if (!p.node) {
    return (
      <aside className="stepinspector">
        <p className="hint">단계를 고르면 여기에 조절할 값이 나옵니다.</p>
      </aside>
    );
  }
  const node = p.node;
  const spec = NODE_SPEC_BY_TYPE[node.type];
  if (!spec) return <aside className="stepinspector" />;

  const set = (key: string, v: number | string | boolean) =>
    p.onChange(setParam(p.project, node.id, key, v));

  const mask = maskOfStep(p.project, node.id);
  const nm = nmPerVoxelOf(p.project);


  return (
    <aside className="stepinspector">
      <header>
        <span className="num">{p.stepNumber}</span>
        <h2>{spec.label}</h2>
      </header>

      {spec.teaches && <p className="teaches">{spec.teaches}</p>}

      {/*
        다이 크기와 격자는 기판을 까는 이 자리에서 정한다.
        레시피 중간에 바꾸면 앞 단계까지 전부 다시 도는 값이라, 시작점에 두는
        것이 순서상으로도 맞다.
      */}
      {node.type === "substrate" && (
        <div className="gridblock">
          <GridFields project={p.project} onChange={p.onChange} showZ />
        </div>
      )}

      {spec.wantsMask && (
        <label className="field">
          <span>
            마스크
            <button className="ghost tiny" onClick={p.onOpenMasks}>편집</button>
          </span>
          <select
            value={mask ?? ""}
            onChange={(e) => p.onChange(attachMask(p.project, node.id, e.target.value || null))}
          >
            <option value="">(전면 개방)</option>
            {p.project.masks.map((m) => (
              <option key={m.id} value={m.id}>{m.name}</option>
            ))}
          </select>
        </label>
      )}

      {/*
        산화는 시간과 두께가 비례하지 않는다(√t에 가깝다). 시간을 몇 초로 할지
        감이 안 오면 돌려 보는 수밖에 없었는데, 돌려 봐야 알 수 있는 값이면
        노브가 아니다. 맨 실리콘 기준 예상 두께를 여기서 미리 보여 준다.

        **2칸 밑으로는 못 내려간다**는 것도 같이 적는다. 산화막은 실리콘을 먹어야
        생기고, 한 칸을 먹으면 부피비만큼 2.17칸이 나온다 — 그게 이 격자에서의
        최소 단위다. 더 얇게 보려면 다이를 줄여 한 칸을 잘게 만들어야 한다.
      */}
      {node.type === "oxidize" && (
        <p className="derived">
          {(() => {
            const t = Number(node.params.seconds);
            const x = dealGrove(String(node.params.condition), t, 0, dgTableOf(p.lib));
            const cells = Math.max(0, Math.round(x));
            return (
              <>
                맨 실리콘에서 <b>≈ {x.toFixed(2)} 복셀</b> ({lengthLabel(x, nm)})
                {cells < 2 && " — 실리콘 한 칸도 못 먹어 아무 일도 안 일어납니다"}
                {cells >= 2 && ` · 격자 최소는 2칸입니다 (한 칸을 먹으면 ${EXPANSION}칸이 나옵니다)`}
              </>
            );
          })()}
        </p>
      )}

      {spec.params.map((prm) => {
        const v = node.params[prm.key];
        if (prm.kind === "number") {
          // "자동"은 숫자가 아니다. 입력칸은 비워 두고 무슨 뜻인지만 적는다 —
          // 값을 넣는 순간 자동이 풀리고, 되돌리려면 버튼을 누른다.
          const isAuto = prm.autoValue !== undefined && Number(v) === prm.autoValue;
          const pmax = resolveMax(prm, p.project.grid, p.lib, node.params);
          const shown = isAuto ? (prm.min + pmax) / 2 : Number(v);
          return (
            <label key={prm.key} className="field" data-param={prm.key}>
              <span>
                {prm.label}
                {isAuto ? (
                  <em className="auto">{prm.autoLabel ?? "자동"}</em>
                ) : (
                  <em>
                    {/* 복셀은 그 자체로는 크기를 안 알려 준다. nm을 같이 적는다. */}
                    {prm.unit === "복셀" && <i className="nm">{lengthLabel(Number(v), nm)}</i>}
                    {prm.autoValue !== undefined && (
                      <button
                        className="ghost tiny"
                        onClick={(e) => { e.preventDefault(); set(prm.key, prm.autoValue!); }}
                        title="자동으로 되돌립니다"
                      >
                        자동
                      </button>
                    )}
                  </em>
                )}
              </span>
              <div className="numrow">
                {/*
                  key를 주면 안 된다. 자동인 칸에 한 글자를 치는 순간 자동이 풀려
                  isAuto가 뒤집히는데, key가 바뀌면 거기서 입력칸이 통째로 새로
                  만들어져 포커스가 끊긴다 — 한 글자밖에 못 친다.
                */}
                <NumberEntry
                  value={Number(v)}
                  min={prm.min}
                  max={pmax}
                  step={prm.step}
                  placeholder={isAuto ? (prm.autoLabel ?? "자동") : undefined}
                  onChange={(n) => set(prm.key, n)}
                />
                {prm.unit && <b className="unit">{prm.unit}</b>}
                <input
                  type="range"
                  className={isAuto ? "auto" : undefined}
                  min={prm.min}
                  max={pmax}
                  step={prm.step}
                  value={shown}
                  onChange={(e) => set(prm.key, Number(e.target.value))}
                />
              </div>
              {prm.help && <small>{prm.help}</small>}
              {p.onCompare && (
                <CompareRow
                  now={Number(v)}
                  step={prm.step}
                  unit={prm.unit}
                  name={prm.label}
                  autoValue={prm.autoValue}
                  autoLabel={prm.autoLabel}
                  active={p.compareKey === `${node.id}|${prm.key}`}
                  changed={p.compareChanged}
                  onRun={(alt) => p.onCompare!(node.id, prm.key, alt)}
                  onOff={p.onCompareOff!}
                />
              )}
            </label>
          );
        }
        if (prm.kind === "select") {
          if (prm.key === "maskId") return null; // 마스크는 위에서 다룬다
          const opts = optionsFor(prm, p.lib);
          return (
            <label key={prm.key} className="field" data-param={prm.key}>
              <span>{prm.label}</span>
              <select value={String(v)} onChange={(e) => set(prm.key, e.target.value)}>
                {opts.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
              {prm.help && <small>{prm.help}</small>}
            </label>
          );
        }
        if (prm.kind === "text") {
          return (
            <label key={prm.key} className="field" data-param={prm.key}>
              <span>{prm.label}</span>
              <input
                type="text"
                value={String(v ?? "")}
                maxLength={prm.maxLength ?? 64}
                onChange={(e) => set(prm.key, e.target.value)}
              />
              {prm.help && <small>{prm.help}</small>}
            </label>
          );
        }
        return (
          <label key={prm.key} className="field row" data-param={prm.key}>
            <input type="checkbox" checked={Boolean(v)} onChange={(e) => set(prm.key, e.target.checked)} />
            <span>{prm.label}</span>
          </label>
        );
      })}

      <label className="field">
        <span>메모</span>
        <textarea
          rows={2}
          value={node.note ?? ""}
          placeholder="여기서 무엇을 보아야 하는지"
          onChange={(e) => p.onChange(setNote(p.project, node.id, e.target.value))}
        />
      </label>
    </aside>
  );
}

/**
 * 노브 하나를 다른 값으로도 돌려 보는 줄.
 *
 * 레시피에 갈래를 만들지 않는다 — 일회성이다. 알고 싶은 것은 대개 "이 값을
 * 이렇게 바꾸면 무엇이 달라지나" 하나뿐이고, 그걸 위해 파일 구조를 늘릴 이유가
 * 없다. 실행기의 서명 캐시가 바뀐 노드 앞을 그대로 재사용하므로(실측 64%
 * 절약) 갈라진 뒤만 다시 돈다.
 */
function CompareRow(p: {
  now: number;
  step: number;
  unit?: string;
  name: string;
  /** "직접 정하지 않음"을 뜻하는 값 (커버리지 −1 등). */
  autoValue?: number;
  autoLabel?: string;
  active: boolean;
  changed?: number;
  onRun: (alt: number) => void;
  onOff: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [alt, setAlt] = useState(() => p.now);
  /*
   * 자동 값(-1 같은 것)을 숫자로 보여 주면 안 된다. 그건 값이 아니라 "방식이
   * 정한 대로"라는 뜻이라, 처음에는 "coverage -1 → 1"로 찍혀서 −1이 무슨
   * 커버리지인가 싶은 문구가 됐다.
   */
  const show = (n: number) =>
    p.autoValue !== undefined && n === p.autoValue
      ? (p.autoLabel ?? "자동")
      : `${n}${p.unit && p.unit !== "복셀" ? p.unit : ""}`;

  if (!open && !p.active)
    return (
      <button
        className="ghost tiny cmp"
        onClick={(e) => { e.preventDefault(); setAlt(p.now); setOpen(true); }}
        title="이 노브만 다른 값으로 돌려 보고, 무엇이 달라지는지 3D에 겹쳐 봅니다"
      >
        다른 값과 비교
      </button>
    );

  return (
    <div className="cmprow">
      <NumberEntry value={alt} min={-1e9} max={1e9} step={p.step} onChange={setAlt} />
      <button
        className="tiny"
        onClick={(e) => { e.preventDefault(); p.onRun(alt); }}
      >
        비교
      </button>
      <button
        className="ghost tiny"
        onClick={(e) => { e.preventDefault(); setOpen(false); p.onOff(); }}
      >
        끄기
      </button>
      {p.active && p.changed !== undefined && (
        <small className="cmpnote">
          {p.name} {show(p.now)} → {show(alt)} ·{" "}
          {p.changed === 0
            ? "이 단계까지는 달라지는 것이 없습니다"
            : `${p.changed.toLocaleString()}칸 다름`}
        </small>
      )}
    </div>
  );
}
