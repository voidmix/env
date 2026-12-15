# @voidmix/env

## 0.1.2

- Fix TypeScript declaration generation for exported readers such as `export const envs = () => createEnv(apiEnv)` when the preset uses `extends`. The generated types preserve the validated fields without exposing private preset metadata.
- Share preset composition across the Zod and Standard Schema entries. Document how each package can export its preset and read validated values on demand.

## 0.1.1

- Read inherited schemas directly from `preset.server`, `preset.client` and `preset.shared` with Zod or Standard Schema. Later declarations replace both the schema and its scope.
- Match a custom Vite `envPrefix` in `createEnv` with a string or an array of prefixes. The default remains `VITE_`.
- Traverse deep preset chains iteratively and reduce TypeScript instantiation depth for nested `extends`. Preserve override order, inherited prefixes and circular reference checks.

## 0.1.0

First stable release from the standalone Voidmix repository.

- Add typed `definePreset`, port, boolean, duration, list and URL helpers, and runtime and Vercel presets.
- Add a Zod-independent Standard Schema v1 entry with sync and async validation.
- Resolve schema and visibility together before reading variables. Inherited public keys now use host values. Reject invalid public prefixes at initialization.
- Fix inherited-only `InferEnv` types and honor Zod 4 output defaults. Use `.prefault()` for a fallback that should be parsed.
- Report multiple invalid keys without printing raw validator messages. Freeze results and filter transformed browser output.
- Zod is now an optional peer for Standard Schema users. Install Zod 4 for the root and preset entries.

## 0.0.0-alpha.3

### Patch Changes

- 34bf76b: Accept any Zod 4 release as the peer dependency instead of requiring exactly 4.6.7, so applications keep a single shared Zod runtime without matching the development pin.

## 0.0.0-alpha.2

### Patch Changes

- Export InferEnv type helper for explicit type inference

## 0.0.0-alpha.1

### Patch Changes

- Add `InferEnv` helper type to work around TypeScript's type inference limits with deeply nested preset chains

## 0.0.0-alpha.0

Initial prerelease.

- Extract typed `createEnv` and `defineEnv` without product variables or application configuration.
- Preserve nested presets, later schema overrides, inferred output types, blank-value normalization,
  defaults, schema transforms and custom error hooks.
- Correct inherited-only preset output inference under TypeScript 7 while preserving runtime behavior.
- Keep browser access limited to declared shared and public variables.
- Export the reusable `NODE_ENV` preset through `@voidmix/env/runtime`.
- Keep Zod external as a required peer so consumer schemas share one Zod runtime.
