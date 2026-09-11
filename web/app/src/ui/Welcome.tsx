/**
 * 처음 온 사람에게 보이는 카드.
 *
 * 이 앱은 열면 곧바로 웨이퍼 단면이 떠 있다. 아는 사람에게는 그것으로 충분한데,
 * 처음 보는 사람에게는 **무엇을 보고 있는지도, 무엇을 눌러야 하는지도** 없다.
 * 화면에 있는 것을 다 설명하려 들면 아무도 안 읽으므로, 하는 일은 셋뿐이다.
 *
 *  ① 여기가 무엇을 하는 곳인지 한 줄
 *  ② 화면이 세 조각이라는 것 — 왼쪽 레시피, 가운데 웨이퍼, 오른쪽 값
 *  ③ **예제 하나를 대신 돌려 준다.** 읽는 것보다 도는 것을 보는 편이 빠르다
 *
 * 한 번 닫으면 다시 안 뜬다(localStorage). 다시 보고 싶으면 ⋯ 메뉴에 있다.
 */
import { t } from "../i18n";

export function Welcome(p: { onRun: () => void; onSkip: () => void }) {
  return (
    <div className="modal" onClick={p.onSkip}>
      <div className="modal-box welcome" onClick={(e) => e.stopPropagation()}>
        <h2>{t("반도체 공정을 한 단계씩 쌓아 보는 곳")}</h2>
        <p className="lead">
          {t("기판에 막을 올리고, 마스크로 가리고, 깎습니다. 한 단계를 고칠 때마다 단면이 어떻게 달라지는지 그 자리에서 보입니다.")}
        </p>

        <ul className="parts">
          <li>
            <b>{t("왼쪽")}</b> {t("공정 순서. 단계를 누르면 그때까지의 웨이퍼가 보입니다")}
          </li>
          <li>
            <b>{t("가운데")}</b> {t("웨이퍼를 잘라 놓은 3D. 끌어서 돌리고, 위 슬라이더로 자르는 자리를 옮깁니다")}
          </li>
          <li>
            <b>{t("오른쪽")}</b> {t("고른 단계의 값. 온도든 두께든 바꾸면 곧바로 다시 계산합니다")}
          </li>
        </ul>

        <div className="acts">
          <button className="primary" onClick={p.onRun}>
            {t("안내 따라 둘러보기")}
          </button>
          <button onClick={p.onSkip}>{t("그냥 둘러보기")}</button>
        </div>
        <p className="dimline">
          {t("트렌치 예제를 따라가며 어느 단추가 무엇을 하는지 여덟 대목으로 짚어 드립니다. 중간에 아무 때나 그만둘 수 있고, ⋯ 메뉴에서 다시 열립니다.")}
        </p>
      </div>
    </div>
  );
}
