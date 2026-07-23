import { describe, expect, test } from "bun:test";
import type { PackageViewModel } from "../../dispatch";
import { deriveProjectSidebarStatus } from "../project-status";

function packageState(
  label: string,
  tone: PackageViewModel["displayState"]["tone"],
): Pick<PackageViewModel, "dispatch" | "displayState"> {
  return { dispatch: undefined, displayState: { label, tone } };
}

describe("deriveProjectSidebarStatus", () => {
  test("reports no status before a worktree is selected", () => {
    expect(deriveProjectSidebarStatus({
      hasPlan: false,
      packageRows: [],
      planningStatus: "idle",
      worktreeDirty: null,
    })).toBeNull();
  });

  test("prioritizes planning and active package work", () => {
    expect(deriveProjectSidebarStatus({
      hasPlan: true,
      packageRows: [packageState("Running", "running")],
      planningStatus: "running",
      worktreeDirty: false,
    })).toEqual({ label: "Planning", tone: "active" });
    expect(deriveProjectSidebarStatus({
      hasPlan: true,
      packageRows: [packageState("Reviewing", "running")],
      planningStatus: "idle",
      worktreeDirty: false,
    })).toEqual({ label: "Reviewing", tone: "active" });
  });

  test("surfaces package failures before dirty-worktree warnings", () => {
    expect(deriveProjectSidebarStatus({
      hasPlan: true,
      packageRows: [packageState("Failed", "fail")],
      planningStatus: "idle",
      worktreeDirty: true,
    })).toEqual({ label: "Package needs attention", tone: "error" });
  });

  test("distinguishes a ready plan from an empty inbox", () => {
    expect(deriveProjectSidebarStatus({
      hasPlan: true,
      packageRows: [],
      planningStatus: "idle",
      worktreeDirty: false,
    })).toEqual({ label: "Plan ready", tone: "ready" });
    expect(deriveProjectSidebarStatus({
      hasPlan: false,
      packageRows: [],
      planningStatus: "idle",
      worktreeDirty: false,
    })).toEqual({ label: "Ready for tasks", tone: "ready" });
  });
});
