import type { ReactNode } from "react";

/**
 * `**굵게**` 표시를 <b>로 바꾼다.
 *
 * 번역문이 문장을 통째로 갖게 하려는 장치다. "왼쪽에서 <b>단계</b>를 고르고"를
 * 세 조각으로 나눠 옮기면 어순이 다른 말에서는 문장이 안 된다.
 */
export function rich(s: string): ReactNode {
  const parts = s.split("**");
  if (parts.length < 3) return s;
  return parts.map((p, i) => (i % 2 ? <b key={i}>{p}</b> : p));
}
