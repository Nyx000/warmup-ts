/**
 * Bundles src/gamemode.ts into dist/gamemode.vjs.
 *
 *   bun tools/build/compile-all.mjs [--watch] [--root <dir>]
 *
 * --root builds a gamemode kept in its own repo, with WarmupTS as a dependency: that repo's
 * src/gamemode.ts, server.config.json and dist/ are used in place of this one's.
 */

import { existsSync, readFileSync, watch } from "fs";
import { join } from "path";
import { root } from "../utils/root.mjs";

const srcDir = join(root, "src");
const frameworkSrcDir = join(import.meta.dir, "../../src");
// Settings for the server being deployed to (src/core/server-config.ts); gitignored, optional
const serverConfigFile = join(root, "server.config.json");

async function build() {
  const result = await Bun.build({
    // Failures are reported below; a throw would end watch mode on the first typo
    throw: false,
    entrypoints: [join(srcDir, "gamemode.ts")],
    outdir: join(root, "dist"),
    naming: "gamemode.vjs",
    format: "esm",
    target: "browser",
    external: ["cs_script/point_script"],
    define: { SERVER_CONFIG: existsSync(serverConfigFile) ? JSON.stringify(JSON.parse(readFileSync(serverConfigFile, "utf8"))) : "undefined" },
  });
  // One at a time: joined into a string, a log loses its file and line
  for (const log of result.logs) console.error(log);
  return result.success;
}

if (!process.argv.includes("--watch")) {
  if (!(await build())) process.exit(1);
  console.log("Built dist/gamemode.vjs");
} else {
  await build();
  console.log("Watching src/ for changes");
  const onChange = async (_event, file) => {
    if (file?.endsWith(".ts") && !file.endsWith(".test.ts") && (await build())) console.log(`Rebuilt after ${file}`);
  };
  watch(srcDir, { recursive: true }, onChange);
  // A gamemode in its own repo compiles this framework's files in too
  if (srcDir !== frameworkSrcDir) watch(frameworkSrcDir, { recursive: true }, onChange);
}
