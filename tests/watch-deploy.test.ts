import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("a deploy replaces its own script and leaves another gamemode's compiled one in the addon", () => {
  const dir = mkdtempSync(join(tmpdir(), "watch-deploy-"));
  mkdirSync(join(dir, "dist"));
  writeFileSync(join(dir, "dist", "gamemode.vjs"), "");
  const cs2 = join(dir, "cs2");
  const scripts = join(cs2, "game", "csgo_addons", "cs2_gamemode_framework", "scripts");
  mkdirSync(scripts, { recursive: true });
  for (const file of ["gamemode.vjs_c", "other.vjs_c"]) writeFileSync(join(scripts, file), "");

  const command = ["bun", "tools/build/watch-deploy.mjs", "--once", "--root", dir];
  const run = Bun.spawnSync(command, { env: { ...process.env, CS2_INSTALL_PATH: cs2 } });
  expect(run.exitCode).toBe(0);
  expect(readdirSync(scripts).sort()).toEqual(["gamemode.vjs", "other.vjs_c"]);
});
