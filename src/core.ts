import type { DefinePreset, EnvScope } from "./resolve.js";

export type Values = Record<string, string | boolean | number | undefined>;
type Shape = Readonly<Record<string, unknown>>;
export interface Tree<Fields = Shape> {
  id?: string;
  extends?: readonly Tree<Fields>[];
  clientPrefix?: string;
  shared?: Fields;
  server?: Fields;
  client?: Fields;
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

function clientPrefixes({ clientPrefix }: Tree, inherited?: readonly string[]) {
  if (inherited && clientPrefix === "")
    throw new EnvError("A preset cannot disable the inherited client prefix.");
  return clientPrefix ? [clientPrefix] : inherited;
}

function compile(root: Tree, rootPrefixes?: readonly string[]) {
  const fields = new Map<string, Field>();
  const active = new Set([root]);
  const stack = [{ preset: root, prefixes: rootPrefixes, next: 0 }];

  // Walk parents left to right, then apply local overrides. Only the active path can cycle.
  while (stack.length) {
    const frame = stack[stack.length - 1];
    const { preset, prefixes } = frame;
    const parents = preset.extends;
    if (parents && frame.next < parents.length) {
      const parent = parents[frame.next++];
      if (active.has(parent))
        throw new EnvError(
          `Circular environment preset detected at "${parent.id ?? "anonymous"}".`,
        );
      active.add(parent);
      stack.push({
        preset: parent,
        prefixes: clientPrefixes(parent, prefixes),
        next: 0,
      });
      continue;
    }
    stack.pop();
    active.delete(preset);
    for (const scope of scopes) {
      const group = declarations(preset, scope);
      if (!group) continue;
      for (const [key, schema] of Object.entries(group)) {
        if (reserved.has(key))
          throw new EnvError(`Reserved environment key: ${key}`);
        // Resolve scope and schema together before dropping server-only fields.
        fields.set(key, { scope, schema, prefixes });
      }
    }
  }
  return fields;
}

export const compose: DefinePreset<Tree> = function definePreset(preset) {
  if (!preset.extends?.length) return preset;
  const groups: Record<EnvScope, Record<string, unknown>> = {
    shared: {},
    server: {},
    client: {},
  };
  for (const [key, { scope, schema }] of compile(
    preset,
    clientPrefixes(preset),
  )) {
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
  });
};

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
    : clientPrefixes(options);
  const fields = compile(options, rootPrefixes);
  const { onInvalidAccess } = options;
  const has = Object.hasOwn;
  const shape: Record<string, unknown> = Object.create(null);
  const input: Values = Object.create(null);
  function read(key: string) {
    const supplied = options.runtimeEnv;
    if (supplied) {
      if (has(supplied, key)) return supplied[key];
      if (!mergeHost) return undefined;
    }
    const fallback = has(host, key) ? host[key] : undefined;
    if (!mergeHost) return fallback;
    if (key === "NODE_ENV") return fallback ?? meta.MODE ?? meta.NODE_ENV;
    return has(meta, key) ? meta[key] : fallback;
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
    const keys = Object.keys(values).filter(
      (key) => !reserved.has(key) && (isServer || has(shape, key)),
    );
    const safe = Object.fromEntries(
      keys.map((key) => [key, Reflect.get(values, key)]),
    );
    if (schema !== undefined)
      Object.defineProperty(safe, "_schema", { value: schema });
    Object.freeze(safe);
    if (isServer) return safe;
    return new Proxy(safe, {
      get(target, key, receiver) {
        if (typeof key !== "string" || has(shape, key) || has(target, key))
          return Reflect.get(target, key, receiver);
        if (reserved.has(key)) return undefined;
        onInvalidAccess?.(key);
        throw new EnvError(
          `Attempted to access a server-side environment variable on the client: ${key}`,
        );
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
