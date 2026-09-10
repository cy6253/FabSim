/**
 * DRAM 예제가 정말 서 있는가.
 *
 * 이 예제는 앞단(FEOL)과 뒷단(BEOL)이 한 흐름으로 이어지는 유일한 예제라,
 * 어긋날 자리가 많고 어긋나도 그림만 봐서는 모른다. 여기서 보는 것은 "예쁘게
 * 나왔나"가 아니라 **구조가 성립하는가**다:
 *
 *  ① 스토리지 노드가 통으로 찼는가 — 컨포멀로 채워도 이음매가 남는다.
 *    되파고 다시 채우는 세 단계가 그것을 없애라고 있는 것이고, 그 세 단계를
 *    누가 지우면 여기서 걸린다.
 *  ② 이음매가 **실제로 생겼다가** 없어지는가. 안 생기면 그 세 단계는 아무
 *    것도 안 가르치는 장식이 된다.
 *  ③ 플러그가 실리콘까지 닿는가 — 컨택트 식각이 얕으면 선이 끊긴다.
 */
import { describe, it, expect } from "vitest";
import { Executor } from "../runner/executor";
import { exampleById } from "../project/examples";
import { chainTo, defaultLeaf, indexGraph } from "../project/graph";
import { NODE_SPEC_BY_TYPE } from "../project/nodes";
import { analyze } from "../education/diagnostics";
import { EMPTY } from "../materials";

describe("DRAM 예제", () => {
  it("커패시터·트랜지스터·배선이 한 줄로 이어진다", () => {
    const p = exampleById("dram");
    const ex = new Executor(p);
    const t0 = Date.now();
    const leaf = defaultLeaf(p)!;
    const frames = ex.run(leaf);
    const g = ex.grid;
    const key = ex.library.mat.key;
    const last = ex.materialOf(frames[frames.length - 1]);
    console.log(`${frames.length}단계 · ${((Date.now() - t0) / 1000).toFixed(1)}초 · ${g.nx}×${g.ny}×${g.nz}`);

    /** 세로 기둥 하나를 재질 이름의 런렝스로. 구조를 눈 대신 읽는 방법이다. */
    const col = (x: number) => {
      const y = g.ny >> 1;
      const out: string[] = [];
      let run = "", n = 0;
      for (let z = 0; z < g.nz; z++) {
        const v = last[x + g.nx * (y + g.ny * z)];
        const s = v === EMPTY ? "―" : key[v];
        if (s === run) n++;
        else { if (run) out.push(`${run}×${n}`); run = s; n = 1; }
      }
      if (run) out.push(`${run}×${n}`);
      return out;
    };
    const trench = col(Math.round(g.nx * 0.35));
    const word = col(Math.round(g.nx * 0.58));
    const contact = col(Math.round(g.nx * 0.82));
    console.log(`트렌치 x=${Math.round(g.nx * 0.35)}: ${trench.join(" ")}`);
    console.log(`워드라인 x=${Math.round(g.nx * 0.58)}: ${word.join(" ")}`);
    console.log(`컨택트 x=${Math.round(g.nx * 0.82)}: ${contact.join(" ")}`);

    // ① 스토리지 노드가 통이다 — 기둥 중간에 빈 칸이 없어야 한다.
    const air = trench.map((s, i) => (s.startsWith("―") ? i : -1)).filter((i) => i >= 0);
    expect(air).toEqual([trench.length - 1]); // 맨 위 공기 하나뿐

    // ② 이음매가 실제로 생겼다가 없어진다.
    const voids = frames.map((f) => f.voidCount);
    expect(Math.max(...voids)).toBeGreaterThan(500);
    expect(voids[voids.length - 1]).toBe(0);

    // ③ 플러그가 실리콘까지 닿는다 — Si 위에 배리어, 그 위에 텅스텐, 그 위에 배선.
    expect(contact.map((s) => s.split("×")[0])).toEqual(["Si", "TiN", "W", "Al", "―"]);

    // PR은 다 벗겼어야 한다.
    let pr = 0;
    const prId = key.indexOf("PR");
    for (let i = 0; i < last.length; i++) if (last[i] === prId) pr++;
    expect(pr).toBe(0);

    /*
     * 진단에 뜨는 것이 **가르치려는 둘뿐**이어야 한다.
     *
     * 셋 다 이 예제가 가르치려는 것이다.
     *
     *  9  레지스트가 거의 다 탄다 — **하드마스크가 왜 있는지**가 이것이다.
     *     깊이 파는 동안 PR은 못 버틴다.
     *  12 컨포멀로 채워도 가운데 세로 이음매가 남는다.
     *  14 되파면 그 자국이 다시 열린다. 12와 14는 한 쌍으로 읽어야 뜻이 산다.
     *
     * 그 셋에 가려 진짜 흠이 섞여 들기 쉽다 — 처음 짤 때 정지층 없는 CMP와
     * 컨택트 식각의 레지스트 초과가 같이 떠 있었고, 둘 다 노브를 잘못 잡은
     * 것이었다. 목록을 통째로 못 박아 새로 끼어드는 것을 막는다.
     */
    const chain = chainTo(p, leaf, indexGraph(p)).filter((n) => !NODE_SPEC_BY_TYPE[n.type]?.asset);
    const diags = analyze(frames, chain, ex.library).map((d) => `${d.step + 1}:${d.kind}`);
    expect(diags).toEqual(["9:resist-budget", "12:void-sealed", "14:void-reopened"]);
  }, 900000);
});
