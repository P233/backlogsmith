import { readdir } from "node:fs/promises";
import { join } from "node:path";

export type BuildChannel = "canary" | "stable";

export interface ArtifactContract {
  installerDescription: string;
  platformLabel: string;
  prefix: string;
  signingNotice: string | null;
  acceptsInstaller: (name: string) => boolean;
}

const ARTIFACTS_DIRECTORY = join(process.cwd(), "artifacts");

export function resolveBuildChannel(
  args: readonly string[],
  environment: Readonly<Record<string, string | undefined>> = process.env,
): BuildChannel {
  const argument = args.find((value) => value.startsWith("--channel="));
  const value = argument?.slice("--channel=".length) ||
    environment.BACKLOGSMITH_BUILD_CHANNEL ||
    "stable";
  if (value !== "canary" && value !== "stable") {
    throw new Error(`Unsupported build channel: ${value}`);
  }
  return value;
}

export function assertRequestedBuildTarget(
  args: readonly string[],
  platform = process.platform,
  architecture = process.arch,
): void {
  const argument = args.find((value) => value.startsWith("--target="));
  if (!argument) {
    return;
  }
  const target = argument.slice("--target=".length);
  if (target !== "windows-x64") {
    throw new Error(`Unsupported build target: ${target}`);
  }
  if (platform !== "win32" || architecture !== "x64") {
    throw new Error(
      "Windows x64 packages must be built on a Windows x64 host. Electrobun does not cross-compile; use the Build desktop artifacts GitHub Actions workflow from macOS or Linux.",
    );
  }
}

export function artifactContract(
  platform: string,
  architecture: string,
  channel: BuildChannel,
): ArtifactContract {
  if (platform === "darwin" && (architecture === "arm64" || architecture === "x64")) {
    const prefix = `${channel}-macos-${architecture}`;
    return {
      installerDescription: "a macOS DMG",
      platformLabel: `macOS ${architecture}`,
      prefix,
      signingNotice: null,
      acceptsInstaller: (name) =>
        name.startsWith(`${prefix}-BacklogSmith`) && name.endsWith(".dmg"),
    };
  }
  if (platform === "win32" && architecture === "x64") {
    const prefix = `${channel}-win-x64`;
    return {
      installerDescription: "a Windows Setup ZIP",
      platformLabel: "Windows x64",
      prefix,
      signingNotice:
        "This Windows package is unsigned. SmartScreen or organization policy may block it; use it only for trusted testing until Authenticode signing is applied.",
      acceptsInstaller: (name) =>
        name.startsWith(`${prefix}-BacklogSmith-Setup`) && name.endsWith(".zip"),
    };
  }
  throw new Error(
    `Desktop packaging is configured for macOS arm64/x64 and Windows x64, not ${platform} ${architecture}`,
  );
}

export function verifyArtifactNames(
  names: readonly string[],
  contract: ArtifactContract,
): { installer: string; updateManifest: string } {
  const updateManifest = `${contract.prefix}-update.json`;
  const installer = names.find(contract.acceptsInstaller);
  if (!names.includes(updateManifest) || !installer) {
    throw new Error(
      `Incomplete ${contract.platformLabel} artifacts: expected ${updateManifest} and ${contract.installerDescription}`,
    );
  }
  return { installer, updateManifest };
}

async function run(command: string[]): Promise<void> {
  const child = Bun.spawn({
    cmd: command,
    cwd: process.cwd(),
    env: process.env,
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  });
  const exitCode = await child.exited;
  if (exitCode !== 0) {
    throw new Error(`${command.join(" ")} exited with code ${exitCode}`);
  }
}

async function artifactFileNames(): Promise<string[]> {
  const entries = await readdir(ARTIFACTS_DIRECTORY, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort((left, right) => left.localeCompare(right));
}

async function writeDistributionFiles(contract: ArtifactContract): Promise<void> {
  const notice = [
    "BacklogSmith desktop build",
    "",
    "Verify SHA256SUMS.txt before installing.",
    "Unsigned builds are for trusted testing only and do not establish publisher identity.",
    ...(contract.signingNotice ? [contract.signingNotice] : []),
    "Build and signing guide: https://github.com/P233/backlogsmith/blob/main/docs/building.md",
    "",
  ].join("\n");
  await Bun.write(join(ARTIFACTS_DIRECTORY, "DISTRIBUTION-NOTICE.txt"), notice);

  const names = (await artifactFileNames()).filter(
    (name) => name !== "SHA256SUMS.txt",
  );
  const hashes = await Promise.all(names.map(async (name) => {
    const hasher = new Bun.CryptoHasher("sha256");
    hasher.update(await Bun.file(join(ARTIFACTS_DIRECTORY, name)).arrayBuffer());
    return `${hasher.digest("hex")}  ${name}`;
  }));
  await Bun.write(
    join(ARTIFACTS_DIRECTORY, "SHA256SUMS.txt"),
    `${hashes.join("\n")}\n`,
  );
}

async function main(): Promise<void> {
  assertRequestedBuildTarget(process.argv.slice(2));
  const channel = resolveBuildChannel(process.argv.slice(2));
  const contract = artifactContract(process.platform, process.arch, channel);
  console.log(`Packaging BacklogSmith ${channel} for ${contract.platformLabel}`);
  if (contract.signingNotice) {
    console.warn(contract.signingNotice);
  }
  await run(["bun", "run", "lint"]);
  await run(["bun", "run", "typecheck"]);
  await run(["bun", "run", "test"]);
  await run(["bun", "run", `build:${channel}`]);
  const artifacts = verifyArtifactNames(await artifactFileNames(), contract);
  await writeDistributionFiles(contract);
  console.log(`Installer: artifacts/${artifacts.installer}`);
  console.log(`Update manifest: artifacts/${artifacts.updateManifest}`);
}

if (import.meta.main) {
  void main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
