# Changelog

## [Unreleased]

## [0.1.1] - 2026-12-30

- Added `/minimax` extension (`extensions/minimax/index.ts`): `/minimax` (`web_search`) for native MiniMax server-side web search on `minimax` and `minimax-cn` (`anthropic-messages`).
- Removed system prompt guidance sections (`grok_tools`, `gemini_tools`, `minimax_tools`) across model extensions to keep the initial system prompt minimal.

## [0.1.0] - 2026-12-29

- Initial release of `pi-rich` as a multi-extension Pi package.
- Added `/rich` extension (`extensions/rich/index.ts`): 24K gold metallic `RICH` startup header (with compact mode for narrow terminals) and `/rich [seconds]` falling-gold rain animation overlay (`Esc` to exit).
- Added `/grok` extension (`extensions/grok/index.ts`): `/grok` (`usage`, `tier`, `web_search`, `x_search`, `image`, `code_interpreter`), footer service tier display, and native xAI server tools with auto-saved inline image rendering.
- Added `/gemini` extension (`extensions/gemini/index.ts`): `/gemini` (`google_search`, `url_context`, `code_execution`) for native Google Interactions server tools.
- Added TypeScript type-checking and Vitest unit/integration test suite (`npm test`).
