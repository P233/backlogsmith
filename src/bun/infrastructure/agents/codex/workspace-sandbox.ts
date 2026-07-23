import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

interface WorkspaceWriteSandboxPolicy {
  type: "workspaceWrite";
  writableRoots: string[];
  networkAccess: false;
  excludeTmpdirEnvVar: false;
  excludeSlashTmp: false;
}

export function workspaceWriteSandboxPolicy(cwd: string): WorkspaceWriteSandboxPolicy {
  const home = homedir();
  const roots = [cwd, join(home, ".cache")];
  if (process.platform === "darwin") {
    roots.push(join(home, "Library", "Caches"));
  }
  const environmentCacheRoot = process.platform === "win32"
    ? process.env.LOCALAPPDATA
    : process.env.XDG_CACHE_HOME;
  if (environmentCacheRoot && isAbsolute(environmentCacheRoot)) {
    roots.push(environmentCacheRoot);
  }
  return {
    type: "workspaceWrite",
    writableRoots: [...new Set(roots)],
    networkAccess: false,
    excludeTmpdirEnvVar: false,
    excludeSlashTmp: false,
  };
}
