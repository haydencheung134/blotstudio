# Contributing to BlotStudio

BlotStudio is an offline desktop app (Electron, React, TypeScript, better-sqlite3 and sharp) that turns cropped regions of blot, gel and microscopy images into annotated, publication-ready figures. See the [README](README.md) for what it does and how to install it.

## Licence

BlotStudio is released under the GNU General Public License, version 3 (GPL-3.0); see [LICENSE](LICENSE) and the licence section of the [README](README.md#licence). The packages BlotStudio ships are listed with their own licences in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Contributions

Contributions are welcome. Please open an issue first and describe the change, so it can be agreed before you write the code; then send a pull request that refers to the issue.

By contributing, you agree that your contribution is licensed under GPL-3.0-only, the same licence as the project.

Pull requests from people who are not committers are reviewed by a maintainer before they are merged.

## What you need

- Windows 10 or 11 (the platform the app is built and tested on).
- Node.js 24 (the version used so far is 24.19.0) with npm.

## Build and run

```
npm ci            # install the exact versions of package-lock.json
npm run dev       # start the app with hot reload
npm run build     # type-check and build into out/
npm run typecheck # type-check the app and the test scripts
npm run lint      # ESLint (the aim is zero warnings)
```

`npm run dist:win` builds the Windows installer into `release/` (not committed).

## Tests

The tests are scripts in `scripts/` named `verify-<name>.ts`. They run through one runner:

```
npm run verify -- --help           # every option
npm run verify -- --list-areas     # the areas, and which tests are in them
npm run verify -- --node           # the plain-Node tests (no window; fast)
npm run verify -- --area figures   # the tests of one area (areas are listed by --list-areas)
npm run verify -- --only <name>    # one named test (with or without the verify- prefix)
```

An area is a group of tests for one part of the app (for example `import`, `crop-browser`, `figures`, `export`, `review` or `tutorial`). `scripts/verify-areas.json` maps every Electron test to exactly one area. Tests that open the real app need `npm run build` first. They use synthetic libraries in temporary folders, never your own library.

Before you send a change, run at least `npm run typecheck`, `npm run lint` and the areas your change touches.

## House style

- No semicolons, single quotes.
- Lines up to about 200 columns.
- Keep stored view ids and setting keys when a label changes.
- Text that people read in the app is plain and short; no new colour for "temporary" states.

## Releasing

1. Set the new version in `package.json` and `package-lock.json`, and add its section to [CHANGELOG.md](CHANGELOG.md).
2. Push the commit, then push the tag `v<version>`. The tag must match `package.json`; a test tag may add a suffix, such as `v<version>-rc.1`, and becomes a prerelease.
3. The `Release` workflow builds the installer on GitHub and checks that the built app starts.
4. Approve the signing request in SignPath within about 6 hours (see the [Code signing policy](docs/code-signing.md)). While signing is not set up, this step is skipped and the installer is unsigned.
5. The workflow makes a draft release with the installer. Check the text and the installer, then publish the draft.

To test the build without a release, run the `Release` workflow by hand; the installer is then an artifact of the run.

## Reporting a bug

Open an issue with the **Bug report** template. It asks what you did, what you expected, what happened, the BlotStudio version (shown under the workflow map on the empty canvas), your Windows version and the instrument file type. Please do not attach unpublished data or files from your own library.

## Suggesting a change

Open an issue with the **Feature request** template, then describe the change in a pull request using the pull request template (what changed, and how you tested it).
