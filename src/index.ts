import type { DefinePreset } from "./resolve.js";
import z from "zod";
import { prepare, invalid, compose } from "./core.js";
import type {
  ClientFormat,
  DefineEnv,
  EnvOptions,
  ExtendsFormat,
  FinalSchema,
  PrefixFormat,
  Preset,
  Schema,
  ServerFormat,
  SharedFormat,
} from "./types.js";

export { EnvError } from "./core.js";
export { z };
export { env } from "./helpers.js";
export type * from "./types.js";

export type { ComposedPreset } from "./resolve.js";
export const definePreset: DefinePreset<Preset> = compose;

// Custom messages can contain secrets. Only report schema metadata by default.
function reason(issue: z.core.$ZodIssue, missing: boolean) {
  switch (issue.code) {
    case "invalid_type":
      return missing ? "Required" : `Expected ${issue.expected}`;
    case "invalid_format":
      return `Invalid ${issue.format}`;
    case "too_small":
      return `Expected ${issue.inclusive ? "at least" : "more than"} ${issue.minimum}`;
    case "too_big":
      return `Expected ${issue.inclusive ? "at most" : "less than"} ${issue.maximum}`;
    case "invalid_value":
      return "Invalid choice";
    default:
      return "Invalid value";
  }
}

function validate(options: EnvOptions, mergeHost: boolean) {
  const { input, shape, isServer, expose } = prepare(options, mergeHost);
  const fields = shape as z.ZodRawShape;
  const schema = options.transform?.(fields, isServer) ?? z.object(fields);
  if (options.skip) {
    const raw: Record<string, unknown> = input;
    for (const [key, field] of Object.entries(fields)) {
      if (raw[key] === undefined && field instanceof z.ZodDefault)
        raw[key] = field.def.defaultValue;
    }
    return expose(raw, schema);
  }
  const result = schema.safeParse(input);
  if (result.success) return expose(result.data, schema);
  if (options.onError) return options.onError(result.error.issues);
  const problems = new Map<string, string>();
  for (const issue of result.error.issues) {
    const path = issue.path[0];
    const key =
      typeof path === "string" && Object.hasOwn(fields, path)
        ? path
        : "(environment)";
    if (problems.has(key)) continue;
    const missing = Object.hasOwn(input, key) && input[key] === undefined;
    problems.set(key, reason(issue, missing));
  }
  return invalid(problems);
}

export function defineEnv<
  Prefix extends PrefixFormat,
  Shared extends SharedFormat = {},
  Server extends ServerFormat = {},
  Client extends ClientFormat = {},
  const Extends extends ExtendsFormat = [],
  Final extends Schema = FinalSchema<Shared, Server, Client, Extends>,
>(
  options: EnvOptions<Prefix, Shared, Server, Client, Extends, Final>,
): DefineEnv<Final> {
  return validate(options as EnvOptions, false) as DefineEnv<Final>;
}

export type CreateEnvOptions<
  Shared extends SharedFormat = SharedFormat,
  Server extends ServerFormat = ServerFormat,
  Client extends ClientFormat = ClientFormat,
  Extends extends ExtendsFormat = ExtendsFormat,
  Final extends Schema = Schema,
  Prefix extends string = "VITE_",
> = Omit<
  EnvOptions<Prefix, Shared, Server, Client, Extends, Final>,
  "clientPrefix"
> & { envPrefix?: Prefix | readonly Prefix[] };

export function createEnv<
  Server extends ServerFormat = {},
  Client extends ClientFormat = {},
  Shared extends SharedFormat = {},
  const Extends extends ExtendsFormat = [],
  Final extends Schema = FinalSchema<Shared, Server, Client, Extends>,
  const Prefix extends string = "VITE_",
>(
  options: CreateEnvOptions<Shared, Server, Client, Extends, Final, Prefix>,
): DefineEnv<Final> {
  return validate(options as EnvOptions, true) as DefineEnv<Final>;
}
