/**
 * 화면 문장의 언어.
 *
 * 한국어 원문이 곧 키다 — `t("전극")`. 영어 사전(`i18n.en.ts`)에 있으면 그걸,
 * 없으면 원문을 돌려주니 빠뜨린 문장은 한국어로 보일 뿐 죽지 않는다.
 * 자리표는 `{0}`, `{1}`… 순서로 뒤의 인자가 들어간다.
 *
 * 언어는 모듈이 읽히는 순간 정해진다. 노드 정의·라이브러리 이름처럼 모듈
 * 초기화 때 번역되는 값이 많아서, 바꾸면 페이지를 다시 읽는다(setLang).
 * 워커는 localStorage가 없으니 만들 때 `name`으로 언어를 받는다.
 */
import { EN } from "./i18n.en";

export type Lang = "ko" | "en";
const KEY = "fabsim.lang";

function detect(): Lang {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "ko" || v === "en") return v;
  } catch { /* 워커·테스트에는 localStorage가 없다 */ }
  if (typeof self !== "undefined" && typeof (self as { name?: unknown }).name === "string") {
    const nm = (self as unknown as { name: string }).name;
    if (nm === "ko" || nm === "en") return nm;
  }
  if (typeof navigator !== "undefined" && typeof navigator.language === "string")
    return navigator.language.toLowerCase().startsWith("ko") ? "ko" : "en";
  return "ko";
}

export const lang: Lang = detect();

/** 언어를 바꾸고 페이지를 다시 읽는다. 프로젝트는 IndexedDB에 있어 안 잃는다. */
export function setLang(l: Lang): void {
  try { localStorage.setItem(KEY, l); } catch { /* 저장 못 해도 이번 세션은 바뀐다 */ }
  location.reload();
}

export function t(ko: string, ...args: unknown[]): string {
  let s = lang === "en" ? (EN[ko] ?? ko) : ko;
  for (let i = 0; i < args.length; i++) s = s.split(`{${i}}`).join(String(args[i]));
  return s;
}
