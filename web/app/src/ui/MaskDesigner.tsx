/**
 * 마스크 디자이너.
 *
 * 설계 검토에서 "브러시보다 사각형·다각형·스냅이 중요하다"고 정했다. 실제
 * 레티클은 자유곡선이 아니라 직선으로 된 도형이고, 학생이 손으로 칠하면 가장자리가
 * 들쭉날쭉해져 정렬 오차 실습이 무의미해진다.
 *
 * 마스크는 프로젝트에 함께 저장되므로 여기서 만든 것이 파일 하나로 배포된다.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  fieldLabel, nmPerVoxelOf, packMask, unpackMask, type MaskAsset, type Project,
} from "../core/project/types";
import { t } from "../i18n";

type Tool = "rect" | "ellipse" | "poly";

export interface MaskDesignerProps {
  project: Project;
  onChange: (p: Project) => void;
  onClose: () => void;
}

/** 겹쳐 보는 마스크의 색. 편집 중인 마스크(밝은 상아색)와 안 겹치게 골랐다. */
const REF_COLORS = ["#4a9edd", "#c98a3f", "#63b58a", "#b07ad0", "#d0655f", "#5fb8c9"];

/** 화면 표시 배율 — 마스크는 격자 하나가 1픽셀이라 그대로 두면 너무 작다. */
function pickScale(w: number, h: number): number {
  return Math.max(2, Math.min(8, Math.floor(900 / Math.max(w, 1)), Math.floor(420 / Math.max(h, 1))));
}

