import z from "zod";
import type { Preset } from "./types.js";
export { runtimeEnv as runtime } from "./runtime.js";

export const vercel = {
  id: "vercel",
  server: {
    VERCEL: z.enum(["0", "1"]).optional(),
    VERCEL_ENV: z.enum(["development", "preview", "production"]).optional(),
    VERCEL_TARGET_ENV: z.string().optional(),
    VERCEL_URL: z.string().min(1).optional(),
    VERCEL_PROJECT_PRODUCTION_URL: z.string().optional(),
    VERCEL_BRANCH_URL: z.string().optional(),
    VERCEL_REGION: z.string().optional(),
    VERCEL_GIT_COMMIT_SHA: z.string().optional(),
    VERCEL_GIT_COMMIT_REF: z.string().optional(),
  },
} as const satisfies Preset;
