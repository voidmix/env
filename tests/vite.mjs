import { build, loadEnv } from "vite";
import { runInNewContext } from "node:vm";
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { writeFileSync } from "node:fs";

export async function verifyVite(root) {
  writeFileSync(
    join(root, ".env.production"),
    "VITE_EXAMPLE=public-value\nVITE_APP_EXAMPLE=app-value\nAPI_SECRET=hidden-test-value\n",
  );
  const { defineEnv, definePreset, z } = await import(
    pathToFileURL(join(root, "node_modules/@voidmix/env/dist/index.js")).href
  );
  const base = definePreset({ server: { API_SECRET: z.string() } });
  const server = definePreset({ extends: [base] });
  const keys = Object.keys(server.server);
  const loaded = loadEnv("production", root, keys);
  const config = defineEnv({ ...server, runtimeEnv: loaded });
  assert.equal(config.API_SECRET, "hidden-test-value");
  for (const envPrefix of [undefined, "VITE_APP_"]) {
    const key = envPrefix ? "VITE_APP_EXAMPLE" : "VITE_EXAMPLE";
    const entry = join(root, "browser.js");
    writeFileSync(
      entry,
      `
    import {createEnv,definePreset,z,EnvError} from "@voidmix/env";
    import {runtime} from "@voidmix/env/presets";
    const client=definePreset({client:{${key}:z.string()}});
    const base=definePreset({extends:[runtime,client],server:{API_SECRET:z.string()}});
    const app=definePreset({extends:[base]});
    const config=createEnv({...app,envPrefix:${JSON.stringify(envPrefix)}});
    let blocked=false;
    try{config.API_SECRET}catch(e){blocked=e instanceof EnvError}
    globalThis.probe=JSON.stringify({config,blocked});
  `,
    );
    const bundle = await build({
      root,
      configFile: false,
      envPrefix,
      logLevel: "error",
      build: {
        write: false,
        lib: { entry, formats: ["iife"], name: "BrowserEnv" },
        minify: false,
      },
    });
    const js = [bundle].flat()[0].output[0].code;
    assert(!js.includes("hidden-test-value"));
    if (envPrefix) assert(!js.includes("public-value"));
    const context = { window: {}, URL, TextEncoder, TextDecoder };
    runInNewContext(js, context);
    assert.deepEqual(JSON.parse(context.probe), {
      config: {
        NODE_ENV: "production",
        [key]: envPrefix ? "app-value" : "public-value",
      },
      blocked: true,
    });
  }
  console.log(
    "Verified Vite server and browser environments with default and custom prefixes",
  );
}
