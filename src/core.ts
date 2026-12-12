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
  scope: (typeof scopes)[number];
  schema: unknown;
  prefix: string;
};

function compile(root: Tree) {
  const fields = new Map<string, Field>();
  const stack = new Set<Tree>();
  function visit(preset: Tree, inherited: string) {
    if (stack.has(preset))
      throw new EnvError(
        `Circular environment preset detected at "${preset.id ?? "anonymous"}".`,
      );
    stack.add(preset);
    const current = preset.clientPrefix ?? inherited;
    if (inherited && !current)
      throw new EnvError(
        "A preset cannot disable the inherited client prefix.",
      );
    for (const child of preset.extends ?? []) visit(child, current);
    stack.delete(preset);
    for (const scope of scopes) {
      for (const [key, schema] of Object.entries(preset[scope] ?? {})) {
        if (reserved.has(key))
          throw new EnvError(`Reserved environment key: ${key}`);
        // Resolve scope and schema together before dropping server-only fields.
        fields.set(key, { scope, schema, prefix: current });
      }
    }
  }
  visit(root, "");
  return fields;
}

const owns = (obj: object, key: string) => Object.hasOwn(obj, key);
export function prepare(options: Tree & Settings, mergeHost: boolean) {
  const meta = (import.meta as ImportMeta & { env?: Values }).env ?? {};
  const host =
    (globalThis as { process?: { env?: Values } }).process?.env ?? {};
  const isServer =
    options.isServer ??
    (typeof globalThis.window === "undefined" || meta.SSR === true);
  const rootPrefix = mergeHost ? "VITE_" : options.clientPrefix;
  const fields = compile({ ...options, clientPrefix: rootPrefix });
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
  for (const [key, { scope, schema, prefix }] of fields) {
    if (scope === "server" && rootPrefix && key.startsWith(rootPrefix))
      throw new EnvError(
        `Invalid server key "${key}": forbidden prefix "${rootPrefix}".`,
      );
    if (
      prefix &&
      scope !== "shared" &&
      key.startsWith(prefix) !== (scope === "client")
    ) {
      throw new EnvError(
        `Invalid ${scope} key "${key}": ${scope === "client" ? "expected" : "forbidden"} prefix "${prefix}".`,
      );
    }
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
