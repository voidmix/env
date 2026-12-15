# @voidmix/env

[![npm](https://img.shields.io/npm/v/@voidmix/env)](https://www.npmjs.com/package/@voidmix/env)
[![CI](https://github.com/voidmix/env/actions/workflows/ci.yml/badge.svg)](https://github.com/voidmix/env/actions/workflows/ci.yml)

Compose environment schemas across packages. Validate once at startup and use typed values throughout your app. Works with Node.js 20+, Bun and Vite. ESM only.

## Quick start

```sh
npm install @voidmix/env zod@^4
```

Each package exports a schema named `xxxEnv` and a zero-argument reader named `envs`. Importing the module only declares the schema. Call `envs()` in code that needs the package's validated values.

```ts
// database.ts
import { createEnv, definePreset, z } from "@voidmix/env";

export const databaseEnv = definePreset({
  server: { DATABASE_URL: z.url() },
});

export const envs = () => createEnv(databaseEnv);
```

```ts
// email.ts
import { createEnv, definePreset, z } from "@voidmix/env";

export const emailEnv = definePreset({
  server: { SMTP_FROM: z.email().optional() },
});

export const envs = () => createEnv(emailEnv);
```

```ts
// social.ts
import { createEnv, definePreset, z } from "@voidmix/env";

export const socialEnv = definePreset({
  server: { GITHUB_CLIENT_ID: z.string().optional() },
});

export const envs = () => createEnv(socialEnv);
```

In the application, import the named presets and pass them to `extends`. The API can then validate all of its fields in one call.

```ts
// env.ts
import { createEnv, definePreset, z } from "@voidmix/env";
import { databaseEnv } from "./database.js";
import { emailEnv } from "./email.js";
import { socialEnv } from "./social.js";

export const apiEnv = definePreset({
  extends: [databaseEnv, emailEnv, socialEnv],
  server: { BETTER_AUTH_SECRET: z.string().min(32) },
});

export const envs = () => createEnv(apiEnv);
```

Set `DATABASE_URL` and `BETTER_AUTH_SECRET` in the server environment before calling `envs()`. Your runtime or deployment platform loads the values. Each call reads the current environment, so keep the result if you want one snapshot for the lifetime of the server.

```ts
// main.ts
import { envs } from "./env.js";

const config = envs();
config.DATABASE_URL; // string
config.SMTP_FROM; // string | undefined
config.GITHUB_CLIENT_ID; // string | undefined
config.BETTER_AUTH_SECRET; // string
```

A database migration can import `envs` from `./database.js` instead. It only needs `DATABASE_URL`.

## Sources and scopes

| API         | Sources, highest priority first                                    | Public prefix           |
| ----------- | ------------------------------------------------------------------ | ----------------------- |
| `createEnv` | Explicit `runtimeEnv`, Vite `import.meta.env`, `process.env`       | `VITE_`                 |
| `defineEnv` | Explicit `runtimeEnv` alone when provided, otherwise `process.env` | Optional `clientPrefix` |

`createEnv` follows Vite's default `VITE_` prefix. If you set `envPrefix` in Vite, pass the same string or array to `createEnv` (for example, `envPrefix: ["VITE_APP_", "PUBLIC_"]`). Vite does not expose its configuration to the runtime. Keep the prefix in a shared constant. An empty string is rejected.

For `createEnv`, `NODE_ENV` uses the explicit value, then `process.env.NODE_ENV`, then Vite's `MODE`. Set it explicitly when using a custom mode such as staging with the runtime preset. An explicit `undefined` clears a host value. Blank strings become `undefined`. Other strings are left untouched. Only declared keys in the active scope are read.

- **server** fields are omitted in the browser. Access throws `EnvError`. Server keys cannot use the root or active public prefix.
- **client** fields are available on both sides and must match the active prefix.
- **shared** fields are available on both sides with no prefix requirement. Only put public data here.

```ts
import { defineEnv, z } from "@voidmix/env";

const client = defineEnv({
  isServer: false,
  clientPrefix: "PUBLIC_",
  server: { TOKEN: z.string() },
  client: { PUBLIC_SITE: z.url() },
  runtimeEnv: { PUBLIC_SITE: "https://example.org" },
});

client.PUBLIC_SITE;
Object.keys(client); // ["PUBLIC_SITE"]
// client.TOKEN throws EnvError
```

Server mode is detected when `window` is absent or Vite sets `SSR` to true. Set `isServer` explicitly in workers and unusual hosts. Types describe the full environment. Access checks run at runtime. The result is shallowly frozen. Browser enumeration, spreading and JSON serialization include only declared public and shared outputs. On the server those operations **can expose secrets**. Never serialize a server environment into a page. Client guards cannot remove values already embedded by a bundler.

## Compose presets

`definePreset` preserves literal keys and nested tuples without a type assertion. Each preset may declare an `id` for diagnostics. Presets are visited depth-first, left to right. A later declaration replaces both the schema and the scope. Within one preset the order is shared, server, client. Cycles throw. Public prefixes are inherited unless a preset declares its own nonempty prefix.

```ts
import { createEnv, definePreset, env, z, type InferEnv } from "@voidmix/env";
import { runtime, vercel } from "@voidmix/env/presets";

const baseEnv = definePreset({ server: { PORT: z.string() } });
export const serviceEnv = definePreset({
  extends: [runtime, vercel, baseEnv],
  server: { PORT: env.port(8080) },
});

export const envs = () => createEnv(serviceEnv);

type Service = InferEnv<typeof serviceEnv>; // Service["PORT"] is number
```

The `runtime` preset declares shared `NODE_ENV` with a development default. The original `runtimeEnv` export from `@voidmix/env/runtime` is the same preset. The `vercel` preset declares optional server fields for the deployment flag, environment, target environment, hostnames, region, Git SHA and ref. Vercel hostnames do not require a URL scheme.

### List keys before loading values

A composed preset exposes the final schemas on `server`, `client` and `shared`. Each key appears in its winning scope, including optional keys. Reading the schemas does not load values or run validators and defaults.

```ts
// vite.config.ts
import { defineEnv } from "@voidmix/env";
import { loadEnv } from "vite";
import { apiEnv } from "./env.js";

const keys = Object.keys(apiEnv.server);
// ["DATABASE_URL", "SMTP_FROM", "GITHUB_CLIENT_ID", "BETTER_AUTH_SECRET"]

export function loadServerEnv(mode: string, envDir: string) {
  const loaded = loadEnv(mode, envDir, keys);
  // Vite matches prefixes. Keep only exact names from the preset.
  const runtimeEnv = Object.fromEntries(keys.map((key) => [key, loaded[key]]));
  return defineEnv({ ...apiEnv, runtimeEnv });
}
```

The application still calls `envs()`. This configuration helper uses `defineEnv` with an explicit input so validation only sees the selected values.

Vite exposes `VITE_` variables to browser code by default. The third argument to `loadEnv` selects prefixes for the configuration process only. Keep this example in server-side configuration. A server schema cannot hide a value that Vite already exposed to the browser.

## Helpers

Each helper returns a Zod schema. Add `.optional()`, `.default()` or refinements as needed.

| Helper                | Output                                                                                                |
| --------------------- | ----------------------------------------------------------------------------------------------------- |
| `env.port(3000)`      | Integer from 1 to 65535. Accepts numbers or decimal strings                                           |
| `env.boolean(false)`  | Boolean. Uses Zod stringbool for strings, including false, off and 0                                  |
| `env.list(",")`       | Array of trimmed, nonempty strings. Comma is the default separator                                    |
| `env.url()`           | URL string validated with Zod                                                                         |
| `env.duration("30s")` | Nonnegative integer milliseconds. Supports numbers, numeric strings and single ms, s, m, h or d units |

Port, boolean and duration defaults are optional. Omit the argument to require a value.

## Validation and errors

Zod runs once on the composed shape. Use `.default()` for an output fallback or `.prefault()` to pass a fallback through validation and transforms.

```ts
import { defineEnv, z } from "@voidmix/env";

const config = defineEnv({
  server: { PORT: z.string() },
  runtimeEnv: { PORT: "8080" },
  transform: (shape) => z.object({ ...shape, PORT: z.coerce.number().int() }),
});

config.PORT; // number
config._schema; // final Zod schema
```

- `transform(shape, isServer)` returns the final Zod schema. Use the provided shape for the current scope. Browser outputs are restricted to the public keys from that shape.
- The default `EnvError` reports keys and validation reasons without copying raw values or validator messages. `onError(issues)` receives original issues and must throw. Keep sensitive details out of logs.
- `onInvalidAccess(key)` customizes browser access errors and must throw.
- `skip: true` bypasses parsing, preserving access checks and top-level Zod defaults. Output types still describe the validated path. Raw values may have different types.
- The keys `_schema`, `__proto__`, `prototype`, `constructor`, `then`, `toJSON`, `__esModule` and `$$typeof` are reserved.

## Standard Schema

Use `@voidmix/env/standard` with Standard Schema v1 validators, including Valibot and Zod. This entry has no Zod import.

```sh
npm install @voidmix/env valibot
```

```ts
import { createEnv, definePreset } from "@voidmix/env/standard";
import * as v from "valibot";

export const apiEnv = definePreset({
  server: { PORT: v.pipe(v.string(), v.digits(), v.transform(Number)) },
});

export const envs = () => createEnv(apiEnv);
```

This entry exports `createEnv`, `defineEnv`, `definePreset`, `EnvError`, `Preset`, and `InferEnv`. Use `createEnvAsync` or `defineEnvAsync` with asynchronous validators. Fields are validated independently. The same composition, sources, access rules and callbacks apply. Skipping validation returns raw values. Object-level `transform` and `_schema` belong to the Zod entry.

## Upgrading from alpha

Install Zod 4 explicitly for the root, runtime and presets entries. Invalid prefixes now fail during setup. Check nested client keys and custom prefixes. Default handling follows Zod 4 and results are shallowly frozen. See the [changelog](./CHANGELOG.md).

## Development

When changing the public API or recommended usage, update this README in the same change and run the affected examples before publishing.

Run `bun install --frozen-lockfile` and `bun run check` to typecheck, test, build and verify installed tarballs with Node, Bun and a Vite production bundle. Preview a release with `bun run release patch --dry-run`. From a clean main branch, `bun run release patch` pushes the commit and tag. GitHub Actions verifies the tagged build and publishes through npm trusted publishing using `publish.yml` and the `npm` environment.

[Apache-2.0](./LICENSE)
