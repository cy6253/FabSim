/**
 * 레시피 — 세로 단계 목록.
 *
 * 노드 그래프를 기본 화면에서 뺐다. 이유는 두 가지다.
 *
 * ① **공정은 순서다.** 거의 모든 레시피가 직선이고, 직선은 그래프보다 목록으로
 *    읽는 게 훨씬 빠르다. 처음 보는 사람이 "1번부터 아래로 내려가는구나"를
 *    설명 없이 안다.
 * ② **선택과 시점이 원래 같은 것이었다.** 예전 화면은 "선택한 노드"와 "보고 있는
 *    단계"가 따로 놀아서 사용자가 둘을 각각 조작해야 했다. 목록에서 한 줄을
 *    누르면 그게 곧 선택이자 시점이다.
 *
 * 노드 에디터는 없앴다. 분기를 만드는 유일한 화면이었지만 실제로는 아무도
 * 안 썼고, 그 하나 때문에 @xyflow가 번들에 들어와 있었다. **실행 모델은 그대로
 * 분기를 지원한다** — 갈래가 든 프로젝트 파일은 여전히 열리고 돌아간다(가장 긴
 * 갈래를 고른다). 화면에서 새로 만들 수 없을 뿐이다.
 */
import { useState } from "react";
import { NODE_SPECS, summarize } from "../core/project/nodes";
import { maskOfStep } from "../core/project/edit";
import type { Project } from "../core/project/types";
import type { StepMeta } from "../worker/protocol";
import { t } from "../i18n";
import { rich } from "./rich";

export interface RecipeListProps {
  project: Project;
  /** 실행 순서대로의 공정 단계 (마스크 노드 제외). */
  chain: { id: string; label: string; note?: string }[];
  meta: (StepMeta | undefined)[];
  step: number;
  onStep: (i: number) => void;
  onAdd: (type: string) => void;
  onRemove: (id: string) => void;
  onMove: (id: string, dir: -1 | 1) => void;
  /** 단계별 진단 수 — 문제가 있는 줄에 표시한다. */
  issues: Record<number, { error: number; warn: number }>;
}

/** 카탈로그를 분류별로 묶는다. 12개를 한 줄로 늘어놓으면 못 찾는다. */
const GROUPED = NODE_SPECS.filter((s) => !s.asset).reduce<Record<string, typeof NODE_SPECS>>(
  (acc, s) => {
    (acc[s.category] ??= []).push(s);
    return acc;
  },
  {},
);

export function RecipeList(p: RecipeListProps) {
  const [adding, setAdding] = useState(false);

  return (
    <div className="recipe">
      <header>
        <h2>{t("레시피")}</h2>
      </header>

      <ol className="steps">
        {p.chain.map((c, i) => {
          const node = p.project.nodes.find((n) => n.id === c.id);
          const summary = node ? summarize(node.type, node.params) : "";
          const mask = node ? maskOfStep(p.project, node.id) : null;
          const maskName = mask ? p.project.masks.find((m) => m.id === mask)?.name : null;
          const iss = p.issues[i];
          const on = i === p.step;
          return (
            <li key={c.id} className={`step${on ? " on" : ""}`} onClick={() => p.onStep(i)}>
              <span className="num">{i + 1}</span>
              <span className="steptext">
                <span className="name">
                  <span className="labeltext">{c.label}</span>
                  {summary && <em>{summary}</em>}
                </span>
                {maskName && <span className="maskchip">🞑 {maskName}</span>}
              </span>
              {iss && (iss.error > 0 || iss.warn > 0) && (
                <span className={`dot ${iss.error > 0 ? "err" : "warn"}`} title={t("진단이 있습니다")} />
              )}
              {on && (
                <span className="rowtools" onClick={(e) => e.stopPropagation()}>
                  <button onClick={() => p.onMove(c.id, -1)} disabled={i === 0} title={t("위로")}>↑</button>
                  <button onClick={() => p.onMove(c.id, 1)} disabled={i === p.chain.length - 1} title={t("아래로")}>↓</button>
                  <button className="del" onClick={() => p.onRemove(c.id)} title={t("이 단계 삭제")}>✕</button>
                </span>
              )}
            </li>
          );
        })}
      </ol>

      {p.chain.length === 0 && (
        <p className="empty">
          {t("아직 단계가 없습니다.")}
          <br />
          {rich(t("아래에서 **기판**부터 추가해 보세요."))}
        </p>
      )}

      <div className="addwrap">
        <button className="add" onClick={() => setAdding((v) => !v)}>
          {adding ? t("닫기") : t("+ 단계 추가")}
        </button>
        {adding && (
          <div className="addmenu">
            {Object.entries(GROUPED).map(([cat, specs]) => (
              <div key={cat} className="addgroup">
                <span className="cat">{t(cat)}</span>
                {specs.map((s) => (
                  <button
                    key={s.type}
                    onClick={() => {
                      p.onAdd(s.type);
                      setAdding(false);
                    }}
                    title={s.teaches}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
