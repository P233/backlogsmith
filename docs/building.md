# Building desktop packages

Electrobun builds only for the current host operating system and architecture.
Use a Mac for macOS artifacts and Windows x64 for Windows artifacts, or run the
`Build desktop artifacts` GitHub Actions workflow to build all supported targets.

## Build from source

Install Bun 1.3+ and Git, then run:

```bash
git clone https://github.com/P233/backlogsmith.git
cd backlogsmith
bun install --frozen-lockfile
bun run package
```

`bun run package` runs lint, type checking, tests, and a stable package build.
It verifies the installer and update manifest, then writes `SHA256SUMS.txt` and
`DISTRIBUTION-NOTICE.txt` in `artifacts/`.

A supported Codex CLI is required when using BacklogSmith, but not merely to
compile the desktop package.

Use `bun run package:canary` for a canary package. Local builds target only the
current machine:

- macOS arm64 produces a DMG and update archive for Apple Silicon.
- macOS x64 produces a DMG and update archive for Intel Macs.
- Windows x64 produces a ZIP containing the Setup executable and an update archive.

On a Windows x64 host, the explicit Windows commands are:

```powershell
bun run package:windows
bun run package:windows:canary
```

These commands fail immediately on macOS or Linux because Electrobun does not
cross-compile. From those systems, run the `Build desktop artifacts` GitHub
Actions workflow instead.

The GitHub Actions workflow builds all three targets independently. It can be
started manually with a stable/canary choice, and tags beginning with `v` also
trigger it. Uploaded workflow artifacts are retained for 14 days.

## Unsigned test builds

Unsigned artifacts are suitable only for people who already trust the source.
`SHA256SUMS.txt` verifies download integrity but does not identify the publisher
and is not a replacement for platform signing.

On macOS, a downloaded unsigned build may be blocked by Gatekeeper. A tester can
use Finder's Open action and approve the app in Privacy & Security when macOS
offers that option. Building locally avoids download quarantine, but the result
is still not suitable for public distribution.

On Windows, SmartScreen may show an unrecognized-app warning, and Smart App
Control or organization policy can block the app without an override. Building
locally can avoid download reputation checks, but it does not satisfy a policy
that requires a trusted signature.

The Windows commands currently produce unsigned artifacts intentionally. They
print an unsigned-build warning and include the same warning in
`DISTRIBUTION-NOTICE.txt`; `SHA256SUMS.txt` provides integrity checking only.

Do not ask users to disable Gatekeeper, SmartScreen, Smart App Control, or system
security policies globally.

## Signing releases

macOS signing is enabled automatically when `ELECTROBUN_DEVELOPER_ID` is set.
Notarization is enabled when that identity is present together with either:

- `ELECTROBUN_APPLEID`, `ELECTROBUN_APPLEIDPASS`, and `ELECTROBUN_TEAMID`; or
- `ELECTROBUN_APPLEAPIISSUER`, `ELECTROBUN_APPLEAPIKEY`, and
  `ELECTROBUN_APPLEAPIKEYPATH`.

The Developer ID certificate and private key must also be installed in the
build machine's keychain. Keep credentials in CI secrets, never in the repository.

Electrobun 1.18.1 does not expose Windows Authenticode signing in its Windows
build configuration. Sign the generated Windows executables and installer on the
Windows runner using SignTool, Azure Artifact Signing, or another certificate
that chains to Microsoft's Trusted Root Program, then regenerate checksums.

For public releases, signing and platform-native installation tests remain
required even when all automated builds pass.
