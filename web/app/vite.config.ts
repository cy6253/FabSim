import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { execSync } from "node:child_process";
import { serviceWorker } from "./sw/plugin";

/**
 * 빌드 도장.
 *
 * 의견을 받으면 제일 먼저 묻게 되는 것이 "어느 판을 보고 계셨나요"다. 사용자가
 * 알 리 없으므로 빌드할 때 박아 둔다. git이 없는 곳에서 빌드해도 죽지 않는다.
 */
function stamp(): string {
  const day = new Date().toISOString().slice(0, 10);
  try {
    return `${execSync("git rev-parse --short HEAD").toString().trim()} ${day}`;
  } catch {
    return `dev ${day}`;
  }
}

export default defineConfig({
  // 상대 경로로 빌드한다 — GitHub Pages 같은 하위 경로 호스팅에서도 그대로 돈다.
  base: "./",
  // 오프라인 — dist를 다 만든 뒤 그 목록으로 sw.js를 쓴다 (sw/plugin.ts).
  plugins: [react(), serviceWorker()],
  define: { __BUILD__: JSON.stringify(stamp()) },
  // 시뮬레이션 코어는 프레임워크 무관한 순수 TS다 (설계: fabsim3d-stack).
  // 테스트는 node 환경에서 돌려 DOM 없이 코어만 검증한다.
  test: {
    globals: true,
    environment: "node",
    include: ["src/**/*.test.ts"],
    testTimeout: 120_000,
    // CMOS 예제 한 벌이 64초다. beforeAll에서 돌리므로 hook도 넉넉해야 한다.
    hookTimeout: 180_000,
    // 워커가 진행 보고의 응답을 집을 틈을 만든다. 이유는 setup 파일에 적었다.
    setupFiles: ["./src/test-setup.ts"],
  },
});
