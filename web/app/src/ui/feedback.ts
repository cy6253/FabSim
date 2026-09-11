/**
 * 의견 보내기.
 *
 * 자유 서술만 받으면 "안 돼요"밖에 안 온다. 재현할 수 없는 신고는 고칠 수가
 * 없으므로, 사람이 적는 것과 **기계가 아는 것**을 나눠 담는다. 기계가 아는
 * 것 — 브라우저, 격자, 보고 있던 단계, 마지막 오류 — 은 여기서 모아 폼에
 * 미리 채워 넣고, 사람은 "무엇을 하려다 무엇이 이상했는지"만 쓰면 된다.
 *
 * 레시피 자체는 주소에 못 넣는다(마스크가 들어간 프로젝트는 수십 KB이고
 * 주소 길이 한도를 넘는다). 대신 클립보드에 얹어 두고 폼에서 붙여 넣게 한다.
 *
 * 서버는 쓰지 않는다. 이 앱에는 서버에서 도는 코드가 한 줄도 없고
 * (fabsim3d-stack), 의견 하나 받자고 그 성질을 버릴 이유가 없다.
 */
import { t } from "../i18n";

/** 빌드 도장. vite.config에서 박는다. */
declare const __BUILD__: string;

/**
 * 구글 폼 주소와 칸 id.
 *
 * **비어 있으면 단추가 아예 안 나온다.** 눌러도 아무 일 없는 단추는 없는
 * 것보다 나쁘다 — 사용자는 의견을 보냈다고 생각하고 떠난다.
 *
 * 채우는 법: 폼에서 [⋮ → 미리 채워진 링크 가져오기]로 각 칸에 아무 글자나
 * 넣고 링크를 뽑으면 `entry.123456789=…` 꼴로 칸 id가 보인다.
 */
export const FEEDBACK = {
  /** 예: "https://docs.google.com/forms/d/e/1FAIpQL…/viewform" */
  url: "",
  /** 사람이 쓰는 칸은 폼이 알아서 비워 둔다. 여기는 기계가 채우는 칸만. */
  entryContext: "",
} as const;

export const feedbackReady = () => FEEDBACK.url !== "" && FEEDBACK.entryContext !== "";

export interface FeedbackContext {
  /** 레시피 이름 */
  project: string;
  /** 지금 보고 있던 단계 (1부터) */
  step: number;
  steps: number;
  /** 그 단계가 무엇인지 — "증착 SiO2" 같은 것 */
  label?: string;
  grid: { nx: number; ny: number; nz: number };
  /** 배너에 떠 있던 오류가 있으면 */
  error?: string;
}

/** 폼에 미리 채울 한 덩이. 사람이 읽을 수 있게 줄로 적는다. */
export function contextText(c: FeedbackContext): string {
  const g = c.grid;
  const cells = (g.nx * g.ny * g.nz) / 1e6;
  const lines = [
    t("빌드: {0}", typeof __BUILD__ === "string" ? __BUILD__ : "?"),
    t("레시피: {0}", c.project),
    t("단계: {0}/{1}{2}", c.step, c.steps, c.label ? ` (${c.label})` : ""),
    t("격자: {0}×{1}×{2} = {3}M", g.nx, g.ny, g.nz, cells.toFixed(2)),
    t("브라우저: {0}", navigator.userAgent),
    t("화면: {0}×{1}", window.innerWidth, window.innerHeight),
  ];
  if (c.error) lines.push(t("오류: {0}", c.error));
  return lines.join("\n");
}

/**
 * 폼을 새 창으로 연다. 레시피를 주면 클립보드에 먼저 얹는다.
 *
 * 클립보드는 실패할 수 있다(권한, 안전하지 않은 접속). 실패해도 폼은 열어야
 * 한다 — 의견을 보내려던 사람을 아무 말 없이 막아 세우는 것이 제일 나쁘다.
 */
export async function openFeedback(
  c: FeedbackContext,
  recipe?: string,
): Promise<{ copied: boolean }> {
  let copied = false;
  if (recipe) {
    try {
      await navigator.clipboard.writeText(recipe);
      copied = true;
    } catch {
      // 못 담았으면 못 담은 대로. 아래에서 폼은 그대로 연다.
    }
  }
  const u = new URL(FEEDBACK.url);
  u.searchParams.set(FEEDBACK.entryContext, contextText(c));
  u.searchParams.set("usp", "pp_url");
  window.open(u.toString(), "_blank", "noopener");
  return { copied };
}
