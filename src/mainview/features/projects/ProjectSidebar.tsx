import {
  FolderOpenIcon,
  RefreshIcon,
} from "@hugeicons/core-free-icons";
import { memo, useMemo } from "react";
import type { DiscoveredProject, ProjectRecord } from "../../../shared/contracts";
import { AppIcon } from "../../shared/ui";

const projectNameCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

export type ProjectSidebarStatusTone = "active" | "error" | "ready" | "warning";

export interface ProjectSidebarStatus {
  label: string;
  tone: ProjectSidebarStatusTone;
}

interface ProjectSidebarProps {
  currentProjectStatus: ProjectSidebarStatus | null;
  discoveredProjects: DiscoveredProject[] | undefined;
  discovering: boolean;
  discoveryError: string | null;
  interactionLocked: boolean;
  onChooseProjectDirectory: () => Promise<void>;
  onOpenProject: (path: string) => Promise<void>;
  onRefreshProjects: () => Promise<void>;
  onSelectWorktree: (worktreeId: string) => Promise<void>;
  projects: ProjectRecord[] | undefined;
  selectedRepositoryId: string | null;
  selectedWorktreeId: string | null;
}

export const ProjectSidebar = memo(function ProjectSidebar({
  currentProjectStatus,
  discoveredProjects,
  discovering,
  discoveryError,
  interactionLocked,
  onChooseProjectDirectory,
  onOpenProject,
  onRefreshProjects,
  onSelectWorktree,
  projects,
  selectedRepositoryId,
  selectedWorktreeId,
}: ProjectSidebarProps) {
  const projectEntries = useMemo(() => {
    const registeredProjects = projects ?? [];
    const registeredRoots = new Set(
      registeredProjects.flatMap((project) =>
        project.worktrees.map((worktree) => worktree.root)
      ),
    );
    return [
      ...registeredProjects.map((project) => ({
        key: `registered:${project.repository.id}`,
        kind: "registered" as const,
        name: project.repository.name,
        project,
      })),
      ...(discoveredProjects ?? [])
        .filter((project) => !registeredRoots.has(project.path))
        .map((project) => ({
          key: `suggested:${project.path}`,
          kind: "suggested" as const,
          name: project.name,
          project,
        })),
    ].sort((left, right) =>
      projectNameCollator.compare(left.name, right.name) ||
      left.key.localeCompare(right.key)
    );
  }, [discoveredProjects, projects]);

  return (
    <aside className="bs-sidebar">
      <div className="bs-sidebar__chrome electrobun-webkit-app-region-drag" aria-hidden="true" />
      <nav className="bs-sidebar__projects" aria-label="Projects">
        <span className="bs-sidebar__label">Projects</span>
        <div className="bs-project-list">
          {projectEntries.map((entry) => {
            if (entry.kind === "suggested") {
              return (
                <button
                  className="bs-project-item"
                  data-suggested="true"
                  type="button"
                  key={entry.key}
                  title={entry.project.path}
                  disabled={interactionLocked}
                  onClick={() => void onOpenProject(entry.project.path)}
                >
                  <span
                    className="bs-project-item__state"
                    data-status="suggested"
                    aria-hidden="true"
                  />
                  <span className="bs-project-item__copy">
                    <strong>{entry.project.name}</strong>
                    <small>From Codex history</small>
                  </span>
                </button>
              );
            }
            const project = entry.project;
            const selected = project.repository.id === selectedRepositoryId
              ? project.worktrees.find((worktree) => worktree.id === selectedWorktreeId)
              : undefined;
            const preferred = selected ??
              project.worktrees.find(
                (worktree) => worktree.isMain && worktree.state === "available",
              ) ??
              project.worktrees.find((worktree) => worktree.state === "available");
            const statusWorktree = project.worktrees.find(
              (worktree) => worktree.isMain,
            ) ?? preferred;
            const isSelected = project.repository.id === selectedRepositoryId;
            const projectNeedsAttention = statusWorktree?.dirty ||
              statusWorktree?.state !== "available";
            const indicatorStatus = projectNeedsAttention
              ? "warning"
              : "ready";
            return (
              <button
                className="bs-project-item"
                data-active={isSelected}
                type="button"
                key={entry.key}
                title={preferred?.root ?? project.repository.commonDirectory}
                disabled={interactionLocked || !preferred}
                onClick={() => preferred && void onSelectWorktree(preferred.id)}
              >
                <span
                  className="bs-project-item__state"
                  data-status={indicatorStatus}
                  aria-hidden="true"
                />
                <span className="bs-project-item__copy">
                  <strong>{project.repository.name}</strong>
                  <small>
                    {isSelected && currentProjectStatus
                      ? currentProjectStatus.label
                      : project.worktrees.length === 1
                      ? preferred?.branch ?? "Unavailable"
                      : `${project.worktrees.length} worktrees`}
                  </small>
                </span>
              </button>
            );
          })}
        </div>
        {!discovering && projectEntries.length === 0 ? (
          <p className="bs-sidebar__empty">No Git projects found</p>
        ) : null}
        {discoveryError ? (
          <p className="bs-sidebar__error" role="status" title={discoveryError}>
            Project refresh incomplete
          </p>
        ) : null}
      </nav>
      <footer className="bs-sidebar__footer">
        <div className="bs-sidebar__status-note">
          <span
            className="bs-sidebar__status-indicator"
            data-status={currentProjectStatus?.tone ?? "suggested"}
            aria-hidden="true"
          />
          <span className="bs-sidebar__status-copy">
            <strong>{currentProjectStatus?.label ?? "No project selected"}</strong>
            <small>
              {currentProjectStatus
                ? "Indicator reflects planning, implementation, and review state."
                : "Choose a project to see its workflow state."}
            </small>
          </span>
        </div>
        <div className="bs-sidebar__actions" role="group" aria-label="Project actions">
          <button
            className="bs-icon-button"
            type="button"
            aria-label="Refresh projects from Codex"
            title="Refresh projects from Codex"
            disabled={interactionLocked || discovering}
            onClick={() => void onRefreshProjects()}
          >
            <AppIcon icon={RefreshIcon} />
          </button>
          <button
            className="bs-icon-button"
            type="button"
            aria-label="Open project folder"
            title="Open project folder"
            disabled={interactionLocked}
            onClick={() => void onChooseProjectDirectory()}
          >
            <AppIcon icon={FolderOpenIcon} />
          </button>
        </div>
      </footer>
    </aside>
  );
});
