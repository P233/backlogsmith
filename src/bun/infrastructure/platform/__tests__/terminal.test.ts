import { describe, expect, test } from "bun:test";
import { openDirectoryInTerminal } from "../../../../../src/bun/infrastructure/platform";

describe("openDirectoryInTerminal", () => {
  test("opens the macOS default terminal at the worktree without shell parsing", async () => {
    const commands: string[][] = [];

    await expect(openDirectoryInTerminal("/repo/feature worktree", {
      platform: "darwin",
      resolveMacTerminal: () => Promise.resolve("com.mitchellh.ghostty"),
      run: (command) => {
        commands.push(command);
        return Promise.resolve(0);
      },
    })).resolves.toBe(true);

    expect(commands).toEqual([[
      "/usr/bin/open",
      "-b",
      "com.mitchellh.ghostty",
      "/repo/feature worktree",
    ]]);
  });

  test("falls back to Terminal when the macOS default cannot open the worktree", async () => {
    const commands: string[][] = [];

    await expect(openDirectoryInTerminal("/repo", {
      platform: "darwin",
      resolveMacTerminal: () => Promise.resolve("com.mitchellh.ghostty"),
      run: (command) => {
        commands.push(command);
        return Promise.resolve(commands.length === 2 ? 0 : 1);
      },
    })).resolves.toBe(true);

    expect(commands).toEqual([
      ["/usr/bin/open", "-b", "com.mitchellh.ghostty", "/repo"],
      ["/usr/bin/open", "-b", "com.apple.Terminal", "/repo"],
    ]);
  });

  test("uses Terminal when the macOS default terminal cannot be resolved", async () => {
    const commands: string[][] = [];

    await expect(openDirectoryInTerminal("/repo", {
      platform: "darwin",
      resolveMacTerminal: () => Promise.reject(new Error("Launch Services unavailable")),
      run: (command) => {
        commands.push(command);
        return Promise.resolve(0);
      },
    })).resolves.toBe(true);

    expect(commands).toEqual([
      ["/usr/bin/open", "-b", "com.apple.Terminal", "/repo"],
    ]);
  });

  test("tries Linux terminal launchers in order until one succeeds", async () => {
    const commands: string[][] = [];

    await expect(openDirectoryInTerminal("/repo", {
      platform: "linux",
      run: (command) => {
        commands.push(command);
        return Promise.resolve(commands.length === 3 ? 0 : 1);
      },
    })).resolves.toBe(true);

    expect(commands).toEqual([
      ["xdg-terminal-exec", "--working-directory=/repo"],
      ["x-terminal-emulator", "--working-directory=/repo"],
      ["gnome-terminal", "--working-directory=/repo"],
    ]);
  });

  test("rejects relative paths before starting a terminal process", async () => {
    let called = false;

    await expect(openDirectoryInTerminal("relative/worktree", {
      platform: "darwin",
      resolveMacTerminal: () => {
        called = true;
        return Promise.resolve("com.mitchellh.ghostty");
      },
      run: () => {
        called = true;
        return Promise.resolve(0);
      },
    })).resolves.toBe(false);

    expect(called).toBe(false);
  });
});
