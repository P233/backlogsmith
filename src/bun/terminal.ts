import { isAbsolute } from "node:path";

type TerminalCommandRunner = (command: string[]) => Promise<number>;
type MacTerminalResolver = () => Promise<string | null>;

interface OpenDirectoryInTerminalOptions {
  platform?: NodeJS.Platform;
  resolveMacTerminal?: MacTerminalResolver;
  run?: TerminalCommandRunner;
}

const MAC_SYSTEM_TERMINAL_BUNDLE_ID = "com.apple.Terminal";
const MAC_DEFAULT_TERMINAL_SCRIPT = `ObjC.import("AppKit");
const executable = $.NSURL.fileURLWithPath("/bin/zsh");
const application = $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL(executable);
application ? ObjC.unwrap($.NSBundle.bundleWithURL(application).bundleIdentifier) : "";`;

function terminalCommands(
  platform: NodeJS.Platform,
  path: string,
  macTerminalBundleId: string | null = null,
): string[][] {
  if (platform === "darwin") {
    const preferred = macTerminalBundleId?.trim() || MAC_SYSTEM_TERMINAL_BUNDLE_ID;
    const commands = [["/usr/bin/open", "-b", preferred, path]];
    if (preferred !== MAC_SYSTEM_TERMINAL_BUNDLE_ID) {
      commands.push(["/usr/bin/open", "-b", MAC_SYSTEM_TERMINAL_BUNDLE_ID, path]);
    }
    return commands;
  }
  if (platform === "win32") {
    return [["wt.exe", "-d", path]];
  }
  return [
    ["xdg-terminal-exec", "--working-directory=" + path],
    ["x-terminal-emulator", "--working-directory=" + path],
    ["gnome-terminal", "--working-directory=" + path],
    ["konsole", "--workdir", path],
    ["xfce4-terminal", "--working-directory=" + path],
  ];
}

async function runTerminalCommand(command: string[]): Promise<number> {
  const child = Bun.spawn({
    cmd: command,
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
  });
  return await child.exited;
}

async function resolveMacTerminal(): Promise<string | null> {
  const child = Bun.spawn({
    cmd: [
      "/usr/bin/osascript",
      "-l",
      "JavaScript",
      "-e",
      MAC_DEFAULT_TERMINAL_SCRIPT,
    ],
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
  });
  const [exitCode, output] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
  ]);
  const bundleId = output.trim();
  return exitCode === 0 && bundleId.length > 0 && bundleId.length <= 255
    ? bundleId
    : null;
}

export async function openDirectoryInTerminal(
  path: string,
  options: OpenDirectoryInTerminalOptions = {},
): Promise<boolean> {
  if (!isAbsolute(path)) {
    return false;
  }
  const platform = options.platform ?? process.platform;
  const macTerminalBundleId = platform === "darwin"
    ? await (options.resolveMacTerminal ?? resolveMacTerminal)().catch(() => null)
    : null;
  const run = options.run ?? runTerminalCommand;
  for (const command of terminalCommands(platform, path, macTerminalBundleId)) {
    try {
      if (await run(command) === 0) {
        return true;
      }
    } catch {
      // Try the next platform-appropriate terminal command when one is unavailable.
    }
  }
  return false;
}
