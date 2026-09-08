import { describe, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { parseProject } from "../project/serialize";
import { Executor } from "../runner/executor";
import { defaultLeaf, chainTo, indexGraph } from "../project/graph";
import { NODE_SPEC_BY_TYPE } from "../project/nodes";
import { analyze } from "../education/diagnostics";

describe("ox", () => {
  it("13단계 산화가 무엇을 했나", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const p = parseProject(readFileSync(resolve(here, "../../../recipes/finfet.fabsim.json"), "utf-8"));
    const ex = new Executor(p);
    const leaf = defaultLeaf(p)!;
    const frames = ex.run(leaf);
    const g = ex.grid, lib = ex.library;

    for (const i of [11, 12, 13]) {
      const f = frames[i];
      console.log(`${i + 1}단계 ${f.label} — ${f.note}`);
      console.log(`    추가 ${f.changed.added} 제거 ${f.changed.removed} 바뀜 ${f.changed.mutated}`);
    }

    // 핀 한 줄 한가운데의 세로 스택을 12단계와 13단계에서 비교
    const y = g.ny >> 1;
    const finX = Math.round(g.nx * 0.50);          // 가운데 핀
    const trenchX = Math.round(g.nx * 0.375);      // 핀 사이 트렌치
    for (const [label, x] of [["핀 위", finX], ["트렌치", trenchX]] as [string, number][]) {
      for (const step of [11, 12]) {
        const mat = ex.materialOf(frames[step]);
        const col: string[] = [];
        for (let z = g.nz - 1; z >= 0; z--) {
          const m = mat[x + g.nx * (y + g.ny * z)];
          if (m === 0 && !col.length) continue;
          if (m === 0 && col.length > 2) break;
          col.push(`z${z}:${lib.mat.key[m]}`);
        }
        console.log(`  ${label} x=${x} ${step + 1}단계후: ` + col.slice(0, 14).join(" "));
      }
    }

    // 드러난 핀 옆면 높이에서 x로 가로질러 본다 — 측벽에 산화막이 붙었는가
    for (const z of [44, 48, 52]) {
      for (const step of [11, 12, 13]) {
        const mat = ex.materialOf(frames[step]);
        let run = "", last = "", n = 0;
        const out: string[] = [];
        for (let x = 80; x < 115; x++) {
          const k = lib.mat.key[mat[x + g.nx * (y + g.ny * z)]] || "-";
          if (k === last) n++;
          else { if (last) out.push(`${last}x${n}`); last = k; n = 1; }
        }
        out.push(`${last}x${n}`);
        void run;
        console.log(`  z${z} ${step + 1}단계후 (x80~114): ` + out.join(" "));
      }
    }

    const chain = chainTo(p, leaf, indexGraph(p)).filter((n) => !NODE_SPEC_BY_TYPE[n.type]?.asset);
    for (const d of analyze(frames, chain, lib))
      console.log(`[${d.severity}] ${d.step + 1}단계 ${d.title}`);
  }, 600000);
});
