/**
 * 둘러보기를 그린다 — 짚는 자리에 구멍을 내고 그 옆에 설명을 붙인다.
 *
 * 덮개는 클릭을 **안 막는다**(pointer-events: none). 막으면 "이 단추를
 * 눌러 보세요"라고 해 놓고 못 누르게 하는 꼴이 된다. 대신 설명 상자만
 * 클릭을 받는다.
 *
 * 짚을 자리는 계산이 끝나야 나타나기도 한다(범례의 보이드 칸이 그렇다).
 * 그래서 한 번 재고 마는 것이 아니라 짧은 간격으로 다시 잰다 — 레이아웃이
 * 움직여도 테두리가 따라간다.
 */
import { useEffect, useRef, useState } from "react";
import { TOUR } from "./tourStops";
import { t } from "../i18n";

interface Box { top: number; left: number; width: number; height: number }

/** 설명 상자 크기. 자리를 고르는 데 쓰므로 대충이 아니라 실제 값이 필요하다. */
const CARD_W = 360;
const PAD = 8;
const GAP = 14;

export function Tour(p: { index: number; onIndex: (i: number) => void; onClose: () => void }) {
  const stop = TOUR[p.index];
  const [box, setBox] = useState<Box | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [cardH, setCardH] = useState(180);

  // 짚을 자리를 계속 다시 잰다. 계산이 끝나면서 생기는 것도 있다.
  useEffect(() => {
    setBox(null);
    if (!stop?.sel) return;
    const measure = () => {
      const el = document.querySelector(stop.sel!) as HTMLElement | null;
      if (!el) { setBox(null); return; }
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) { setBox(null); return; }
      setBox({ top: r.top - PAD, left: r.left - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 });
    };
    measure();
    const t = setInterval(measure, 250);
    window.addEventListener("resize", measure);
    return () => { clearInterval(t); window.removeEventListener("resize", measure); };
  }, [stop, p.index]);

  useEffect(() => {
    if (cardRef.current) setCardH(cardRef.current.getBoundingClientRect().height);
  }, [p.index, box]);

  // 좌우 화살표로도 넘긴다. ESC로 그만둔다.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") p.onClose();
      else if (e.key === "ArrowRight") next();
      else if (e.key === "ArrowLeft" && p.index > 0) p.onIndex(p.index - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!stop) return null;

  const next = () => (p.index >= TOUR.length - 1 ? p.onClose() : p.onIndex(p.index + 1));

  /*
   * 설명 상자를 어디에 둘까.
   *
   * 짚는 자리를 가리면 안 된다. 위아래로 자리가 있으면 그쪽에 붙이고, 없으면
   * 옆에 세운다. 짚을 자리를 못 찾았으면 가운데다.
   */
  const vw = window.innerWidth, vh = window.innerHeight;
  let cs: React.CSSProperties;
  if (!box) {
    cs = { left: (vw - CARD_W) / 2, top: Math.max(GAP, (vh - cardH) / 2) };
  } else {
    const below = vh - (box.top + box.height), above = box.top;
    const right = vw - (box.left + box.width), left = box.left;
    if (below > cardH + GAP || above > cardH + GAP) {
      /*
       * 둘 다 들어가면 **아래**를 쓴다. 넓은 쪽을 고르게 했더니 짚은 칸의
       * 이름표가 바로 위에 있는 경우(스텝 커버리지) 설명이 그것을 덮었다 —
       * "커버리지 칸에 1을 넣어 보세요"라고 하면서 그 칸을 가리는 꼴이다.
       */
      const top = below > cardH + GAP ? box.top + box.height + GAP : box.top - cardH - GAP;
      // 짚은 자리와 가운데를 맞추되 화면 밖으로는 안 나간다.
      const want = box.left + box.width / 2 - CARD_W / 2;
      cs = { top, left: Math.min(Math.max(GAP, want), vw - CARD_W - GAP) };
    } else {
      const l = right >= left ? box.left + box.width + GAP : box.left - CARD_W - GAP;
      const want = box.top + box.height / 2 - cardH / 2;
      cs = { left: Math.min(Math.max(GAP, l), vw - CARD_W - GAP), top: Math.min(Math.max(GAP, want), vh - cardH - GAP) };
    }
  }

  return (
    <div className="tour">
      {box ? (
        <div
          className="tourhole"
          style={{ top: box.top, left: box.left, width: box.width, height: box.height }}
        />
      ) : (
        <div className="tourdim" />
      )}
      <div className="tourcard" ref={cardRef} style={{ ...cs, width: CARD_W }}>
        <b>{stop.title}</b>
        <p>{stop.body}</p>
        <div className="tourfoot">
          <span className="count">
            {p.index + 1} / {TOUR.length}
          </span>
          <span className="spacer" />
          <button className="ghost tiny" onClick={p.onClose}>
            {t("그만 보기")}
          </button>
          {p.index > 0 && (
            <button className="ghost tiny" onClick={() => p.onIndex(p.index - 1)}>
              {t("이전")}
            </button>
          )}
          <button className="primary tiny" onClick={next}>
            {p.index >= TOUR.length - 1 ? t("끝") : t("다음")}
          </button>
        </div>
      </div>
    </div>
  );
}
