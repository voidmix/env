import z from "zod";
function port(fallback?: number) {
  const schema = z
    .union([z.number(), z.string().trim().regex(/^\d+$/).transform(Number)])
    .pipe(z.int().min(1).max(65535));
  return fallback === undefined
    ? schema
    : schema.default(schema.parse(fallback));
}
function boolean(fallback?: boolean): z.ZodType<boolean> {
  const schema = z.union([z.boolean(), z.string().trim().pipe(z.stringbool())]);
  return fallback === undefined ? schema : schema.default(fallback);
}
function list(separator = ",") {
  if (!separator) throw new TypeError("List separator cannot be empty");
  return z.string().transform((text) =>
    text
      .split(separator)
      .map((item) => item.trim())
      .filter(Boolean),
  );
}
const units = { ms: 1, s: 1000, m: 60000, h: 3600000, d: 86400000 };
function duration(fallback?: string | number) {
  const schema = z
    .union([
      z.number(),
      z
        .string()
        .trim()
        .transform((text, ctx) => {
          const match = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)?$/.exec(text);
          if (!match) {
            ctx.addIssue({ code: "custom", message: "Invalid duration" });
            return z.NEVER;
          }
          return (
            Number(match[1]) * units[(match[2] ?? "ms") as keyof typeof units]
          );
        }),
    ])
    .pipe(z.int().nonnegative());
  return fallback === undefined
    ? schema
    : schema.default(schema.parse(fallback));
}
export const env = { port, boolean, list, url: z.url, duration } as const;
