import { expect, it, vi } from "vitest";
import {
  createEnv,
  defineEnv,
  definePreset,
  EnvError,
  z,
} from "../src/index.js";

it("resolves scope before reading, validating, or exposing fields", () => {
  const base = definePreset({ shared: { SECRET: z.string(), OK: z.string() } });
  const config = createEnv({
    extends: [definePreset({ extends: [base] })],
    server: { SECRET: z.string() },
    isServer: false,
    runtimeEnv: {
      OK: "yes",
      get SECRET(): never {
        throw Error("read secret");
      },
      get EXTRA(): never {
        throw Error("read extra");
      },
    },
    transform: (shape) =>
      z
        .object(shape)
        .transform((data) => ({ ...data, SECRET: "unexpected", EXTRA: true })),
  });
  expect(Object.keys(config)).toEqual(["OK"]);
  expect(Object.getOwnPropertyDescriptor(config, "SECRET")).toBeUndefined();
  expect(() => config.SECRET).toThrow(EnvError);
  expect(JSON.stringify(config)).toBe('{"OK":"yes"}');
  expect({ ...config }).toEqual({ OK: "yes" });
  expect(Object.isFrozen(config)).toBe(true);
});

it("honors inherited prefixes and rejects nested keys missing the prefix", () => {
  const item = definePreset({
    client: { PUBLIC_ORIGIN: z.string().default("example") },
  });
  expect(() => createEnv({ isServer: false, extends: [item] })).toThrow(
    "VITE_",
  );
  expect(
    createEnv({
      isServer: false,
      extends: [{ clientPrefix: "PUBLIC_", extends: [item] }],
    }).PUBLIC_ORIGIN,
  ).toBe("example");
  expect(() =>
    createEnv({
      extends: [{ clientPrefix: "", client: { TOKEN: z.string() } }],
    }),
  ).toThrow("disable");
  expect(() =>
    createEnv({ extends: [{ server: { VITE_KEY: z.string() } }] }),
  ).toThrow("forbidden");
});
it("reads inherited client and shared host values with explicit overrides", () => {
  vi.stubEnv("VITE_HOST_EXAMPLE", "host");
  vi.stubEnv("VM_SHARED", "original");
  try {
    const preset = definePreset({
      client: { VITE_HOST_EXAMPLE: z.string() },
      shared: { VM_SHARED: z.string().default("blank") },
    });
    expect(
      createEnv({
        isServer: false,
        extends: [preset],
        runtimeEnv: { VM_SHARED: undefined },
      }),
    ).toMatchObject({ VITE_HOST_EXAMPLE: "host", VM_SHARED: "blank" });
    expect(() => defineEnv({ extends: [preset], runtimeEnv: {} })).toThrow(
      "VITE_HOST_EXAMPLE",
    );
  } finally {
    vi.unstubAllEnvs();
  }
});
it("preserves client guards with skip and error callbacks", () => {
  const onInvalidAccess = vi.fn((key: string): never => {
    throw Error("blocked " + key);
  });
  const value = defineEnv({
    isServer: false,
    skip: true,
    shared: { ID: z.string().default("ok") },
    server: { KEY: z.string() },
    runtimeEnv: { KEY: "private" },
    onInvalidAccess,
  });
  expect(value.ID).toBe("ok");
  expect(() => value.KEY).toThrow("blocked KEY");
  expect(onInvalidAccess).toHaveBeenCalledWith("KEY");
  expect("KEY" in value).toBe(false);
});
it("prevents collisions with the schema property", () => {
  expect(() => defineEnv({ server: { _schema: z.string() } })).toThrow(
    "Reserved",
  );
});
it("rejects server variables matching the root prefix inside a custom preset", () => {
  expect(() =>
    createEnv({
      extends: [
        { clientPrefix: "PUBLIC_", server: { VITE_SECRET: z.string() } },
      ],
    }),
  ).toThrow("VITE_");
});

it("uses Vite's default or the configured envPrefix without exposing server keys", () => {
  const runtimeEnv = {
    VITE_APP_URL: "site",
    PUBLIC_ID: "id",
    VITE_INTERNAL: "internal",
  };
  const envPrefix = ["VITE_APP_", "PUBLIC_"] as const;
  const config = createEnv({
    envPrefix,
    runtimeEnv,
    isServer: false,
    client: { VITE_APP_URL: z.string(), PUBLIC_ID: z.string() },
    server: { VITE_INTERNAL: z.string() },
  });
  expect(config).toEqual({ VITE_APP_URL: "site", PUBLIC_ID: "id" });
  expect(() => config.VITE_INTERNAL).toThrow(EnvError);
  expect(() =>
    createEnv({
      envPrefix: "VITE_APP_",
      extends: [{ client: { VITE_OTHER: z.string() } }],
    }),
  ).toThrow("VITE_APP_");
  expect(() =>
    createEnv({
      envPrefix,
      extends: [{ clientPrefix: "OTHER_", server: { PUBLIC_ID: z.string() } }],
    }),
  ).toThrow("forbidden");
  expect(() => createEnv({ envPrefix: ["VITE_", ""] })).toThrow("envPrefix");
  expect(() =>
    createEnv({
      envPrefix,
      server: {
        // @ts-expect-error A key matching either public prefix cannot be a server key.
        PUBLIC_TOKEN: z.string(),
      },
    }),
  ).toThrow("forbidden");
});
