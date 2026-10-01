# FabSim3D 설계 로그

Claude Code 세션에서 축적된 설계 결정 기록입니다. 다른 컴퓨터에서 이 저장소를 clone하면 코드와 함께 여기 있는 설계 맥락도 참조할 수 있습니다. Claude에게 이 폴더를 먼저 읽게 하면 처음부터 설명하지 않아도 이어서 작업할 수 있습니다.

**현재 상태 (2026-10-02):** 로드맵 M1c~M5 **전부 완료**, 그 뒤로 전류 측정까지 들어갔다.
실제 앱이 `web/app/`에 Vite + React 18 + TypeScript + Three.js로 있고, 테스트 18파일 268건 / 약 139초.
https://fabsim.cy6253.workers.dev 에서 서비스한다(Cloudflare가 `main`을 빌드, GitHub
Actions는 검사만). 레시피는 목록 UI로 편집한다 — **노드 그래프 에디터는 제거됐다**
(React Flow 채택 결정은 뒤집혔다).

9/6 이후 들어간 것:
- **전류 측정** (9/7~9/11) — 전극 노드, 측정 탭(한 점·I–V·전달 특성), 전위·전류밀도 색칠. `main`에 병합됨
- **예제 정리** — 목록에 트렌치·LOCOS·STI·CMOS 인버터·MOSFET 전류. NMOS·DRAM·3D NAND는 뺐고, FinFET은 `recipes/`에 파일로만
- **처음 온 사람** — 안내 카드, 사용법 둘러보기, 이 단계가 겨누는 자리(마스크) 3D 겹쳐 보기
- **영어 화면** (9/11) — 한국어 원문이 키, `i18n.test.ts`가 사전과 코드를 맞춘다
- **호스팅** — GitHub Pages → Cloudflare (저장소 비공개 전환). 죽은 Unity 프로젝트 제거
- **오프라인·링크 미리보기** (10/2) — 서비스 워커, og 태그와 og.png

## 색인

- [FabSim3D 목표](fabsim3d-goal.md) — 교육용 공정 시뮬레이터 샌드박스, TCAD 아님. 물리 PDE 추천은 이미 철회됨
- [스택 확정](fabsim3d-stack.md) — TypeScript + Three.js 브라우저 실행. **현재 PC에는 Node가 있다** (M1·M2 시절 제약 해제)
- [전류 시뮬레이션 설계](fabsim3d-current.md) — 비선형 σ 반복으로 정류·채널까지. 소자를 인식하지 않는 국소 규칙. **구현·`main` 병합 완료** (9/8)
- [작업 방식](fabsim3d-working-mode.md) — 사용자는 가이드, 구현은 전부 Claude. 한 번에 한 주제씩
- [질문은 간략히](fabsim3d-ask-briefly.md) — 선택지와 추천만. 긴 배경 설명 금지
- [설계 우선](fabsim3d-design-first.md) — 구현 서두르지 말 것. 주장은 스크립트/벤치마크로 검증
- [증착 연산자 결정](fabsim3d-deposition-decision.md) — 거리 지도 + 스텝 커버리지, EDT feature transform
- [컬럼 가정 문제](fabsim3d-column-assumption.md) — 기존 Unity 코드의 GetTopZ 기반 2.5D 가정이 깨지는 이유
- [연결성 원시연산](fabsim3d-connectivity-primitive.md) — 봉인·채우기·확산이 공유하는 "바깥과 이어져 있는가" 검사
- [연산자 세트](fabsim3d-operator-set.md) — 공정 노드 12개 = 원시연산 4개의 조합. 결정 A~U
- [아키텍처 결정](fabsim3d-architecture.md) — 스냅샷·재실행, 분기, 마스크, 지연 평가
- [검증 기록](fabsim3d-verification-log.md) — 파이썬 수치 검증과 그로 바뀐 결정. EDT 근사가 통하는 조건
- [프로젝트 전반 검토](fabsim3d-project-review.md) — 층별 성숙도 진단과 로드맵 M1c~M5 (**전부 완료됨**)
- [M1 마일스톤](fabsim3d-m1.md) — 파이썬 참조 구현과 초기 브라우저 코어
- [M2 연산자 구현](fabsim3d-m2.md) — 공정 노드 12종 구현·검증. CMP는 수직 하강, 어닐은 CN
- [M3 실제 빌드](fabsim3d-m3.md) — **앱 완성.** 코어 단일화·재질 데이터화·프로젝트 모델·실행기·화면
- [물리 현상 검토](fabsim3d-physics-review.md) — 연산자 12종 모델 재점검. 결함 3건·개선 9건 반영 완료
- [M4·M5 교육 계층과 마무리](fabsim3d-m4.md) — 진단·측정, 마스크 디자이너, 표 편집, 영속화, 배포
- [완성 직전 전체 검토](fabsim3d-improvement-review.md) — 개선 22건 전부 구현. 실측 기준선과 **지시서가 틀렸던 5곳**
- [오프라인·링크 미리보기](fabsim3d-offline-share.md) — 서비스 워커(목록 자동, skipWaiting 안 함), og 태그·og.png. 서버를 진짜로 끄는 점검
