import { build } from "vite";
import { runInNewContext } from "node:vm";
import assert from "node:assert/strict";
import { join } from "node:path";
import { writeFileSync } from "node:fs";

export async function verifyVite(root) {
  writeFileSync(
    join(root, ".env.production"),
    "VITE_EXAMPLE=public-value\nAPI_SECRET=hidden-test-value\n",
  );
  const entry = join(root, "browser.js");
  writeFileSync(
    entry,
    `
    import {createEnv,definePreset,z,EnvError} from "@voidmix/env";
    import {runtime} from "@voidmix/env/presets";
    const client=definePreset({client:{VITE_EXAMPLE:z.string()}});
    const config=createEnv({extends:[runtime,client],server:{API_SECRET:z.string()}});
    let blocked=false;
    try{config.API_SECRET}catch(e){blocked=e instanceof EnvError}
    globalThis.probe=JSON.stringify({config,blocked});
  `,
  );
  const bundle = await build({
    root,
    configFile: false,
    logLevel: "error",
    build: {
      write: false,
      lib: { entry, formats: ["iife"], name: "BrowserEnv" },
      minify: false,
    },
  });
  const js = [bundle].flat()[0].output[0].code;
  assert(!js.includes("hidden-test-value"));
  const context = { window: {}, URL, TextEncoder, TextDecoder };
  runInNewContext(js, context);
  assert.deepEqual(JSON.parse(context.probe), {
    config: { NODE_ENV: "production", VITE_EXAMPLE: "public-value" },
    blocked: true,
  });
  console.log("Verified Vite production browser bundle");
}
