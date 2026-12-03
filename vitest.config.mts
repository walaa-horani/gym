import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Real services: docker compose locally, service containers in CI. Never the development database.
const DATABASE_URL = process.env.CI ? process.env.DATABASE_URL : "postgresql://gym:gym@localhost:5433/gym_test";
const redisUrl = new URL((process.env.CI && process.env.REDIS_URL) || "redis://localhost:6381");
redisUrl.pathname = "/15";

export default defineConfig({
  resolve: {
    // Resolves the `@/*` alias from tsconfig.json.
    tsconfigPaths: true,
    alias: { "server-only": fileURLToPath(new URL("./tests/support/server-only.ts", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    env: {
      DATABASE_URL: DATABASE_URL ?? "",
      REDIS_URL: redisUrl.href,
      APP_URL: "http://gym.test",
      // Throwaway value for tests only.
      GATE_TOKEN_SECRET: "test-only-gate-secret-0123456789abcdef",
    },
    globalSetup: "./tests/support/global-setup.ts",
    setupFiles: "./tests/support/setup.ts",
    // All files share one database.
    fileParallelism: false,
  },
});
