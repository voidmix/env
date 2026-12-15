import { expect, expectTypeOf, it } from "vitest";
import * as v from "valibot";
import { z } from "zod";
import {
  createEnv,
  definePreset,
  defineEnv,
  createEnvAsync,
  defineEnvAsync,
  EnvError,
  type InferEnv,
} from "../src/standard.js";

it("mixes Standard Schema validators and infers outputs", () => {
  const preset = definePreset({
    shared: { COUNT: v.pipe(v.string(), v.transform(Number)) },
    server: { TOKEN: z.string() },
  });
  const spec = definePreset({
    extends: [preset],
    client: { VITE_ID: v.string() },
  });
  const cfg: InferEnv<typeof spec> = createEnv({
    ...spec,
    isServer: false,
    runtimeEnv: { COUNT: "3", VITE_ID: "abc" },
  });
  expectTypeOf(cfg.COUNT).toEqualTypeOf<number>();
  expect(cfg.COUNT).toBe(3);
  expect(() => cfg.TOKEN).toThrow(EnvError);
  expect(Object.keys(cfg)).toEqual(["COUNT", "VITE_ID"]);
});
it("lists effective keys without running nested async validators", () => {
  const base = definePreset({
    server: {
      ID: v.pipeAsync(
        v.string(),
        v.transformAsync(async (s) => s.length),
      ),
    },
    shared: { REGION: v.string() },
  });
  const app = definePreset({
    extends: [definePreset({ extends: [base] })],
    server: { REGION: v.number() },
    client: { VITE_SITE: v.string() },
  });
  expect(Object.keys(app.server)).toEqual(["REGION", "ID"]);
  expect(Object.keys(app.client)).toEqual(["VITE_SITE"]);
  expectTypeOf<InferEnv<typeof app>["REGION"]>().toEqualTypeOf<number>();
  expectTypeOf<InferEnv<typeof app>["ID"]>().toEqualTypeOf<number>();
});

it("supports async schemas and rejects async use in sync mode", async () => {
  const options = {
    shared: {
      ID: v.pipeAsync(
        v.string(),
        v.transformAsync(async (s) => s.length),
      ),
    },
    runtimeEnv: { ID: "test" },
    isServer: false,
  };
  expect(() => defineEnv(options)).toThrow("defineEnvAsync");
  const cfg = await createEnvAsync(options);
  expectTypeOf(cfg.ID).toEqualTypeOf<number>();
  expect(cfg.ID).toBe(4);
  await expect(defineEnvAsync({ ...options, runtimeEnv: {} })).rejects.toThrow(
    "ID",
  );
});
it("sanitizes issues unless an explicit callback handles them", () => {
  const options = {
    shared: { ID: v.number("private") },
    runtimeEnv: { ID: "not numeric" },
  };
  expect(() => defineEnv(options)).not.toThrow("private");
  expect(() =>
    defineEnv({
      ...options,
      onError: (issues) => {
        throw Error(issues[0].path?.join() + " " + issues[0].message);
      },
    }),
  ).toThrow("ID private");
});
