import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL(".",import.meta.url));
const suites = readdirSync(dir).filter(f => /^smoke-.*\.mjs$/.test(f));
for (const file of suites) {
  const result = spawnSync(process.execPath,[file],{cwd:dir,encoding:"utf8"});
  const failed = result.status !== 0 || /Assertion failed|FAIL/.test(result.stderr);
  console.log(failed ? "FAIL" : "PASS",file);
  if (failed) {
    console.error(result.error || result.stdout + result.stderr);
    process.exitCode = 1;
  }
}
