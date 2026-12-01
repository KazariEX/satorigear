import { defineConfig } from "tsdown";

export default defineConfig({
  exports: true,
  dts: {
    tsc: {
      build: true,
    },
  },
  outputOptions: {
    comments: false,
  },
});
