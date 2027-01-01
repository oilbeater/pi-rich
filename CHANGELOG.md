# Changelog

## [Unreleased]

- Added `/pi-docs` extension (`extensions/pi-docs/index.ts`): strips Pi's built-in `<docs>` system prompt section when the conversation, `AGENTS.md` (`project_context`), and custom system prompt are unrelated to Pi; keeps native `<docs>` on initial/project matches, prepends `<docs>` to the first matching mid-conversation user turn so KV cache prefixes remain intact across all providers, and persists the first match (`pi.appendEntry("pi-docs", ...)`) so resumed sessions reuse cache and reconstruct identical context without re-matching (`auto | on | off`).

## [0.2.0] - 2026-12-31

- Added `oppi` extension (`extensions/oppi/index.ts`): ports interactive-safe tool improvements from `huggingface/oppi` not yet in upstream Pi — `bash` default timeout (`OPPI_BASH_TIMEOUT`), file-backed output with live TUI updates and foreground-only timeout stop so background jobs survive, `\r` progress-bar collapsing, 1/3 head + 2/3 tail truncation (`OPPI_MAX_OUTPUT_CHARS`, `OPPI_OUTPUT_DIR`) with `grep -n`/`sed -n` hints, `edit` diff feedback to the model, `write` line/byte summary, and cross-harness argument aliases with explicit missing-argument errors across `bash`, `read`, `edit`, and `write`.

## [0.1.1] - 2026-12-30

- Added `/minimax` extension (`extensions/minimax/index.ts`): `/minimax` (`web_search`) for native MiniMax server-side web search on `minimax` and `minimax-cn` (`anthropic-messages`).
- Removed system prompt guidance sections (`grok_tools`, `gemini_tools`, `minimax_tools`) across model extensions to keep the initial system prompt minimal.

## [0.1.0] - 2026-12-29

- Initial release of `pi-rich` as a multi-extension Pi package.
- Added `/rich` extension (`extensions/rich/index.ts`): 24K gold metallic `RICH` startup header (with compact mode for narrow terminals) and `/rich [seconds]` falling-gold rain animation overlay (`Esc` to exit).
- Added `/grok` extension (`extensions/grok/index.ts`): `/grok` (`usage`, `tier`, `web_search`, `x_search`, `image`, `code_interpreter`), footer service tier display, and native xAI server tools with auto-saved inline image rendering.
- Added `/gemini` extension (`extensions/gemini/index.ts`): `/gemini` (`google_search`, `url_context`, `code_execution`) for native Google Interactions server tools.
- Added TypeScript type-checking and Vitest unit/integration test suite (`npm test`).
