# Repository Guidelines

## Project Structure & Module Organization

This repository is currently a starting workspace: no application source, tests, assets, or dependency manifests are present. The root contains environment-managed directories (`.agents/`, `.codex/`, `.aws/`, and `.git/`); do not use these for application code.

When introducing the implementation, keep source code in `src/`, automated tests in `tests/`, and non-code resources in `assets/` where appropriate. Group modules by responsibility and document the resulting layout in `README.md`. These paths are proposed conventions, not existing directories.

## Build, Test, and Development Commands

No build, test, or local development commands are configured yet. Do not assume commands such as `npm test` or `make build` are available.

When selecting a toolchain, add its dependency manifest and lockfile, then document exact installation, development, build, and test commands in `README.md`. Prefer reproducible commands that work from the repository root.

## Coding Style & Naming Conventions

No language, formatter, or linter has been selected. Configure the chosen language's standard formatting and linting tools alongside the first implementation. Use consistent indentation, descriptive names, and small modules with clear responsibilities. Follow the language's established naming conventions and avoid introducing competing styles.

## Testing Guidelines

No testing framework or coverage threshold exists. Add a suitable framework with the first executable functionality. Name tests after the behavior they verify, follow the framework's discovery conventions, and cover failure paths as well as successful execution. Include a regression test with each bug fix when practical.

## Commit & Pull Request Guidelines

Git history is unavailable in this workspace, so no existing commit convention can be inferred. Use concise, imperative commit subjects, such as `Add configuration loader`.

Pull requests should describe the change, its purpose, and validation performed. Link relevant issues and include screenshots for visible interface changes. Identify any required configuration or migration steps.

## Security & Configuration

Keep credentials, tokens, and private configuration out of version control. Provide placeholder configuration examples when needed, and exclude local secrets and generated artifacts through `.gitignore`.
