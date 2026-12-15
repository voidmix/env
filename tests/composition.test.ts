import { expect, expectTypeOf, it, vi } from "vitest";
import {
  createEnv,
  defineEnv,
  definePreset,
  EnvError,
  z,
  type InferEnv,
  type Preset,
} from "../src/index.js";

it("reads each package lazily and validates only its own environment", () => {
  const databaseEnv = definePreset({ server: { VM_DATABASE_URL: z.url() } });
  const database = () => createEnv(databaseEnv);
  const apiEnv = definePreset({
    extends: [databaseEnv],
    server: { VM_PORT: z.coerce.number() },
  });
  const envs = () => createEnv(apiEnv);

  try {
    vi.stubEnv("VM_DATABASE_URL", "postgres://localhost/example");
    vi.stubEnv("VM_PORT", undefined);
    expect(Object.keys(database())).toEqual(["VM_DATABASE_URL"]);
    expect(envs).toThrow("VM_PORT");
    vi.stubEnv("VM_PORT", "3001");
    const first = envs();
    expectTypeOf(first.VM_PORT).toEqualTypeOf<number>();
    expect(first.VM_DATABASE_URL).toBe(database().VM_DATABASE_URL);
    vi.stubEnv("VM_PORT", "3002");
    expect(envs().VM_PORT).toBe(3002);
    expect(first.VM_PORT).toBe(3001);
  } finally {
    vi.unstubAllEnvs();
  }
});

it("exposes nested schemas directly without running defaults or validators", () => {
  const fallback = vi.fn(() => "3001");
  const database = definePreset({
    server: { DATABASE_URL: z.url(), POOL: z.string().optional() },
  });
  const service = definePreset({
    extends: [database],
    server: { PORT: z.string().default(fallback).transform(Number) },
    shared: { MODE: z.string() },
  });
  const api = definePreset({
    extends: [service],
    get runtimeEnv(): never {
      throw Error("Read runtime environment");
    },
    server: { TOKEN: z.string() },
    client: { PUBLIC_ID: z.string() },
  });
  expect(Object.keys(api.server)).toEqual([
    "DATABASE_URL",
    "POOL",
    "PORT",
    "TOKEN",
  ]);
  expect(Object.keys(api.shared)).toEqual(["MODE"]);
  expect(Object.keys(api.client)).toEqual(["PUBLIC_ID"]);
  expect(api.server.DATABASE_URL).toBe(database.server.DATABASE_URL);
  expectTypeOf<keyof typeof api.server>().toEqualTypeOf<
    "DATABASE_URL" | "POOL" | "PORT" | "TOKEN"
  >();
  expectTypeOf<InferEnv<typeof api>["PORT"]>().toEqualTypeOf<number>();
  expect(fallback).not.toHaveBeenCalled();
});

it("replays shared ancestors in order and keeps each key in its final scope", () => {
  const base = definePreset({ shared: { A: z.string(), B: z.string() } });
  const left = definePreset({ extends: [base], server: { A: z.number() } });
  const right = definePreset({ extends: [base], client: { B: z.string() } });
  const app = definePreset({
    extends: [left, right],
    shared: { C: z.number() },
    server: { B: z.number(), C: z.string() },
    client: { C: z.boolean() },
  });
  expect(Object.keys(app.shared)).toEqual(["A"]);
  expect(Object.keys(app.server)).toEqual(["B"]);
  expect(Object.keys(app.client)).toEqual(["C"]);
  expect(app.shared.A).toBe(base.shared.A);
  expectTypeOf<keyof typeof app.shared>().toEqualTypeOf<"A">();
  expectTypeOf<keyof typeof app.server>().toEqualTypeOf<"B">();
  expectTypeOf<keyof typeof app.client>().toEqualTypeOf<"C">();
  const runtimeEnv = { A: "ok", B: 1, C: true };
  const config = defineEnv({ ...app, runtimeEnv });
  expectTypeOf(config.A).toEqualTypeOf<string>();
  expectTypeOf(config.B).toEqualTypeOf<number>();
  expectTypeOf(config.C).toEqualTypeOf<boolean>();
  expect(config).toEqual(runtimeEnv);
  expect(defineEnv({ extends: [app], runtimeEnv })).toEqual(runtimeEnv);
  expect(defineEnv({ ...app, runtimeEnv, isServer: false })).toEqual({
    A: "ok",
    C: true,
  });
});

it("keeps inherited client prefixes and validates spread overrides", () => {
  const base = definePreset({
    clientPrefix: "PUBLIC_",
    client: { PUBLIC_URL: z.string() },
  });
  const app = definePreset({ extends: [base], server: { PORT: z.string() } });
  const runtimeEnv = { PUBLIC_URL: "example", PORT: 1 };
  expect(
    createEnv({ extends: [app], runtimeEnv, isServer: false }).PUBLIC_URL,
  ).toBe("example");
  expect(createEnv({ ...app, runtimeEnv, isServer: false }).PUBLIC_URL).toBe(
    "example",
  );
  const copy = definePreset({ ...app });
  expect(createEnv({ ...copy, runtimeEnv, isServer: false }).PUBLIC_URL).toBe(
    "example",
  );
  const options = { ...app, server: { PORT: z.number() }, runtimeEnv };
  expect(defineEnv(options).PORT).toBe(1);
  expectTypeOf<InferEnv<typeof options>["PORT"]>().toEqualTypeOf<number>();
  expect(() =>
    createEnv({
      extends: [app, { server: { VITE_SECRET: z.string() } }],
      runtimeEnv,
    }),
  ).toThrow(EnvError);
});

it("walks deep preset chains without using the JavaScript call stack", () => {
  let layer: Preset = { server: { PORT: z.coerce.number() } };
  for (let i = 0; i < 10000; i++) layer = { extends: [layer] };
  const app = definePreset({ extends: [layer] });
  expect(Object.keys(app.server)).toEqual(["PORT"]);
  expect(defineEnv({ ...app, runtimeEnv: { PORT: "3001" } })).toMatchObject({
    PORT: 3001,
  });
});

it("lets a server override hide a client field inherited through a spread", () => {
  const base = definePreset({ client: { ID: z.string() } });
  const app = definePreset({ extends: [base] });
  const copy = definePreset({ ...app });
  const updated = {
    ...copy,
    server: { ID: z.number() },
    runtimeEnv: { ID: 1 },
  };
  const values = defineEnv(updated);
  expect(values.ID).toBe(1);
  expectTypeOf(values.ID).toEqualTypeOf<number>();
  expectTypeOf<InferEnv<typeof updated>["ID"]>().toEqualTypeOf<number>();
  expect(defineEnv({ ...updated, isServer: false })).toEqual({});
});
