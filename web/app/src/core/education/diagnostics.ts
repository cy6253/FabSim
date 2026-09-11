/**
 * 진단 — 코어가 이미 계산한 것을 사람이 읽는 문장으로.
 *
 * 프로젝트 검토에서 "가장 값진 빈자리"로 꼽은 층이다. 시뮬레이터는 이미 보이드가
 * 갇힌 것도, 정지층이 뚫린 것도, PR이 먼저 사라진 것도 알고 있다. 문제는
 * 학생이 화면만 보고는 **그게 문제라는 걸 모른다**는 것이다. 그럴듯해 보이는
 * 결과와 옳은 결과를 구분해 주는 것이 여기서 할 일이다.
 *
 * 원칙 세 가지:
 *  ① 추측하지 않는다. 세어 본 값에서만 말한다.
 *  ② 무엇이 일어났는지와 **왜 그게 문제인지**를 같이 말한다.
 *  ③ 고치는 방향을 한 줄 준다. 노브 하나를 짚어 준다.
 */
import type { Library } from "../library";
import type { RecipeNode } from "../project/types";
import { NODE_SPEC_BY_TYPE } from "../project/nodes";
import type { Frame } from "../runner/executor";
import { t } from "../../i18n";

export type Severity = "info" | "warn" | "error";

export interface Diagnostic {
  /** 검사 종류. 같은 종류가 여러 단계에서 나올 수 있다. */
  kind: string;
  severity: Severity;
  /** 몇 번째 단계인가 (0-기반). */
  step: number;
  /** 한 줄 요약. */
  title: string;
  /** 세어 본 값. */
  detail: string;
  /** 왜 문제이고 무엇을 만지면 되는가. */
  advice?: string;
}

const pct = (a: number, b: number) => (b === 0 ? 0 : (a / b) * 100);

/**
 * 실행 결과 전체를 훑어 진단을 만든다.
 *
 * frames[i]와 frames[i-1]의 차이, 그리고 그 단계의 노드가 무엇이었는지를 본다.
 * 계산은 이미 끝나 있으므로 여기서는 배열을 다시 훑지 않는다 — 프레임에 붙어 있는
 * counts/voidCount/changed만 읽는다.
 */
