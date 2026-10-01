/**
 * 빌드 결과를 보고 서비스 워커를 쓴다.
 *
 * 무엇을 캐시에 담을지는 빌드가 끝나야 안다 — 파일 이름에 내용 해시가
 * 박히기 때문이다. 그래서 dist가 다 만들어진 뒤(closeBundle) 디스크를 그대로
 * 훑는다. 번들 목록만 보면 public/에서 복사된 파일(아이콘·매니페스트)이 빠진다.
 *
 * 손으로 쓴 목록이 없으므로 파일이 늘거나 이름이 바뀌어도 고칠 곳이 없다.
 * 라이브러리(vite-plugin-pwa)를 들이지 않은 이유도 같다 — 이 앱에 필요한
 * 것은 "dist를 통째로 쥔다" 하나이고, 그건 이 파일 하나로 끝난다.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const here = dirname(fileURLToPath(import.meta.url));

/**
 * 담지 않는 것.
 *
 * - index.html: "./"로 담는다. 배포처(Cloudflare)가 /index.html을 /로 돌려
 *   보내는데, 돌려보내진 응답을 페이지로 내주면 브라우저가 거부한다.
 * - og.png: 링크 미리보기를 만드는 크롤러만 가져간다. 앱은 안 쓴다.
 * - .map: 개발자 도구만 쓴다.
 */
const SKIP = (p: string) => p === "sw.js" || p === "index.html" || p === "og.png" || p.endsWith(".map");

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
  );
}

export function serviceWorker(): Plugin {
  let outDir = "";
  return {
    name: "fabsim-sw",
    apply: "build",
    configResolved(c) {
      outDir = resolve(c.root, c.build.outDir);
    },
    closeBundle() {
      const files = walk(outDir)
        .map((f) => relative(outDir, f).split(sep).join("/"))
        .filter((p) => !SKIP(p))
        .sort();
      // 판 번호는 담긴 내용 전체의 해시다. index.html도 섞는다 — 담는 이름은
      // "./"지만 내용이 바뀌면 새 판이어야 한다.
      const h = createHash("sha256");
      for (const p of [...files, "index.html"]) h.update(p).update("\0").update(readFileSync(join(outDir, p)));
      const version = h.digest("hex").slice(0, 12);

      const precache = ["./", ...files.map((p) => `./${p}`)];
      const src = readFileSync(join(here, "sw.js"), "utf8")
        .replace("__VERSION__", JSON.stringify(version))
        .replace("__PRECACHE__", JSON.stringify(precache));
      writeFileSync(join(outDir, "sw.js"), src);
      console.log(`sw.js — 판 ${version}, 파일 ${precache.length}개`);
    },
  };
}
