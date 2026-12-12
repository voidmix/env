import { defineConfig } from "tsdown";
export default defineConfig({
  entry: [
    "src/index.ts",
    "src/runtime.ts",
    "src/presets.ts",
    "src/standard.ts",
  ],
  format: "esm",
  platform: "neutral",
  target: "es2022",
  fixedExtension: false,
  clean: true,
  dts: true,
});
