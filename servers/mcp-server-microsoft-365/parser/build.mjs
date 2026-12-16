import { cpSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync, execFileSync } from "node:child_process";
const dir = "build/parser";
const cache = "node_modules/.cache/m365-wheels";
const env = { PATH: "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin" };
const pip = ["-m", "pip", "--isolated"];
const options = [
  "--disable-pip-version-check",
  "--only-binary=:all:",
  "--no-deps",
  "--require-hashes",
  "-r",
  "parser/requirements.txt",
];
const install = (source) => [
  ...pip,
  "install",
  "--no-index",
  "--no-compile",
  "--ignore-installed",
  "--find-links",
  source,
  "--target",
  `${dir}/lib`,
  ...options,
];
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
if (!existsSync(cache) || spawnSync("python3", install(cache), { env }).status !== 0) {
  if (process.env.M365_OFFLINE === "1")
    throw Error("Compatible verified wheels required for offline build");
  const temp = mkdtempSync(join(tmpdir(), "m365-wheels-"));
  try {
    execFileSync("python3", [...pip, "download", ...options, "--dest", temp], {
      env,
      stdio: "inherit",
    });
    rmSync(`${dir}/lib`, { recursive: true, force: true });
    execFileSync("python3", install(temp), { env, stdio: "inherit" });
    rmSync(cache, { recursive: true, force: true });
    cpSync(temp, cache, { recursive: true });
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
copyFileSync("parser/worker.py", `${dir}/worker.py`);

copyFileSync("parser/word.py", `${dir}/word.py`);
