import { describe, expect, test } from "bun:test";
import {
  artifactContract,
  resolveBuildChannel,
  verifyArtifactNames,
} from "../scripts/build-desktop";

describe("desktop packaging contract", () => {
  test("uses an explicit channel before the environment or stable default", () => {
    expect(resolveBuildChannel([], {})).toBe("stable");
    expect(resolveBuildChannel([], { BACKLOGSMITH_BUILD_CHANNEL: "canary" })).toBe(
      "canary",
    );
    expect(resolveBuildChannel(
      ["--channel=stable"],
      { BACKLOGSMITH_BUILD_CHANNEL: "canary" },
    )).toBe("stable");
    expect(() => resolveBuildChannel(["--channel=preview"], {})).toThrow(
      "Unsupported build channel: preview",
    );
  });

  test("verifies macOS and Windows installer artifacts", () => {
    const mac = artifactContract("darwin", "arm64", "stable");
    expect(verifyArtifactNames([
      "stable-macos-arm64-BacklogSmith.dmg",
      "stable-macos-arm64-update.json",
    ], mac)).toEqual({
      installer: "stable-macos-arm64-BacklogSmith.dmg",
      updateManifest: "stable-macos-arm64-update.json",
    });

    const windows = artifactContract("win32", "x64", "canary");
    expect(verifyArtifactNames([
      "canary-win-x64-BacklogSmith-Setup-canary.zip",
      "canary-win-x64-update.json",
    ], windows)).toEqual({
      installer: "canary-win-x64-BacklogSmith-Setup-canary.zip",
      updateManifest: "canary-win-x64-update.json",
    });
  });

  test("rejects unsupported hosts and incomplete artifact sets", () => {
    expect(() => artifactContract("linux", "x64", "stable")).toThrow(
      "Desktop packaging is configured",
    );
    expect(() => verifyArtifactNames(
      ["stable-win-x64-update.json"],
      artifactContract("win32", "x64", "stable"),
    )).toThrow("Incomplete Windows x64 artifacts");
  });
});
