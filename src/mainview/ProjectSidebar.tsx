import { memo, useMemo } from "react";
import type { DiscoveredProject, ProjectRecord } from "../shared/rpc";

const projectNameCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

interface ProjectSidebarProps {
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
      <div className="bs-sidebar__chrome electrobun-webkit-app-region-drag">
        <div className="bs-sidebar__brand" aria-label="BacklogSmith">BS</div>
      </div>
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
                  <span className="bs-project-item__state" aria-hidden="true" />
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
            return (
              <button
                className="bs-project-item"
                data-active={project.repository.id === selectedRepositoryId}
                type="button"
                key={entry.key}
                title={preferred?.root ?? project.repository.commonDirectory}
                disabled={interactionLocked || !preferred}
                onClick={() => preferred && void onSelectWorktree(preferred.id)}
              >
                <span
                  className="bs-project-item__state"
                  data-dirty={preferred?.dirty ?? false}
                  data-state={preferred?.state ?? "missing"}
                  aria-hidden="true"
                />
                <span className="bs-project-item__copy">
                  <strong>{project.repository.name}</strong>
                  <small>
                    {project.worktrees.length === 1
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
          <p className="bs-sidebar__error" role="status">Codex history unavailable</p>
        ) : null}
      </nav>
      <footer className="bs-sidebar__actions">
        <button
          className="bs-icon-button"
          type="button"
          aria-label="Refresh projects from Codex"
          title="Refresh projects from Codex"
          disabled={interactionLocked || discovering}
          onClick={() => void onRefreshProjects()}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M20 7v5h-5M4 17v-5h5" />
            <path d="M18.4 9A7 7 0 0 0 6.2 6.2L4 9m16 6-2.2 2.8A7 7 0 0 1 5.6 15" />
          </svg>
        </button>
        <button
          className="bs-icon-button"
          type="button"
          aria-label="Open project folder"
          title="Open project folder"
          disabled={interactionLocked}
          onClick={() => void onChooseProjectDirectory()}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 6.5h6l2 2h10v9.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
            <path d="M3 9h18" />
          </svg>
        </button>
      </footer>
    </aside>
  );
});
