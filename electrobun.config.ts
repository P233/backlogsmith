import type { ElectrobunConfig } from "electrobun";

export default {
  app: {
    name: "BacklogSmith",
    identifier: "dev.p233.backlogsmith",
    version: "0.1.0",
  },
  build: {
    copy: {
      "dist/index.html": "views/mainview/index.html",
      "dist/assets": "views/mainview/assets",
    },
    watch: ["src/shared"],
    watchIgnore: ["dist/**", "src/mainview/**"],
    mac: {
      bundleCEF: false,
    },
    linux: {
      bundleCEF: false,
    },
    win: {
      bundleCEF: false,
    },
  },
} satisfies ElectrobunConfig;
