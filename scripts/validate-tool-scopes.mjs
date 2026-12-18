#!/usr/bin/env node
/**
 * Validates per-tool OAuth scopes in every servers/<name>/mcp-config.json and
 * servers/<name>/entries/<app>/mcp-config.json.
 *
 * For each server whose auth.type is "oauth2":
 *   - every entry of `tools` must have a `scopes` array of strings
 *     (an empty array means "only baseline identity scopes needed");
 *   - every scope listed on a tool must be a member of that server's
 *     auth.oauth2.scopes.
 *
 * Servers with other auth types are skipped. Run: npm run validate:scopes
 */
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const serversDir = join(root, "servers");
const errors = [];
let checked = 0;

// Collect servers/<name>/mcp-config.json plus any per-app
// servers/<name>/entries/<app>/mcp-config.json (multi-entry servers).
const targets = [];
for (const name of readdirSync(serversDir).sort()) {
  const base = join(serversDir, name);
  targets.push([name, join(base, "mcp-config.json")]);
  const entriesDir = join(base, "entries");
  if (existsSync(entriesDir)) {
    for (const entry of readdirSync(entriesDir).sort()) {
      targets.push([`${name}/entries/${entry}`, join(entriesDir, entry, "mcp-config.json")]);
    }
  }
}

for (const [dir, file] of targets) {
  if (!existsSync(file)) continue;
  let config;
  try {
    config = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    errors.push(`${dir}: invalid JSON (${e.message})`);
    continue;
  }
  if (config.auth?.type !== "oauth2") continue;
  checked++;

  const allowed = config.auth.oauth2?.scopes;
  if (!Array.isArray(allowed)) {
    errors.push(`${dir}: auth.oauth2.scopes must be an array`);
    continue;
  }
  const allowedSet = new Set(allowed);
  const seen = new Set();

  for (const tool of config.tools ?? []) {
    const label = `${dir}: tool "${tool.name}"`;
    if (seen.has(tool.name)) errors.push(`${label} is listed more than once`);
    seen.add(tool.name);
    if (!Array.isArray(tool.scopes)) {
      errors.push(`${label} is missing a "scopes" array`);
      continue;
    }
    if (tool.group !== undefined && (typeof tool.group !== "string" || tool.group === "")) {
      errors.push(`${label} has an invalid "group" (must be a non-empty string when present)`);
    }
    for (const scope of tool.scopes) {
      if (typeof scope !== "string") {
        errors.push(`${label} has a non-string scope`);
      } else if (!allowedSet.has(scope)) {
        errors.push(`${label} needs scope "${scope}" which is not in auth.oauth2.scopes`);
      }
    }
  }
}

if (errors.length > 0) {
  console.error(`Tool scope validation failed (${errors.length} problem(s)):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(`Tool scope validation passed for ${checked} OAuth2 server(s).`);
