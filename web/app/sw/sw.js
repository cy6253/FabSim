/**
 * 서비스 워커 — 한 번 열어 본 브라우저는 네트워크 없이도 앱을 연다.
 *
 * 이 앱은 서버에서 도는 코드가 한 줄도 없다(fabsim3d-stack). 내려받을 파일만
 * 손에 쥐고 있으면 끝까지 돈다는 뜻이고, 교실 와이파이가 끊겨도 수업이 멈출
 * 이유가 없다. 이 파일은 그 파일들을 쥐고 있는 일만 한다.
 *
 * 그대로 배포되지 않는다. 빌드가 끝나면 sw/plugin.ts가 아래 두 자리표시자를
 * 채워 dist/sw.js로 쓴다 — 무엇을 담을지는 빌드 결과를 보고서야 안다.
 *
 * 전략은 두 갈래다:
 *
 *  - **페이지(index.html)는 네트워크 먼저.** 온라인이면 늘 새 판을 받는다.
 *    캐시 먼저로 하면 배포한 뒤에도 학생들이 옛 판을 한 번 더 보게 되고, 그
 *    "한 번"이 언제 끝나는지 아무도 설명할 수 없다. 네트워크가 실패할 때만
 *    캐시에 든 이 판의 index.html을 준다.
 *  - **나머지는 캐시 먼저.** 빌드가 이름에 내용 해시를 박으므로(index-Cc….js)
 *    이름이 같으면 내용도 같다. 캐시에 없으면 네트워크로 간다.
 *
 * **skipWaiting을 안 한다.** 새 판의 워커는 옛 판을 연 탭이 다 닫힐 때까지
 * 기다린다. 서두르면 새 워커가 옛 캐시를 지우는데, 열려 있던 옛 탭은 아직 옛
 * 이름의 파일(예: 시뮬레이션 워커)을 찾는다 — 배포가 그 파일을 이미 치웠으면
 * 그 탭은 오프라인에서 깨진다. 기다려도 잃는 것이 없다: 페이지가 네트워크
 * 먼저라 온라인 사용자는 어차피 새 판을 받는다.
 *
 * 같은 이유로 네트워크에서 받은 index.html을 캐시에 **넣지 않는다.** 넣으면 옛
 * 워커의 캐시에 새 판의 페이지가 들어가고, 오프라인에서 그 페이지가 옛 캐시에
 * 없는 새 파일을 찾다가 깨진다. 캐시 하나에는 한 판만 든다.
 */

/** 빌드가 채운다 — 담긴 파일들의 내용 해시. 하나라도 바뀌면 새 워커가 된다. */
const VERSION = __VERSION__;
/** 빌드가 채운다 — 이 워커 기준 상대 경로. "./"가 index.html이다. */
const PRECACHE = __PRECACHE__;

/*
 * 캐시 이름에 범위(scope)를 넣는다. 캐시 저장소는 출처(origin)마다 하나라서,
 * 같은 도메인의 두 하위 경로에 판을 올리면(미리보기 등) 범위 없이는 서로의
 * 캐시를 지운다.
 */
const PREFIX = `fabsim:${self.registration.scope}:`;
const CACHE = PREFIX + VERSION;

self.addEventListener("install", (ev) => {
  // 하나라도 못 받으면 설치 전체가 실패하고 다음 방문에 다시 시도한다.
  // 반쪽짜리 캐시로 오프라인에 들어가 깨지는 것보다 낫다.
  ev.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)));
});

self.addEventListener("activate", (ev) => {
  ev.waitUntil(
    (async () => {
      for (const k of await caches.keys()) if (k.startsWith(PREFIX) && k !== CACHE) await caches.delete(k);
      // 첫 설치 때 지금 열린 탭도 바로 맡는다 — 안 그러면 새로고침 한 번을
      // 더 해야 오프라인이 된다. 판이 바뀔 때는 옛 탭이 다 닫힌 뒤라 해가 없다.
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (ev) => {
  const req = ev.request;
  if (req.method !== "GET") return;
  // 다른 출처(의견 보내기 폼 등)는 손대지 않는다.
  if (new URL(req.url).origin !== self.location.origin) return;

  if (req.mode === "navigate") {
    ev.respondWith(
      fetch(req).catch(async () => {
        const hit = await (await caches.open(CACHE)).match("./");
        return hit ?? Response.error();
      }),
    );
    return;
  }

  ev.respondWith(
    caches
      .open(CACHE)
      .then((c) => c.match(req))
      .then((hit) => hit ?? fetch(req)),
  );
});
