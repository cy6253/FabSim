/**
 * 영어 사전이 코드와 맞는가.
 *
 * 키는 한국어 원문이라 오타 하나로 조용히 한국어가 새어 나간다. 죽지는
 * 않으니 눈으로는 못 잡는다. 그래서 소스를 AST로 훑어 t("…") 키를 전부
 * 모으고, 사전과 양쪽으로 맞춘다 — 빠진 것도, 남는 것도 없어야 한다.
 */
import { describe, it, expect } from "vitest";
import ts from "typescript";
import fs from "node:fs";
import path from "node:path";
import { EN } from "../../i18n.en";
import { t } from "../../i18n";
import { NODE_SPECS } from "../project/nodes";
import materialsJson from "../data/materials.json";
import processesJson from "../data/processes.json";
import cmosJson from "../project/recipes/cmos.fabsim.json";

const HAN = /[가-힣]/;
const SRC = path.resolve(__dirname, "../..");

function sources(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== "__tests__") sources(p, out); }
    else if (/\.(ts|tsx)$/.test(e.name) && e.name !== "i18n.en.ts") out.push(p);
  }
  return out;
}

/** t("…")/tr("…") 첫 인자가 문자열인 호출의 키. */
function keysIn(file: string): string[] {
  const src = fs.readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true,
    file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const keys: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n) && ["t", "tr"].includes(n.expression.getText(sf))
        && n.arguments.length > 0 && ts.isStringLiteral(n.arguments[0]))
      keys.push(n.arguments[0].text);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return keys;
}

/** 코드 밖의 키 — 표의 이름·설명, 파일로 실은 레시피의 이름·메모. 읽을 때 번역한다. */
function dataKeys(): string[] {
  const out: string[] = [];
  for (const table of [materialsJson, processesJson] as unknown as Record<string, unknown>[])
    for (const v of Object.values(table))
      if (Array.isArray(v))
        for (const e of v as { name?: string; teaches?: string }[])
          for (const s of [e.name, e.teaches]) if (typeof s === "string" && HAN.test(s)) out.push(s);
  // 파일 그대로 실은 예제 — 이름과 단계 메모를 열 때 옮긴다 (examples.ts fromFile)
  for (const r of [cmosJson] as { name: string; nodes: { note?: string }[] }[]) {
    if (HAN.test(r.name)) out.push(r.name);
    for (const n of r.nodes) if (n.note && HAN.test(n.note)) out.push(n.note);
  }
  return out;
}

describe("영어 사전", () => {
  const files = sources(SRC);
  const used = new Set<string>();
  for (const f of files) for (const k of keysIn(f)) used.add(k);
  for (const k of dataKeys()) used.add(k);
  // 카테고리는 리터럴 타입이라 t(cat)로 동적으로 지나간다
  for (const s of NODE_SPECS) used.add(s.category);

  it("코드가 쓰는 키가 전부 사전에 있다", () => {
    const missing = [...used].filter((k) => !(k in EN));
    expect(missing, `사전에 없는 문장 ${missing.length}개`).toEqual([]);
  });

  it("사전에 코드가 안 쓰는 항목이 없다", () => {
    const stale = Object.keys(EN).filter((k) => !used.has(k));
    expect(stale, `코드에서 사라진 문장 ${stale.length}개`).toEqual([]);
  });

  it("자리표와 굵게 표시가 양쪽에서 같다", () => {
    const ph = (s: string) => [...s.matchAll(/\{(\d+)\}/g)].map((m) => m[1]).sort().join(",");
    for (const [k, v] of Object.entries(EN)) {
      expect(ph(v), `자리표: ${k}`).toBe(ph(k));
      expect(v.split("**").length, `굵게: ${k}`).toBe(k.split("**").length);
    }
  });

  it("영어 값에 한글이 남아 있지 않다", () => {
    const leaked = Object.entries(EN).filter(([, v]) => HAN.test(v)).map(([k]) => k);
    expect(leaked).toEqual([]);
  });

  it("t()는 테스트에서 원문을 돌려주고 자리표를 채운다", () => {
    expect(t("보이드 {0} → {1}셀", 3, 10)).toBe("보이드 3 → 10셀");
    expect(t("없는 문장")).toBe("없는 문장");
  });
});
