import type { ElectrobunConfig } from "electrobun";

const hasEnvironmentValue = (name: string): boolean =>
  Boolean(process.env[name]?.trim());

const macCodeSigningEnabled = hasEnvironmentValue("ELECTROBUN_DEVELOPER_ID");
const appleIdNotarizationEnabled = [
  "ELECTROBUN_APPLEID",
  "ELECTROBUN_APPLEIDPASS",
  "ELECTROBUN_TEAMID",
].every(hasEnvironmentValue);
const apiKeyNotarizationEnabled = [
  "ELECTROBUN_APPLEAPIISSUER",
  "ELECTROBUN_APPLEAPIKEY",
  "ELECTROBUN_APPLEAPIKEYPATH",
].every(hasEnvironmentValue);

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
      codesign: macCodeSigningEnabled,
      notarize: macCodeSigningEnabled &&
        (appleIdNotarizationEnabled || apiKeyNotarizationEnabled),
    },
    linux: {
      bundleCEF: false,
    },
    win: {
      bundleCEF: false,
    },
  },
} satisfies ElectrobunConfig;
