# AGENTS.md

`pi-rich` (**RICH — Recursive Improvement Capability Harness**) is a multi-extension Pi package.

## Project Structure

- Keep extensions self-contained under `extensions/<name>/index.ts`.
- Minimize file count; only split a file out when it holds a distinct, cohesive responsibility (e.g., `extensions/grok/tools.ts`, `extensions/grok/usage.ts`).
- Keep `package.json` (`pi.extensions`) and `README.md` (`Package Layout`) in sync with `extensions/`.
- `CHANGELOG.md` `[Unreleased]` must summarize net changes since the last release, not intermediate edits.

## Code Style

- **No comments**: do not write `//`, `/* */`, or `/** */` comments in `extensions/` or `tests/`. Code must explain itself through clear naming and direct structure.
- **Minimal and direct**: avoid unnecessary abstractions, wrapper functions, and legacy compatibility code. Prefer explicit, readable control flow over generic callback indirection.
- **Consistent naming**: option names, config keys, CLI subcommands, and server tool names must match 1:1 (e.g. `google_search`, `url_context`, `code_execution`, `web_search`, `x_search`, `code_interpreter`).
- **Keep boolean toggles simple**: store boolean flags in `TOGGLES`; handle multi-value enum options (like `tier` and `image`) explicitly.
- **Uniform structure across peer extensions** (`extensions/gemini/index.ts` and `extensions/grok/index.ts`): follow the same helper names, top-to-bottom section order (`loadConfig`/`saveConfig`, `print`, `pickOption`, `completeOptions`, `syncTools`, `updateConfig`, `menuItems`, `formatStatus`, `runToggle`, `runSubcommand`), command registration, and hook order.

## Testing

- Always run `npm test` (`tsc --noEmit && vitest run`) before committing. Use `npm run test:coverage` to check V8 coverage.
- Maintain three layers in `tests/`:
  1. **Type check**: strict `tsc --noEmit` against `@earendil-works/pi-coding-agent` and `@earendil-works/pi-tui`.
  2. **Unit tests**: Vitest tests isolating config in temp `PI_CODING_AGENT_DIR`, mocking `ExtensionAPI` / `fetch`, and using fake timers for intervals and caches.
  3. **Integration tests** (`tests/integration.test.ts`): verify real Pi loading (`discoverAndLoadExtensions`), hook dispatch (`ExtensionRunner`), and patched UI components (`FooterComponent`).
