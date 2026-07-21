import { describe, expect, test } from "bun:test";
import {
  artifactContract,
  assertRequestedBuildTarget,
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

  test("requires the explicit Windows command to run on Windows x64", () => {
    expect(() => assertRequestedBuildTarget(
      ["--target=windows-x64"],
      "win32",
      "x64",
    )).not.toThrow();
    expect(() => assertRequestedBuildTarget(
      ["--target=windows-x64"],
      "darwin",
      "arm64",
    )).toThrow("Windows x64 packages must be built on a Windows x64 host");
    expect(() => assertRequestedBuildTarget(
      ["--target=linux-x64"],
      "linux",
      "x64",
    )).toThrow("Unsupported build target: linux-x64");
  });

  test("marks Windows packages as unsigned trusted-test artifacts", () => {
    expect(artifactContract("win32", "x64", "stable").signingNotice).toContain(
      "unsigned",
    );
    expect(artifactContract("darwin", "arm64", "stable").signingNotice).toBeNull();
  });
});
