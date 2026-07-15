import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { BrowserView, BrowserWindow, Updater, Utils } from "electrobun/bun";
import type { BacklogSmithRPC } from "../shared/rpc";
import { ValidationService } from "./validation-service";
import { ValidationStore } from "./validation-store";

const DEV_SERVER_URL = "http://localhost:5173";

async function getMainViewUrl(): Promise<string> {
  if ((await Updater.localInfo.channel()) === "dev") {
    try {
      await fetch(DEV_SERVER_URL, { method: "HEAD" });
      return DEV_SERVER_URL;
    } catch {
      console.log("Vite HMR server not detected; using bundled assets");
    }
  }
  return "views://mainview/index.html";
}

mkdirSync(Utils.paths.userData, { recursive: true });
const store = new ValidationStore(join(Utils.paths.userData, "validation.sqlite"));
const service = new ValidationService(store);

const rpc = BrowserView.defineRPC<BacklogSmithRPC>({
  maxRequestTime: 60_000,
  handlers: {
    requests: {
      getValidationStatus: () => service.getSnapshot(),
      runValidation: (params) => service.run(params),
      stopAppServer: () => service.stopAppServer(),
    },
    messages: {},
  },
});

const mainWindow = new BrowserWindow({
  title: "BacklogSmith Validation",
  url: await getMainViewUrl(),
  rpc,
  frame: {
    width: 1080,
    height: 760,
    x: 120,
    y: 100,
  },
});

service.setListener((snapshot) => {
  mainWindow.webview.rpc?.send.validationUpdated(snapshot);
});

mainWindow.webview.on("dom-ready", () => {
  mainWindow.webview.rpc?.send.validationUpdated(service.getSnapshot());
});

let isClosing = false;
mainWindow.on("close", () => {
  if (isClosing) {
    return;
  }
  isClosing = true;
  void service.shutdown().finally(() => Utils.quit());
});
