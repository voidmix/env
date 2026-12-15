import type { EnvScope } from "./resolve.js";

export type Values = Record<string, string | boolean | number | undefined>;
type Shape = Readonly<Record<string, unknown>>;
export interface Tree {
  id?: string;
  extends?: readonly Tree[];
  clientPrefix?: string;
  shared?: Shape;
  server?: Shape;
  client?: Shape;
}
export interface Settings {
  runtimeEnv?: Values;
  isServer?: boolean;
  skip?: boolean;
  onInvalidAccess?: (variable: string) => never;
}

export class EnvError extends Error {
  override name = "EnvError";
}

const reserved = new Set([
  "_schema",
  "__proto__",
  "constructor",
  "prototype",
  "__esModule",
  "$$typeof",
  "then",
  "toJSON",
]);
const scopes = ["shared", "server", "client"] as const;
type Field = {
  scope: EnvScope;
  schema: unknown;
  prefixes: readonly string[] | undefined;
};

// A spread copies the merged groups. Replay their own declarations so that
// an inherited client field keeps the prefix of the preset that declared it.
const origins = new WeakMap<
  Shape,
  { parents: Tree["extends"]; scope: EnvScope; own: Shape | undefined }
>();

function declarations(preset: Tree, scope: EnvScope) {
  const fields = preset[scope];
  const origin = fields && origins.get(fields);
  return origin && origin.scope === scope && origin.parents === preset.extends
    ? origin.own
    : fields;
}

function compile(root: Tree, rootPrefixes?: readonly string[]) {
  const fields = new Map<string, Field>();
  const active = new Set<Tree>();
  const stack: {
    preset: Tree;
    parents: readonly Tree[];
    prefixes: readonly string[] | undefined;
    next: number;
  }[] = [];
  function enter(preset: Tree, inherited?: readonly string[]) {
    if (active.has(preset))
      throw new EnvError(
        `Circular environment preset detected at "${preset.id ?? "anonymous"}".`,
      );
    const prefix =
      preset === root && rootPrefixes ? undefined : preset.clientPrefix;
    if (inherited && prefix === "")
      throw new EnvError(
        "A preset cannot disable the inherited client prefix.",
      );
    active.add(preset);
    stack.push({
      preset,
      parents: preset.extends ?? [],
      prefixes: prefix ? [prefix] : inherited,
      next: 0,
    });
  }

  // Track the active path only. The same preset in a later branch can override a sibling.
  enter(root, rootPrefixes);
  while (stack.length) {
    const frame = stack[stack.length - 1];
    const { preset, parents, prefixes } = frame;
    if (frame.next < parents.length) {
      enter(parents[frame.next++], prefixes);
      continue;
    }
    stack.pop();
    active.delete(preset);
    for (const scope of scopes) {
      for (const [key, schema] of Object.entries(
        declarations(preset, scope) ?? {},
      )) {
        if (reserved.has(key))
          throw new EnvError(`Reserved environment key: ${key}`);
        // Resolve scope and schema together before dropping server-only fields.
        fields.set(key, { scope, schema, prefixes });
      }
    }
  }
  return fields;
}

export function compose(preset: Tree) {
  if (!preset.extends?.length) return preset;
  const groups: Record<EnvScope, Record<string, unknown>> = {
    shared: {},
    server: {},
    client: {},
  };
  for (const [key, { scope, schema }] of compile(preset)) {
    groups[scope][key] = schema;
  }
  for (const scope of scopes) {
    origins.set(groups[scope], {
      parents: preset.extends,
      scope,
      own: declarations(preset, scope),
    });
  }
  return Object.create(Object.getPrototypeOf(preset), {
    ...Object.getOwnPropertyDescriptors(preset),
    ...Object.getOwnPropertyDescriptors(groups),
  }) as Tree;
}

const owns = (obj: object, key: string) => Object.hasOwn(obj, key);
export type ViteOptions = { envPrefix?: string | readonly string[] };

function vitePrefixes({ envPrefix = "VITE_" }: ViteOptions) {
  const prefixes = typeof envPrefix === "string" ? [envPrefix] : envPrefix;
  if (prefixes.includes(""))
    throw new EnvError("envPrefix cannot include an empty string.");
  return prefixes;
}

export function prepare(
  options: Tree & Settings & ViteOptions,
  mergeHost: boolean,
) {
  const meta = (import.meta as ImportMeta & { env?: Values }).env ?? {};
  const host =
    (globalThis as { process?: { env?: Values } }).process?.env ?? {};
  const isServer =
    options.isServer ??
    (typeof globalThis.window === "undefined" || meta.SSR === true);
  const rootPrefixes = mergeHost
    ? vitePrefixes(options)
    : options.clientPrefix
      ? [options.clientPrefix]
      : undefined;
  const fields = compile(options, rootPrefixes);
  const { onInvalidAccess } = options;
  const shape: Record<string, unknown> = Object.create(null);
  const input: Values = Object.create(null);
  function read(key: string) {
    const supplied = options.runtimeEnv;
    if (supplied && owns(supplied, key)) return supplied[key];
    if (supplied && !mergeHost) return undefined;
    const fallback = owns(host, key) ? host[key] : undefined;
    if (!mergeHost) return fallback;
    if (key === "NODE_ENV") return fallback ?? meta.MODE ?? meta.NODE_ENV;
    return owns(meta, key) ? meta[key] : fallback;
  }
  for (const [key, { scope, schema, prefixes }] of fields) {
    const matches = (prefix: string) => key.startsWith(prefix);
    if (scope === "server") {
      const forbidden = rootPrefixes?.find(matches) ?? prefixes?.find(matches);
      if (forbidden)
        throw new EnvError(
          `Invalid server key "${key}": forbidden prefix "${forbidden}".`,
        );
    }
    if (scope === "client" && prefixes && !prefixes.some(matches))
      throw new EnvError(
        `Invalid client key "${key}": expected prefix "${prefixes.join('" or "')}".`,
      );
    if (!isServer && scope === "server") continue;
    shape[key] = schema;
    const value = read(key);
    input[key] = typeof value === "string" && !value.trim() ? undefined : value;
  }

  Object.freeze(shape);
  function expose(values: object, schema?: unknown) {
    const entries = Object.keys(values).filter(
      (key) => !reserved.has(key) && (isServer || owns(shape, key)),
    );
    const safe = Object.fromEntries(
      entries.map((key) => [key, Reflect.get(values, key)]),
    );
    if (schema !== undefined)
      Object.defineProperty(safe, "_schema", { value: schema });
    return new Proxy(Object.freeze(safe), {
      get(target, key, receiver) {
        if (
          typeof key === "string" &&
          !isServer &&
          !owns(shape, key) &&
          !owns(target, key)
        ) {
          if (reserved.has(key)) return undefined;
          onInvalidAccess?.(key);
          throw new EnvError(
            `Attempted to access a server-side environment variable on the client: ${key}`,
          );
        }
        return Reflect.get(target, key, receiver);
      },
    });
  }
  return { input, shape, isServer, expose };
}

export function invalid(problems: ReadonlyMap<string, string>): never {
  const width = Math.max(
    0,
    ...Array.from(problems.keys(), (key) => key.length),
  );
  const details = Array.from(
    problems,
    ([key, reason]) => `  ${(key + ":").padEnd(width + 3)}${reason}`,
  );
  throw new EnvError(
    [
      "Invalid environment variables",
      "",
      ...details,
      "",
      `${problems.size} variable${problems.size === 1 ? "" : "s"} failed validation.`,
    ].join("\n"),
  );
}
