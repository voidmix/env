import { expect, expectTypeOf, it } from "vitest";
import {
  defineEnv,
  createEnv,
  definePreset,
  env,
  z,
  type InferEnv,
} from "../src/index.js";
import { runtime, vercel } from "../src/presets.js";
import { runtimeEnv } from "../src/runtime.js";
it("keeps the output type for nested inherited-only declarations", () => {
  const base = definePreset({ server: { PORT: z.string() } });
  const spec = definePreset({
    extends: [
      definePreset({ extends: [base], server: { PORT: env.port(8000) } }),
    ],
  });
  const cfg: InferEnv<typeof spec> = createEnv({
    ...spec,
    runtimeEnv: { PORT: " " },
  });
  expectTypeOf(cfg.PORT).toEqualTypeOf<number>();
  expect(cfg.PORT).toBe(8000);
  // @ts-expect-error Undeclared keys are not indexable
  cfg.UNKNOWN;
  const final = { transform: () => z.object({ COUNT: z.number().default(2) }) };
  expectTypeOf<InferEnv<typeof final>["COUNT"]>().toEqualTypeOf<number>();
});
it("respects output defaults after transforms", () => {
  const cfg = defineEnv({
    server: {
      SIZE: z
        .string()
        .transform((s) => s.length)
        .default(3),
    },
    runtimeEnv: {},
  });
  expect(cfg.SIZE).toBe(3);
});
it("keeps the legacy runtime export and Vercel hostnames", () => {
  expect(runtime).toBe(runtimeEnv);
  const cfg = defineEnv({
    extends: [runtime, vercel],
    runtimeEnv: { VERCEL_URL: "demo.vercel.app", VERCEL_ENV: "preview" },
  });
  expect(cfg.NODE_ENV).toBe("development");
  expect(cfg.VERCEL_URL).toBe("demo.vercel.app");
  expect(() =>
    defineEnv({ extends: [vercel], runtimeEnv: { VERCEL_ENV: "unknown" } }),
  ).toThrow("VERCEL_ENV");
});
it("redacts custom error messages and passes original issues to onError", () => {
  const options = {
    server: {
      TOKEN: z.string().refine(() => false, { message: "bad secret123" }),
      URL: z.url(),
    },
    runtimeEnv: { TOKEN: "secret123" },
  };
  expect(() => defineEnv(options)).toThrow(
    /TOKEN:[\s\S]+URL:[\s\S]+2 variables/,
  );
  expect(() => defineEnv(options)).not.toThrow("secret123");
  expect(() =>
    defineEnv({
      ...options,
      onError: (issues) => {
        throw Error(issues[0].message);
      },
    }),
  ).toThrow("bad secret123");
});
it("handles boolean switches", () => {
  for (const input of ["0", "FALSE", "off", " no ", false])
    expect(env.boolean().parse(input)).toBe(false);
  for (const input of ["1", "TRUE", "on", "yes", true])
    expect(env.boolean().parse(input)).toBe(true);
  expect(env.boolean(false).parse(undefined)).toBe(false);
  expect(env.boolean().safeParse("maybe").success).toBe(false);
});
it("parses ports, URLs, and delimited lists", () => {
  expect(env.port(3000).parse(undefined)).toBe(3000);
  expect(env.port().parse("65535")).toBe(65535);
  for (const input of [false, "", "0xff", "1e3", -1, 0, 65536, 1.2])
    expect(env.port().safeParse(input).success).toBe(false);
  expect(() => env.port(0)).toThrow();
  expect(env.url().safeParse("invalid").success).toBe(false);
  expect(env.list().parse(" a, b ,, c ")).toEqual(["a", "b", "c"]);
  expect(env.list(";").parse("a;b")).toEqual(["a", "b"]);
});
it("returns durations in integer milliseconds", () => {
  expect(env.duration("30s").parse(undefined)).toBe(30000);
  for (const [input, ms] of [
    ["1.5h", 5400000],
    ["5ms", 5],
    ["7", 7],
    ["1d", 86400000],
    ["2m", 120000],
    [0, 0],
  ])
    expect(env.duration().parse(input)).toBe(ms);
  for (const input of ["5w", "-3s", "1.1ms", "1m 20s", Infinity])
    expect(env.duration().safeParse(input).success).toBe(false);
});