export function analyze(
  frames: Frame[],
  chain: RecipeNode[],
  lib: Library,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  const name = (m: number) => lib.mat.name[m] ?? String(m);

  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const prev = i > 0 ? frames[i - 1] : null;
    const node = chain[i];
    if (!node) continue;
    const p = node.params;
    const push = (d: Omit<Diagnostic, "step">) => out.push({ ...d, step: i });

    /* ---------------------------------------------------- 아무 일도 안 한 단계 */
    const touched = f.changed.added + f.changed.removed + f.changed.mutated;
    // 구조를 안 바꾸는 것이 정상인 노드(전극)는 빼고 본다. 안 빼면 전극을
    // 놓을 때마다 가짜 경고가 하나씩 붙어, 진짜 경고가 그 속에 묻힌다.
    if (touched === 0 && !f.concChanged && !NODE_SPEC_BY_TYPE[node.type]?.readOnly) {
      push({
        kind: "no-op",
        severity: "warn",
        title: t("{0}단계가 아무 것도 바꾸지 않았습니다", i + 1),
        detail: t("{0} — 추가 0, 제거 0", f.label),
        advice:
          node.type === "oxidize"
            ? // 산화막은 실리콘을 먹어야 생긴다 — 한 칸을 먹으면 2.17칸이 나오므로
              // 격자에 보이는 가장 얇은 산화막은 1칸이 아니라 2칸이다. 인스펙터의
              // 예상 두께가 이미 그렇게 말하고 있으니 여기서 다른 말을 하면 안 된다.
              t("실리콘 한 칸을 먹을 만큼의 시간이 안 됩니다 (한 칸을 먹으면 산화막 2.17칸이 나오므로 가장 얇아도 2칸입니다). 시간을 늘리거나, 더 얇게 보려면 기판 단계에서 다이를 줄여 칸을 잘게 하세요.")
            : node.type === "silicide"
              ? t("금속과 반도체가 맞닿아 있어야 반응합니다. 사이에 산화막이 있으면 먼저 벗겨야 합니다.")
              : node.type === "implant"
                ? t("마스크가 전부 막고 있거나, 광선이 닿는 재질이 없습니다.")
                : f.topOccupied > 0
                  ? t("구조가 격자 꼭대기에 닿아 바깥으로 나가는 길이 막혔습니다. 두께를 줄이거나 더 높은 격자를 쓰세요.")
                  : t("파라미터가 너무 작거나, 대상 재질이 이미 없습니다."),
      });
    }

    /* -------------------------------------------------- 격자 천장에 닿았는가 */
    if (f.topOccupied > 0 && (!prev || prev.topOccupied === 0)) {
      push({
        kind: "grid-full",
        severity: "error",
        title: t("구조가 격자 꼭대기에 닿았습니다"),
        detail: t("맨 위 층의 {0}칸이 채워짐", f.topOccupied.toLocaleString()),
        advice:
          t("천장에 닿으면 바깥으로 나가는 길이 막혀 이후 증착·산화가 조용히 아무 일도 하지 않습니다. 두께를 줄이거나 더 높은 격자 프리셋을 쓰세요."),
      });
    }

    /* ------------------------------------------------------------ 봉인 보이드 */
    if (prev && f.voidCount > prev.voidCount) {
      const grew = f.voidCount - prev.voidCount;
      push({
        kind: "void-sealed",
        severity: "warn",
        title: t("봉인된 보이드가 {0}셀 생겼습니다", grew.toLocaleString()),
        detail: t("보이드 {0} → {1}셀", prev.voidCount.toLocaleString(), f.voidCount.toLocaleString()),
        advice:
          node.type === "deposit"
            ? t("입구가 바닥보다 먼저 막힌 것입니다. 스텝 커버리지를 올리거나(ALD 1.0), 트렌치를 얕게 하세요.")
            : t("빈 공간이 바깥과 끊겼습니다. 이후 공정의 가스·액체가 여기 못 들어갑니다."),
      });
    }
    if (prev && f.voidCount < prev.voidCount && node.type === "etch") {
      push({
        kind: "void-reopened",
        severity: "info",
        title: t("식각이 봉인된 보이드를 다시 열었습니다"),
        detail: t("보이드 {0} → {1}셀", prev.voidCount.toLocaleString(), f.voidCount.toLocaleString()),
        advice: t("뚫린 순간부터 그 빈 공간이 새 식각 시작점이 됩니다."),
      });
    }

    /* -------------------------------------------------------- 식각 관련 진단 */
    if (node.type === "etch" && prev) {
      const et = lib.proc.byId.etchant[String(p.etchant)];
      if (et) {
        for (const [key, rate] of Object.entries(et.selectivity)) {
          const m = lib.mat.index[key];
          if (m === undefined || rate >= 0.3) continue; // 목표 재질은 깎이는 게 맞다
          const b = prev.counts[m] ?? 0;
          const a = f.counts[m] ?? 0;
          if (b === 0) continue;
          if (a === 0) {
            push({
              kind: "stop-layer-broken",
              severity: "error",
              title: t("{0}이(가) 완전히 없어졌습니다", name(m)),
              detail: t("선택비 {0}로 깎일 재질인데 {1}셀이 전부 사라졌습니다", rate, b.toLocaleString()),
              advice: t("식각 시간을 줄이거나 선택비가 더 높은 식각액을 쓰세요. 정지층이 뚫리면 아래 구조가 손상됩니다."),
            });
          } else if (a < b * 0.7) {
            // PR이 깎이는 건 정지층이 뚫리는 것과 다른 이야기다 —
            // 마스크 예산이 얼마나 남았는가의 문제다.
            push(
              lib.mat.isResist[m]
                ? {
                    kind: "resist-budget",
                    severity: "warn",
                    title: t("PR이 {0}% 소모됐습니다", pct(b - a, b).toFixed(0)),
                    detail: t("{0} {1} → {2}셀 (선택비 {3})", name(m), b.toLocaleString(), a.toLocaleString(), rate),
                    advice:
                      t("여유가 얼마 안 남았습니다. 식각을 더 하거나 다음 단계를 붙이려면 PR을 두껍게 하거나 하드마스크로 넘기세요."),
                  }
                : {
                    kind: "stop-layer-attacked",
                    severity: "warn",
                    title: t("{0}이(가) {1}% 깎였습니다", name(m), pct(b - a, b).toFixed(0)),
                    detail: t("{0} → {1}셀 (선택비 {2})", b.toLocaleString(), a.toLocaleString(), rate),
                    advice: t("선택비가 낮아도 시간이 길면 뚫립니다. 오버에치 여유를 줄이세요."),
                  },
            );
          }
        }
      }
      // PR이 식각 도중 소모되면 보통 패턴이 전사되지 않는다. 다만 아래에
      // 하드마스크가 깔려 있으면 그게 이어받으므로 정상이다 — 실제 STI가 그렇게
      // 한다. 그래서 "다른 저선택비 재질이 살아남았는가"를 먼저 본다.
      const hardMask = et
        ? Object.entries(et.selectivity).some(([k, rate]) => {
            const m = lib.mat.index[k];
            return (
              m !== undefined && rate < 0.3 && !lib.mat.isResist[m] && (f.counts[m] ?? 0) > 0
            );
          })
        : false;
      for (let m = 0; m < lib.mat.count; m++) {
        if (!lib.mat.isResist[m]) continue;
        const b = prev.counts[m] ?? 0;
        const a = f.counts[m] ?? 0;
        if (b === 0 || a > 0) continue;
        push(
          hardMask
            ? {
                kind: "resist-consumed-hardmask",
                severity: "info",
                title: t("PR이 소모됐지만 하드마스크가 이어받았습니다"),
                detail: t("{0} {1} → 0셀", name(m), b.toLocaleString()),
                advice:
                  t("긴 식각은 PR이 못 견딥니다. 그래서 먼저 얇은 하드마스크에 패턴을 옮기고, 그 하드마스크로 깊은 식각을 합니다."),
              }
            : {
                kind: "resist-consumed",
                severity: "error",
                title: t("PR이 식각 도중 다 없어졌습니다"),
                detail: t("{0} {1} → 0셀", name(m), b.toLocaleString()),
                advice:
                  t("마스크가 사라진 뒤로는 웨이퍼 전면이 깎입니다 — 패턴이 전사되지 않습니다. PR을 두껍게 하거나, 하드마스크에 먼저 패턴을 옮기세요."),
              },
        );
      }
    }

    /* -------------------------------------------------------- 증착 커버리지 */
    if (node.type === "deposit" && f.addedPerColumn) {
      const { top, min } = f.addedPerColumn;
      /*
       * 지표를 쓸 수 있는 자리인지 먼저 가린다.
       *
       * `min/top`은 **컬럼마다 몇 칸이 더해졌나**의 최소/최대다. 평평한 웨이퍼에
       * 트렌치 하나가 파인 형상에서는 이게 곧 스텝 커버리지지만, 깊은 구멍이나
       * 깊은 구멍이나 슬릿을 **옆에서** 메우는 성장은 그 컬럼에 안 잡힌다.
       * 실측한 예로, 좁은 슬릿을 채운 선언 1.00짜리 ALD가 컬럼으로 재면 0.09로
       * 나왔다 — 막은 완벽하게 컨포멀한데 화면은 "커버리지 9%"라고 경고했다.
       * 학생 눈에는 "컨포멀이라면서 왜 9%냐"로만 읽힌다.
       *
       * 그래서 **컨포멀이라고 선언한 방법은 이 지표로 판정하지 않는다.** 그런
       * 단계가 실제로 잘못됐다면 봉인 보이드 진단이 잡는다 — 거기는 컬럼이
       * 아니라 연결성으로 세므로 옆으로 자란 몫도 제대로 본다.
       *
       * 반대로 선언 커버리지가 낮은 방법(스퍼터 0.3, PECVD 0.55)에서는 이
       * 지표가 바로 그 방법의 성질을 보여 준다. 트렌치 예제의 스퍼터 경고가
       * 그 예제의 교훈 자체이므로 문턱은 그대로 둔다.
       *
       * 참고로 "실측이 선언의 절반 아래일 때만 경고"하는 규칙도 검토했는데,
       * 그러면 스퍼터(선언 0.30 실측 0.27)가 경고에서 빠진다 — 낮은 커버리지가
       * 제대로 재현된 것을 잘 됐다고 말하는 셈이라 교훈이 사라진다.
       */
      const method = lib.proc.byId.deposition[String(p.method)];
      const declared = Number(p.coverage) >= 0 ? Number(p.coverage) : (method?.coverage ?? 1);
      if (declared < 0.9 && top > 0 && min < top * 0.9) {
        const cov = min / top;
        push({
          kind: "coverage-measured",
          severity: cov < 0.4 ? "warn" : "info",
          title: t("실측 스텝 커버리지 {0}%", (cov * 100).toFixed(0)),
          detail:
            t("가장 두꺼운 컬럼 {0}복셀, 가장 얇은 곳 {1}복셀 (선언 {2}%)", top, min, (declared * 100).toFixed(0)),
          advice:
            cov < 0.4
              ? t("깊은 곳이 거의 안 자랍니다. 입구가 먼저 막혀 보이드가 생기기 쉽습니다.")
              : t("깊이에 따라 성장 속도가 다릅니다 — 하늘이 얼마나 보이는지가 그 차이입니다."),
        });
      }
    }

    /* -------------------------------------------------------------- 리소그래피 */
    if (node.type === "prCoat" && Number(p.planarization) < 0.5) {
      const next = chain[i + 1];
      if (next && next.type === "expose") {
        push({
          kind: "expose-on-topography",
          severity: "warn",
          title: t("평탄하지 않은 면 위에 노광합니다"),
          detail: t("평탄화 {0}", p.planarization),
          advice:
            t("단차 때문에 PR 두께가 불균일해 현상 결과가 자리마다 달라집니다. 이것이 CMP가 필요한 이유입니다 — 평탄화를 1.0으로 올려 비교해 보세요."),
        });
      }
    }
    if ((node.type === "expose" || node.type === "implant") &&
        (Number(p.dx) !== 0 || Number(p.dy) !== 0)) {
      push({
        kind: "misaligned",
        severity: "info",
        title: t("정렬 오차 ({0}, {1})가 적용됐습니다", p.dx, p.dy),
        detail: t("마스크가 의도한 자리에서 밀려 찍힙니다"),
        advice: t("오버레이 오차입니다. 실제 소자에서는 이것 때문에 콘택이 어긋나거나 단락이 납니다."),
      });
    }

    /* ---------------------------------------------- 주입이 어디로 갔는가 */
    if (node.type === "implant" && f.implantInResist !== undefined && f.implantInResist > 0.2) {
      /*
       * PR이 이온을 막는 것이 마스크의 원리다. 그래서 도즈가 PR에
       * 들어가는 것은 고장이 아니라 **작동하는 모습**이다.
       *
       * 다만 화면에서는 그게 안 보인다. 학생 눈에는 "주입은 됐다는데 PR을
       * 벗기고 어닐하니 아무것도 없다"로만 보인다 — 실제로 PR 제거가 그 자리의
       * 도펀트를 같이 걷어 가기 때문이다(dopantFollowsMaterial). 물리는 맞고
       * 말해 주지 않는 것이 문제라, 여기서 몇 %가 어디로 갔는지 짚는다.
       */
      const inResist = f.implantInResist;
      const all = inResist > 0.98;
      push({
        kind: "implant-into-resist",
        severity: all ? "warn" : "info",
        title: t("주입량의 {0}%가 PR에 들어갔습니다", (inResist * 100).toFixed(0)),
        detail: all
          ? t("웨이퍼에 닿은 도펀트가 사실상 없습니다")
          : t("나머지 {0}%만 웨이퍼로 들어갔습니다", ((1 - inResist) * 100).toFixed(0)),
        advice: all
          ? t("PR이 전면을 덮고 있습니다. 현상을 먼저 하거나, 이 단계에 마스크를 붙이세요.")
          : t("이 몫은 PR 제거에서 도펀트째 사라집니다 — 그것이 PR이 마스크가 되는 방식입니다. 패턴이 의도한 자리면 정상입니다."),
      });
    }

    /* ------------------------------------------------------------------ 도핑 */
    if (node.type === "anneal" && prev && f.concChanged) {
      // 도즈 보존은 솔버의 불변식이다. 깨지면 수치가 잘못된 것이다.
      const b = totalDose(prev.conc);
      const a = totalDose(f.conc);
      if (b > 0 && Math.abs(a / b - 1) > 0.01) {
        push({
          kind: "dose-not-conserved",
          severity: "error",
          title: t("어닐에서 도즈가 보존되지 않았습니다"),
          detail: `${b.toFixed(1)} → ${a.toFixed(1)} (${((a / b - 1) * 100).toFixed(1)}%)`,
          advice: t("확산은 도펀트를 옮기기만 하지 없애지 않습니다. 솔버 문제입니다."),
        });
      }
    }

    /* ------------------------------------------------------ 실리사이드 */
    if (node.type === "silicide") {
      // 살리사이드는 반응시킨 뒤 **안 반응한 금속을 벗기는** 것까지가 한 벌이다.
      // 그걸 빼먹으면 산화막 위에 금속이 그대로 남아 게이트와 소스·드레인이
      // 이어진 채로 끝난다 — 화면으로는 멀쩡해 보이므로 말해 줘야 한다.
      const metals: number[] = [];
      let left = 0;
      for (const [m, n] of Object.entries(f.counts))
        if (n > 0 && lib.mat.kind[Number(m)] === "metal") { metals.push(Number(m)); left += n; }

      /*
       * "뒤에 식각이 있는가"로는 부족하다.
       *
       * 예전에는 뒤에 etch나 cmp가 **하나라도** 있으면 통과였다. 그 식각이
       * 산화막 RIE여도 통과다 — 금속은 하나도 안 건드리는데. 실제로 93단계짜리
       * CMOS 파일에서 게이트 옆 그늘의 Ti 68칸이 끝까지 남았는데 진단은 조용했다.
       * 그 식각액이 이 금속을 실제로 녹이는지(선택비 > 0)를 봐야 한다.
       */
      const key = (m: number) => lib.mat.key[m];
      const dissolves = chain.slice(i + 1).some((n2) => {
        if (n2.type === "etch") {
          const et = lib.proc.byId.etchant[String(n2.params.etchant)];
          return metals.some((m) => (et?.selectivity[key(m)] ?? 0) > 0);
        }
        if (n2.type === "cmp") {
          const sl = lib.proc.byId.slurry[String(n2.params.slurry)];
          return metals.some((m) => (sl?.removal[key(m)] ?? 0) > 0);
        }
        return false;
      });

      /*
       * 걷어내는 단계가 **있어도** 다 걷혔는지는 별개다. 그늘진 자리는 이방성
       * 식각이 못 닿는다. 그래서 최종 프레임을 보고 실제로 남은 것을 센다 —
       * 지금까지는 실리사이드 직후 프레임만 봤으니 알 수가 없었다.
       */
      const end = frames[frames.length - 1];
      let endLeft = 0;
      if (end) for (const m of metals) endLeft += end.counts[m] ?? 0;

      if (left > 0 && !dissolves) {
        push({
          kind: "unreacted-metal",
          severity: "warn",
          title: t("반응하지 않은 금속이 {0}셀 남았습니다", left.toLocaleString()),
          detail: t("실리사이드 뒤에 {0}을(를) 녹이는 단계가 없습니다", metals.map(name).join("·")),
          advice:
            t("산화막 위에 남은 금속이 게이트와 소스·드레인을 잇습니다. 식각 단계를 붙이고 식각액을 '미반응 금속 제거'로 두면 실리사이드만 남습니다."),
        });
      } else if (left > 0 && endLeft > 0) {
        push({
          kind: "unreacted-metal",
          severity: "warn",
          title: t("걷어냈지만 금속 {0}셀이 끝까지 남았습니다", endLeft.toLocaleString()),
          detail: t("실리사이드 직후 {0}셀 → 최종 {1}셀", left.toLocaleString(), endLeft.toLocaleString()),
          advice:
            t("이방성 식각은 그늘진 자리에 못 닿습니다. 게이트 옆처럼 가려진 곳에 금속이 남으면 거기서 게이트와 소스·드레인이 이어집니다. 제거 식각의 이방성을 낮추거나(등방성 습식) 시간을 늘리세요."),
        });
      }
    }

    /* -------------------------------------------------------------- CMP */
    if (node.type === "cmp") {
      const slurry = lib.proc.byId.slurry[String(p.slurry)];
      // 슬러리가 위에 있는 재질을 아예 못 갈면 패드가 거기 올라타 아무 일도
      // 안 한다. 화면으로는 "제거량을 올려도 안 깎이네"로만 보인다.
      if (slurry && f.changed.removed === 0 && prev) {
        const cannot = Object.keys(prev.counts)
          .map(Number)
          .filter((m) => m !== 0 && (prev.counts[m] ?? 0) > 0)
          .filter((m) => slurry.removal[lib.mat.key[m]] === undefined);
        if (cannot.length > 0) {
          push({
            kind: "slurry-cannot-polish",
            severity: "warn",
            title: t("{0}로는 {1}을(를) 갈 수 없습니다", slurry.name, cannot.map(name).join("·")),
            detail: t("제거 0셀 — 패드가 그 재질 위에 올라탔습니다"),
            advice:
              t("슬러리를 바꾸거나, 먼저 식각으로 그 재질을 걷어내고 연마하세요. 재질·공정 표에서 이 슬러리의 제거 속도를 볼 수 있습니다."),
          });
        }
      }
      const stop = lib.proc.byId.slurry[String(p.slurry)]?.stopOn ?? [];
      const hasStop = stop.some((k) => (prev?.counts[lib.mat.index[k]] ?? 0) > 0);
      if (!hasStop && f.changed.removed > 0) {
        push({
          kind: "cmp-no-stop",
          severity: "warn",
          title: t("정지층 없이 연마했습니다"),
          detail: t("{0}셀 제거 · 슬러리 {1}", f.changed.removed.toLocaleString(), p.slurry),
          advice:
            t("정지층이 없으면 제거량 노브가 그대로 결과가 됩니다. 실제 공정은 정지층을 두어 두께 편차를 흡수합니다."),
        });
      }
    }
  }

  /* -------------------------------------------------- 최종 구조에 대한 진단 */
  const last = frames[frames.length - 1];
  if (last && last.voidCount > 0) {
    out.push({
      kind: "voids-remain",
      severity: "warn",
      step: frames.length - 1,
      title: t("최종 구조에 봉인된 보이드가 {0}셀 남았습니다", last.voidCount.toLocaleString()),
      detail: t("바깥과 끊긴 빈 공간입니다"),
      advice: t("실제 소자에서는 신뢰성 문제(수분 갇힘·응력 집중)의 원인이 됩니다."),
    });
  }

  return out;
}

function totalDose(conc: Float32Array[]): number {
  let s = 0;
  for (const f of conc) for (let i = 0; i < f.length; i++) s += f[i];
  return s;
}

/** 심각도 순으로 정렬해 보여주기 좋게. 같은 심각도면 단계 순. */
export function sortDiagnostics(d: Diagnostic[]): Diagnostic[] {
  const rank: Record<Severity, number> = { error: 0, warn: 1, info: 2 };
  return [...d].sort((a, b) => rank[a.severity] - rank[b.severity] || a.step - b.step);
}

export function countBySeverity(d: Diagnostic[]): Record<Severity, number> {
  const c: Record<Severity, number> = { error: 0, warn: 0, info: 0 };
  for (const x of d) c[x.severity]++;
  return c;
}
