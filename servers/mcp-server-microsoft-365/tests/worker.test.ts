import { execFileSync } from "node:child_process";
import { test, expect } from "vitest";
test("Word, PDF, limits and isolated audit policy checks", () => {
  const output = execFileSync("python3", ["-I", "-B", "-S", "tests/worker_checks.py"], {
    env: { PATH: "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  expect(output.length).toBe(0);
}, 30000);
