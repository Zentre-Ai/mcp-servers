import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { Refusal } from "./result.js";

export const formats = {
  txt: "text/plain",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
} as const;
export type Format = keyof typeof formats;
const worker = fileURLToPath(new URL("../../build/parser/worker.py", import.meta.url));
const reply = z.union([
  z.object({
    code: z.enum([
      "encrypted",
      "invalid_encoding",
      "no_text",
      "invalid_input",
      "malformed_file",
      "unsafe_file",
      "file_too_large",
      "parser_memory",
      "parser_failed",
    ]),
  }),
  z.object({ notes: z.array(z.string()), text: z.string().max(40_000), truncated: z.boolean() }),
]);
let active = 0;
export async function withDocumentSlot<T>(run: () => Promise<T>) {
  if (active >= 2) throw new Refusal("parser_busy");
  active++;
  try {
    return await run();
  } finally {
    active--;
  }
}
export async function parseDocument(
  bytes: Buffer,
  format: Format,
  offset: number,
  signal: AbortSignal
) {
  signal.throwIfAborted();
  try {
    const raw = await runWorker(bytes, format, offset, signal);
    const part = reply.parse(JSON.parse(raw));
    if ("code" in part) throw new Refusal(part.code);
    if ([...part.text].length > 20_000) throw new Refusal("parser_failed");
    return part;
  } catch (e) {
    if (e instanceof Refusal) throw e;
    throw new Refusal("parser_failed");
  }
}

function runWorker(bytes: Buffer, format: Format, offset: number, signal: AbortSignal) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn("python3", ["-I", "-B", "-S", worker, format, String(offset)], {
      env: { PATH: "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin" },
      detached: true,
      cwd: "/",
      stdio: ["pipe", "pipe", "ignore"],
    });
    let output = "";
    let failure: Refusal | undefined;
    const stop = (reason: Refusal) => {
      failure ??= reason;
      if (child.pid) {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ESRCH") child.kill("SIGKILL");
        }
      }
    };
    const abort = () => stop(new Refusal("try_later"));
    const timer = setTimeout(() => stop(new Refusal("parse_timeout")), 5000);
    signal.addEventListener("abort", abort, { once: true });
    child.on("error", () => {
      failure = new Refusal("parser_failed");
    });
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      if (output.length + chunk.length > 256 * 1024) stop(new Refusal("parser_failed"));
      else output += chunk;
    });
    child.stdin.on("error", () => {});
    child.once("close", (code) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      if (failure) reject(failure);
      else if (code !== 0) reject(new Refusal(code === 72 ? "parser_memory" : "parser_failed"));
      else resolve(output);
    });
    child.stdin.end(bytes);
  });
}
