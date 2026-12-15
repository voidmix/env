import { verifyVite } from "./vite.mjs";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

const root = mkdtempSync(join(tmpdir(), "voidmix-consumer-"));
const tsc = resolve("node_modules/.bin/tsc");
try {
  const [archive] = JSON.parse(
    execFileSync(
      "npm",
      ["pack", "--ignore-scripts", "--json", "--pack-destination", root],
      { encoding: "utf8" },
    ),
  );
  for (const entry of archive.files)
    assert.match(
      entry.path,
      /^(dist\/.+|package\.json|README\.md|LICENSE|CHANGELOG\.md)$/,
    );
  const tarball = join(root, archive.filename);
  for (const peer of ["valibot@1.6.0", "zod@4.0.0", "zod@4.6.7"]) {
    const cwd = mkdtempSync(join(root, "client-"));
    const run = (command, ...args) =>
      execFileSync(command, args, { cwd, stdio: "inherit" });
    writeFileSync(
      join(cwd, "package.json"),
      '{"private":true,"type":"module"}',
    );
    run(
      "npm",
      "install",
      "--no-audit",
      "--no-fund",
      "--ignore-scripts",
      "--prefer-offline",
      tarball,
      peer,
    );
    const test = peer.startsWith("valibot")
      ? `
      import {createEnv, definePreset, type InferEnv} from "@voidmix/env/standard";
      import * as v from "valibot";
      const base=definePreset({client:{VITE_ID:v.pipe(v.string(),v.transform(Number))}});
      const config:InferEnv<typeof base>=createEnv({...base,isServer:false,runtimeEnv:{VITE_ID:"1"}});
      const id:number=config.VITE_ID;
      if(id!==1)throw Error("Valibot transform failed");
    `
      : `
      import {createEnv, definePreset, env, z, type InferEnv} from "@voidmix/env";
      import {runtime,vercel} from "@voidmix/env/presets";
      import {runtimeEnv} from "@voidmix/env/runtime";
      const base=definePreset({extends:[runtime,vercel],server:{PORT:env.port(3000),DEBUG:env.boolean(),TIMEOUT:env.duration("30s"),URL:env.url(),NAMES:env.list(),Y:z.string().optional()}});
      const spec=definePreset({extends:[base]});
      const config:InferEnv<typeof spec>=createEnv({...spec,isServer:true,runtimeEnv:{DEBUG:"false",PORT:"80",URL:"https://example.org",NAMES:"a,b",NODE_ENV:"test"}});
      const port:number=config.PORT;
      const debug:boolean=config.DEBUG;
      // @ts-expect-error inherited presets have no index signature
      config.UNKNOWN;
      if(runtime!==runtimeEnv||debug!==false||port!==80||config.TIMEOUT!==30000||config.NAMES.length!==2)throw Error("Incorrect outputs");
    `;
    const scope = peer.startsWith("valibot") ? "client" : "server";
    const field = scope === "client" ? "VITE_ID" : "PORT";
    const chain = Array.from(
      { length: 64 },
      (_, i) => `const layer${i + 1} = definePreset({extends:[layer${i}]});`,
    ).join("\n");
    writeFileSync(
      join(cwd, "index.ts"),
      test +
        `
      const layer0 = base;
      ${chain}
      export const app = layer64;
      export const envs = () => createEnv(app);
      const output: ReturnType<typeof envs>["${field}"] = 1;
      // @ts-expect-error Exported readers preserve transformed field types.
      const invalid: ReturnType<typeof envs>["${field}"] = "1";
      if (!Object.keys(app.${scope}).includes("${field}")) throw Error("Missing inherited key");
      const inherited: InferEnv<typeof app>["${field}"] = 1;
      // @ts-expect-error Only declared keys are available.
      app.${scope}.UNKNOWN;
    `,
    );
    run(
      tsc,
      "--strict",
      "--target",
      "es2022",
      "--module",
      "nodenext",
      "--declaration",
      "index.ts",
    );
    run("node", "index.js");
    run("bun", "index.js");
    if (peer === "zod@4.6.7") await verifyVite(cwd);
    console.log("Verified packed consumer with", peer);
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
