# AGENTS.md

`pi-rich` (**RICH — Recursive Improvement Capability Harness**) is a multi-extension Pi package.

## Principles

> "Perfection is achieved, not when there is nothing more to add, but when there is nothing left to take away."

- **Code is the comment.** Clear naming and direct structure beat prose; write no `//`, `/* */`, or `/** */` comments in `extensions/` or `tests/`.
- **Never hack; fix the design.** A clever workaround is a symptom of a broken architecture.
- **Delete ruthlessly.** Unused features and dead paths are liabilities—remove them early.
- **Refactor continuously.** Tidy as you go; rot is prevented by habit, not heroics.
- **Format always.** Trust the formatter, never the author—human or agent.
- **Cure the cause, never patch the symptom.** Every bug has a root cause; fix it at the source.
- **Simple beats clever.** Favor plain, readable logic over fancy abstractions, wrappers, or legacy shims.
- **One name, everywhere.** Option names, config keys, CLI subcommands, and server tool names must match 1:1 (e.g. `google_search`, `url_context`, `code_execution`, `web_search`, `x_search`, `code_interpreter`).
- **Keep flags flat.** Store boolean toggles in `TOGGLES`; handle multi-value enum options (like `tier` and `image`) explicitly.
- **Mirror peer structure.** Peer extensions (`extensions/gemini/index.ts`, `extensions/grok/index.ts`) share the same helper names, top-to-bottom section order (`loadConfig`/`saveConfig`, `print`, `pickOption`, `completeOptions`, `syncTools`, `updateConfig`, `menuItems`, `formatStatus`, `runToggle`, `runSubcommand`), command registration, and hook order.

## Project Structure

- Keep extensions self-contained under `extensions/<name>/index.ts`.
- Minimize file count; only split a file out when it holds a distinct, cohesive responsibility (e.g., `extensions/grok/tools.ts`, `extensions/grok/usage.ts`).
- Keep `package.json` (`pi.extensions`) and `README.md` (`Package Layout`) in sync with `extensions/`.
- `CHANGELOG.md` `[Unreleased]` must summarize net changes since the last release, not intermediate edits.

## Testing

- Always run `npm test` (`tsc --noEmit && vitest run`) before committing. Use `npm run test:coverage` to check V8 coverage.
- Maintain three layers in `tests/`:
  1. **Type check**: strict `tsc --noEmit` against `@earendil-works/pi-coding-agent` and `@earendil-works/pi-tui`.
  2. **Unit tests**: Vitest tests isolating config in temp `PI_CODING_AGENT_DIR`, mocking `ExtensionAPI` / `fetch`, and using fake timers for intervals and caches.
  3. **Integration tests** (`tests/integration.test.ts`): verify real Pi loading (`discoverAndLoadExtensions`), hook dispatch (`ExtensionRunner`), and patched UI components (`FooterComponent`).