export function MaskDesigner({ project, onChange, onClose }: MaskDesignerProps) {
  const [selId, setSelId] = useState<string | null>(project.masks[0]?.id ?? null);
  const [tool, setTool] = useState<Tool>("rect");
  const [snap, setSnap] = useState(4);
  const [subtract, setSubtract] = useState(false);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [poly, setPoly] = useState<[number, number][]>([]);
  /** 밑에 깔아 볼 다른 마스크들. 정렬의 기준이 되므로 기본은 전부 켜 둔다. */
  const [refsOff, setRefsOff] = useState<Set<string>>(new Set());
  const canvasRef = useRef<HTMLCanvasElement>(null);

  /** 확대 배율. null이면 화면에 맞춰 자동으로 고른다. */
  const [zoom, setZoom] = useState<number | null>(null);

  const asset = project.masks.find((m) => m.id === selId) ?? null;
  const px = useMemo(() => (asset ? unpackMask(asset) : null), [asset]);
  const fit = asset ? pickScale(asset.w, asset.h) : 4;
  const scale = zoom ?? fit;

  /**
   * 겹쳐 볼 마스크들.
   *
   * 정렬 오차 실습을 하려면 **무엇에 맞추는지**가 보여야 한다. 게이트를 액티브
   * 영역에 맞추는 것이 리소그래피가 하는 일인데, 한 장씩 따로 그리면 그 관계가
   * 화면 어디에도 없다. 밑에 깔아 두기만 하고 원본은 서로 안 섞는다.
   */
  const refs = useMemo(
    () =>
      project.masks
        .filter((m) => m.id !== selId && !refsOff.has(m.id))
        .map((m, i) => ({ m, px: unpackMask(m), color: REF_COLORS[i % REF_COLORS.length] })),
    [project.masks, selId, refsOff],
  );

  /** 편집 결과를 프로젝트에 되돌린다. */
  const commit = (next: Uint8Array) => {
    if (!asset) return;
    onChange({
      ...project,
      masks: project.masks.map((m) =>
        m.id === asset.id ? packMask(m.id, m.name, m.w, m.h, next) : m,
      ),
    });
  };

  const snapTo = (v: number) => (snap <= 1 ? v : Math.round(v / snap) * snap);

  /* ------------------------------------------------------------------ 그리기 */
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || !asset || !px) return;
    cv.width = asset.w * scale;
    cv.height = asset.h * scale;
    const ctx = cv.getContext("2d")!;
    ctx.fillStyle = "#10151d";
    ctx.fillRect(0, 0, cv.width, cv.height);

    // ① 참조 마스크를 먼저 깐다. 크기가 다르면 최근접으로 늘려 맞춘다 —
    //    실행할 때 코어가 하는 것과 같은 방식이라 화면과 결과가 어긋나지 않는다.
    for (const r of refs) {
      ctx.fillStyle = r.color;
      ctx.globalAlpha = 0.28;
      for (let y = 0; y < asset.h; y++) {
        const sy = Math.min(r.m.h - 1, Math.floor((y * r.m.h) / asset.h));
        for (let x = 0; x < asset.w; x++) {
          const sx = Math.min(r.m.w - 1, Math.floor((x * r.m.w) / asset.w));
          if (r.px[sx + r.m.w * sy]) ctx.fillRect(x * scale, y * scale, scale, scale);
        }
      }
      ctx.globalAlpha = 1;
    }

    // ② 열린 곳(1)이 빛이 지나가는 곳이다. 편집 중인 마스크가 맨 위에 온다.
    ctx.fillStyle = "#e8e3d4";
    for (let y = 0; y < asset.h; y++)
      for (let x = 0; x < asset.w; x++)
        if (px[x + asset.w * y]) ctx.fillRect(x * scale, y * scale, scale, scale);

    /*
     * 격자선 두 겹.
     *
     * 예전에는 스냅 격자만 그렸다. 그러면 기본값 4에서 네 칸짜리 사각형이 "한
     * 칸"으로 읽힌다 — 실제로 한 칸은 그 1/4이고, 마스크가 담을 수 있는 가장
     * 작은 패턴도 그 크기다. 손으로 그린 것보다 잘아 보이는 도형을 만나면
     * "격자보다 작은 것을 그렸다"고 오해하게 된다. 그런 일은 일어날 수 없다 —
     * 마스크 한 칸이 곧 복셀 한 칸이다.
     *
     * 그래서 진짜 칸을 흐리게 먼저 깔고, 스냅 격자를 그 위에 진하게 얹는다.
     * 둘의 관계가 눈에 보이면 스냅을 1로 내리면 된다는 것도 같이 보인다.
     */
    const lines = (step: number, style: string) => {
      ctx.strokeStyle = style;
      ctx.lineWidth = 1;
      for (let x = 0; x <= asset.w; x += step) {
        ctx.beginPath(); ctx.moveTo(x * scale, 0); ctx.lineTo(x * scale, cv.height); ctx.stroke();
      }
      for (let y = 0; y <= asset.h; y += step) {
        ctx.beginPath(); ctx.moveTo(0, y * scale); ctx.lineTo(cv.width, y * scale); ctx.stroke();
      }
    };
    // 한 칸이 5픽셀은 되어야 선이 칸을 덮어 버리지 않는다.
    if (scale >= 5) lines(1, "rgba(120,140,165,0.10)");
    if (snap > 1 && scale >= 3) lines(snap, "rgba(120,140,165,0.30)");

    // 진행 중인 도형
    ctx.strokeStyle = subtract ? "#e5675f" : "#4a9edd";
    ctx.lineWidth = 2;
    if (drag) {
      const x = Math.min(drag.x0, drag.x1), y = Math.min(drag.y0, drag.y1);
      const w = Math.abs(drag.x1 - drag.x0), h = Math.abs(drag.y1 - drag.y0);
      if (tool === "ellipse") {
        ctx.beginPath();
        ctx.ellipse((x + w / 2) * scale, (y + h / 2) * scale, (w / 2) * scale, (h / 2) * scale, 0, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.strokeRect(x * scale, y * scale, w * scale, h * scale);
      }
    }
    if (poly.length > 0) {
      ctx.beginPath();
      poly.forEach(([x, y], i) =>
        i === 0 ? ctx.moveTo(x * scale, y * scale) : ctx.lineTo(x * scale, y * scale),
      );
      ctx.stroke();
      for (const [x, y] of poly) {
        ctx.fillStyle = "#4a9edd";
        ctx.fillRect(x * scale - 2, y * scale - 2, 5, 5);
      }
    }
  }, [asset, px, scale, snap, drag, poly, subtract, refs, tool]);

  /* ------------------------------------------------------------------ 입력 */
  const toGrid = (e: React.MouseEvent<HTMLCanvasElement>): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect();
    return [
      snapTo(Math.round((e.clientX - r.left) / scale)),
      snapTo(Math.round((e.clientY - r.top) / scale)),
    ];
  };

  const fillRect = (x0: number, y0: number, x1: number, y1: number) => {
    if (!asset || !px) return;
    const next = px.slice();
    const [ax, bx] = x0 < x1 ? [x0, x1] : [x1, x0];
    const [ay, by] = y0 < y1 ? [y0, y1] : [y1, y0];
    for (let y = Math.max(0, ay); y < Math.min(asset.h, by); y++)
      for (let x = Math.max(0, ax); x < Math.min(asset.w, bx); x++)
        next[x + asset.w * y] = subtract ? 0 : 1;
    commit(next);
  };

  /**
   * 끈 상자에 내접하는 타원을 채운다.
   *
   * 콘택홀도 채널홀도 실제로는 원이다. 사각형과 다각형만으로는 근사밖에 안 되고,
   * 다각형으로 원을 흉내 내려면 꼭짓점을 열 몇 번 찍어야 한다.
   *
   * 판정은 **칸 중심**으로 한다. 모서리로 재면 경계에 걸친 칸이 한 줄 더 붙어
   * 반지름이 반 칸씩 커진다 — 채널홀처럼 몇 칸 안 되는 도형에서는 그게 큰 차이다.
   */
  const fillEllipse = (x0: number, y0: number, x1: number, y1: number) => {
    if (!asset || !px) return;
    const [ax, bx] = x0 < x1 ? [x0, x1] : [x1, x0];
    const [ay, by] = y0 < y1 ? [y0, y1] : [y1, y0];
    const rx = (bx - ax) / 2, ry = (by - ay) / 2;
    if (rx <= 0 || ry <= 0) return;
    const cx = ax + rx, cy = ay + ry;
    const next = px.slice();
    for (let y = Math.max(0, Math.floor(ay)); y < Math.min(asset.h, Math.ceil(by)); y++)
      for (let x = Math.max(0, Math.floor(ax)); x < Math.min(asset.w, Math.ceil(bx)); x++) {
        const dx = (x + 0.5 - cx) / rx, dy = (y + 0.5 - cy) / ry;
        if (dx * dx + dy * dy <= 1) next[x + asset.w * y] = subtract ? 0 : 1;
      }
    commit(next);
  };

  /** 짝수-홀수 규칙으로 다각형을 채운다. 볼록·오목 다 된다. */
  const fillPoly = (pts: [number, number][]) => {
    if (!asset || !px || pts.length < 3) return;
    const next = px.slice();
    for (let y = 0; y < asset.h; y++) {
      const xs: number[] = [];
      for (let i = 0; i < pts.length; i++) {
        const [x1, y1] = pts[i];
        const [x2, y2] = pts[(i + 1) % pts.length];
        if (y1 === y2) continue;
        const yc = y + 0.5;
        if (yc < Math.min(y1, y2) || yc >= Math.max(y1, y2)) continue;
        xs.push(x1 + ((yc - y1) / (y2 - y1)) * (x2 - x1));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2)
        for (let x = Math.max(0, Math.ceil(xs[k])); x < Math.min(asset.w, Math.ceil(xs[k + 1])); x++)
          next[x + asset.w * y] = subtract ? 0 : 1;
    }
    commit(next);
  };

  /* ------------------------------------------------------------ 마스크 관리 */
  const addMask = () => {
    const id = `m${Date.now().toString(36)}`;
    const w = project.grid.nx, h = project.grid.ny;
    const m: MaskAsset = packMask(id, t("마스크 {0}", project.masks.length + 1), w, h, new Uint8Array(w * h));
    onChange({ ...project, masks: [...project.masks, m] });
    setSelId(id);
  };

  const removeMask = () => {
    if (!asset) return;
    onChange({ ...project, masks: project.masks.filter((m) => m.id !== asset.id) });
    setSelId(project.masks.find((m) => m.id !== asset.id)?.id ?? null);
  };

  /**
   * 마스크를 격자 크기에 맞춰 다시 뜬다.
   *
   * 마스크는 격자와 크기가 달라도 실행할 때 늘려 쓰지만, 그러면 그린 것보다
   * 거칠어지거나 뭉개진다. 격자를 바꾼 뒤 여기서 한 번 맞춰 두면 화면에서
   * 보는 것이 그대로 결과가 된다.
   */
  const resample = () => {
    if (!asset || !px) return;
    const { nx, ny } = project.grid;
    if (asset.w === nx && asset.h === ny) return;
    const next = new Uint8Array(nx * ny);
    for (let y = 0; y < ny; y++) {
      const sy = Math.min(asset.h - 1, Math.floor((y * asset.h) / ny));
      for (let x = 0; x < nx; x++) {
        const sx = Math.min(asset.w - 1, Math.floor((x * asset.w) / nx));
        next[x + nx * y] = px[sx + asset.w * sy];
      }
    }
    onChange({
      ...project,
      masks: project.masks.map((m) =>
        m.id === asset.id ? packMask(m.id, m.name, nx, ny, next) : m,
      ),
    });
    setZoom(null);
  };

  const transform = (fn: (v: number) => number) => {
    if (!px) return;
    const next = px.slice();
    for (let i = 0; i < next.length; i++) next[i] = fn(next[i]);
    commit(next);
  };

  const exportPNG = () => {
    if (!asset || !px) return;
    const cv = document.createElement("canvas");
    cv.width = asset.w; cv.height = asset.h;
    const ctx = cv.getContext("2d")!;
    const id = ctx.createImageData(asset.w, asset.h);
    for (let i = 0; i < px.length; i++) {
      const v = px[i] ? 255 : 0;
      id.data[i * 4] = v; id.data[i * 4 + 1] = v; id.data[i * 4 + 2] = v; id.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(id, 0, 0);
    cv.toBlob((b) => {
      if (!b) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(b);
      a.download = `${asset.name.replace(/\s+/g, "_")}.png`;
      a.click();
      URL.revokeObjectURL(a.href);
    }, "image/png");
  };

  /** PNG를 읽어 밝기 임계값으로 이진화한다. 흰 곳이 열린 곳. */
  const importPNG = (file: File) => {
    if (!asset) return;
    const img = new Image();
    img.onload = () => {
      const cv = document.createElement("canvas");
      cv.width = asset.w; cv.height = asset.h;
      const ctx = cv.getContext("2d")!;
      ctx.drawImage(img, 0, 0, asset.w, asset.h);
      const d = ctx.getImageData(0, 0, asset.w, asset.h).data;
      const next = new Uint8Array(asset.w * asset.h);
      for (let i = 0; i < next.length; i++)
        next[i] = (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3 > 127 ? 1 : 0;
      commit(next);
      URL.revokeObjectURL(img.src);
    };
    img.src = URL.createObjectURL(file);
  };

  const openCells = px ? px.reduce((a, b) => a + b, 0) : 0;

  return (
    <div className="modal" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal-box wide">
        <header>
          <h2>{t("마스크 디자이너")}</h2>
          <button onClick={onClose}>{t("닫기")}</button>
        </header>

        <div className="masktools">
          {/* 마스크 한 칸 = 격자 한 칸이다. 예전에는 여기서 격자를 늘릴 수 있었는데,
              다이 크기는 마스크가 아니라 웨이퍼의 성질이라 기판 단계로 옮겼다.
              대신 지금 무엇을 그리고 있는지는 여기서 바로 보여야 한다. */}
          <span className="menurow dim" title={t("다이 크기와 격자는 기판 단계에서 정합니다")}>
            {t("{0}×{1}칸 · {2}", project.grid.nx, project.grid.ny, fieldLabel(project.grid, nmPerVoxelOf(project)))}
          </span>
          <span className="spacer" />
          <select value={selId ?? ""} onChange={(e) => setSelId(e.target.value || null)}>
            {project.masks.length === 0 && <option value="">{t("(마스크 없음)")}</option>}
            {project.masks.map((m) => (
              <option key={m.id} value={m.id}>{m.name} · {m.w}×{m.h}</option>
            ))}
          </select>
          <button onClick={addMask}>{t("새 마스크")}</button>
          {asset && (
            <>
              <input
                className="name"
                value={asset.name}
                onChange={(e) =>
                  onChange({
                    ...project,
                    masks: project.masks.map((m) =>
                      m.id === asset.id ? { ...m, name: e.target.value } : m,
                    ),
                  })
                }
              />
              <button className="danger" onClick={removeMask}>{t("삭제")}</button>
            </>
          )}
        </div>

        {asset ? (
          <>
            <div className="masktools">
              <label className="toggle">
                <input type="radio" checked={tool === "rect"} onChange={() => { setTool("rect"); setPoly([]); }} />
                {t("사각형")}
              </label>
              <label className="toggle" title={t("끌어서 타원. Shift를 누르면 정원이 된다")}>
                <input
                  type="radio"
                  checked={tool === "ellipse"}
                  onChange={() => { setTool("ellipse"); setPoly([]); }}
                />
                {t("원형")}
              </label>
              <label className="toggle">
                <input type="radio" checked={tool === "poly"} onChange={() => setTool("poly")} />
                {t("다각형")}
              </label>
              <label className="toggle">
                <input type="checkbox" checked={subtract} onChange={(e) => setSubtract(e.target.checked)} />
                {t("지우기")}
              </label>
              <label
                className="slider"
                title={t("그리는 도형이 몇 칸 단위로 맞춰지는지. 1로 내리면 한 칸(=복셀 하나)씩 그린다 — 마스크가 담을 수 있는 가장 잘은 크기다")}
              >
                {t("스냅")} {snap === 1 ? t("한 칸") : t("{0}칸", snap)}
                <input type="range" min={1} max={16} value={snap} onChange={(e) => setSnap(Number(e.target.value))} />
              </label>
              <label className="slider" title={t("한 칸을 몇 픽셀로 볼지. 격자가 촘촘하면 키워서 그린다")}>
                {t("확대")} {scale}×
                <input
                  type="range" min={1} max={16} value={scale}
                  onChange={(e) => setZoom(Number(e.target.value))}
                />
              </label>
              <span className="spacer" />
              <button onClick={() => transform((v) => (v ? 0 : 1))}>{t("반전")}</button>
              <button onClick={() => transform(() => 0)}>{t("비우기")}</button>
              <button onClick={exportPNG}>{t("PNG 내보내기")}</button>
              <label className="filebtn">
                {t("PNG 가져오기")}
                <input
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(e) => e.target.files?.[0] && importPNG(e.target.files[0])}
                />
              </label>
            </div>

            {project.masks.length > 1 && (
              <div className="masktools refbar">
                <span className="hint">{t("겹쳐 보기")}</span>
                {project.masks
                  .filter((m) => m.id !== selId)
                  .map((m, i) => {
                    const on = !refsOff.has(m.id);
                    return (
                      <button
                        key={m.id}
                        className={`chip${on ? "" : " off"}`}
                        title={on ? t("숨깁니다") : t("다시 깝니다")}
                        onClick={() =>
                          setRefsOff((prev) => {
                            const n = new Set(prev);
                            if (n.has(m.id)) n.delete(m.id);
                            else n.add(m.id);
                            return n;
                          })
                        }
                      >
                        <i style={{ background: REF_COLORS[i % REF_COLORS.length] }} />
                        {m.name}
                      </button>
                    );
                  })}
              </div>
            )}

            <div className="maskcanvas">
              <canvas
                ref={canvasRef}
                onMouseDown={(e) => {
                  const [x, y] = toGrid(e);
                  if (tool === "poly") setPoly((prev) => [...prev, [x, y]]);
                  else setDrag({ x0: x, y0: y, x1: x, y1: y });
                }}
                onMouseMove={(e) => {
                  if (!drag) return;
                  let [x, y] = toGrid(e);
                  if (e.shiftKey) {
                    // 가로세로를 같게 묶는다 — 원형이면 정원, 사각형이면 정사각.
                    // 스냅을 거친 값에서 묶으므로 격자를 벗어나지 않는다.
                    const dx = x - drag.x0, dy = y - drag.y0;
                    const d = Math.max(Math.abs(dx), Math.abs(dy));
                    x = drag.x0 + (dx < 0 ? -d : d);
                    y = drag.y0 + (dy < 0 ? -d : d);
                  }
                  setDrag({ ...drag, x1: x, y1: y });
                }}
                onMouseUp={() => {
                  // 놓는 자리를 다시 재지 않고 끌던 값을 그대로 쓴다.
                  // 다시 재면 Shift로 묶어 둔 것이 마지막 순간에 풀린다.
                  if (!drag) return;
                  if (tool === "ellipse") fillEllipse(drag.x0, drag.y0, drag.x1, drag.y1);
                  else if (tool === "rect") fillRect(drag.x0, drag.y0, drag.x1, drag.y1);
                  setDrag(null);
                }}
                onDoubleClick={() => {
                  if (tool !== "poly") return;
                  fillPoly(poly);
                  setPoly([]);
                }}
              />
            </div>
            <p className="hint">
              {tool === "rect"
                ? t("끌어서 사각형. Shift를 누르면 정사각형입니다.")
                : tool === "ellipse"
                  ? t("끌어서 타원. Shift를 누르면 정원입니다 — 콘택홀·채널홀이 그 모양입니다.")
                  : t("클릭해 꼭짓점을 찍고 더블클릭으로 닫습니다.")}
              {" · "}
              {t("열린 면적 {0} / {1} ({2}%)", openCells.toLocaleString(), (asset.w * asset.h).toLocaleString(),
                ((openCells / (asset.w * asset.h)) * 100).toFixed(1))}
              {(asset.w !== project.grid.nx || asset.h !== project.grid.ny) && (
                <>
                  {" · "}
                  <b>{t("격자({0}×{1})와 크기가 달라 실행 시 늘려 씁니다", project.grid.nx, project.grid.ny)}</b>{" "}
                  <button className="ghost tiny" onClick={resample}>{t("격자에 맞추기")}</button>
                </>
              )}
            </p>
          </>
        ) : (
          <p className="hint">{t("마스크를 만들어 노광·주입 노드에 연결하세요.")}</p>
        )}
      </div>
    </div>
  );
}
