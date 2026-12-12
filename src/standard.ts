import type { StandardSchemaV1 as Standard } from "@standard-schema/spec";
import { EnvError, invalid, prepare, type Settings } from "./core.js";
export { EnvError };
type Shape = Readonly<Record<string, Standard>>;
export interface Preset {
  id?: string;
  extends?: readonly Preset[];
  clientPrefix?: string;
  shared?: Shape;
  server?: Shape;
  client?: Shape;
}
type Options = Preset &
  Settings & {
    onError?: (issues: readonly Standard.Issue[]) => never;
  };
type Merge<A, B> = Omit<A, keyof B> & B;
type Own<T, K extends string> =
  T extends Record<K, infer S extends Shape> ? S : {};
type Parents<T, A = {}> = T extends readonly [infer H, ...infer Rest]
  ? Parents<Rest, Merge<A, Fields<H>>>
  : A;
type Fields<T> = Merge<
  T extends { extends: infer P } ? Parents<P> : {},
  Merge<Own<T, "shared">, Merge<Own<T, "server">, Own<T, "client">>>
>;
export type InferEnv<T> = {
  readonly [K in keyof Fields<T>]: Fields<T>[K] extends Standard
    ? Standard.InferOutput<Fields<T>[K]>
    : never;
};
export function definePreset<const P extends Preset>(preset: P): P {
  return preset;
}

function validate(options: Options, merge: boolean, asyncMode: boolean) {
  const { input, shape, expose } = prepare(options, merge);
  if (options.skip) return expose(input);
  const values: Record<string, unknown> = Object.create(null);
  const issues: Standard.Issue[] = [];
  const errors = new Map<string, string>();
  function collect(key: string, result: Standard.Result<unknown>) {
    if (result.issues) {
      errors.set(key, input[key] === undefined ? "Required" : "Invalid value");
      for (const issue of result.issues)
        issues.push({ ...issue, path: [key, ...(issue.path ?? [])] });
    } else values[key] = result.value;
  }
  function finish() {
    if (errors.size) {
      if (options.onError) return options.onError(issues);
      return invalid(errors);
    }
    return expose(values);
  }
  const entries = Object.entries(shape as Shape);
  if (asyncMode)
    return Promise.all(
      entries.map(([key, schema]) => schema["~standard"].validate(input[key])),
    ).then((results) => {
      results.forEach((result, i) => collect(entries[i][0], result));
      return finish();
    });
  for (const [key, schema] of entries) {
    const result = schema["~standard"].validate(input[key]);
    if ("then" in result) {
      void Promise.resolve(result).catch(() => {});
      throw new EnvError(
        `Async schema for ${key} requires createEnvAsync or defineEnvAsync.`,
      );
    }
    collect(key, result);
  }
  return finish();
}
type CreateOptions = Options & { clientPrefix?: never };
export function createEnv<const T extends CreateOptions>(
  options: T,
): InferEnv<T> {
  return validate(options, true, false) as InferEnv<T>;
}
export function defineEnv<const T extends Options>(options: T): InferEnv<T> {
  return validate(options, false, false) as InferEnv<T>;
}
export async function createEnvAsync<const T extends CreateOptions>(
  options: T,
): Promise<InferEnv<T>> {
  return (await validate(options, true, true)) as InferEnv<T>;
}
export async function defineEnvAsync<const T extends Options>(
  options: T,
): Promise<InferEnv<T>> {
  return (await validate(options, false, true)) as InferEnv<T>;
}
