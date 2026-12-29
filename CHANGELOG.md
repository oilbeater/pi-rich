# Changelog

## [Unreleased]

- Restructured into a multi-extension Pi package layout: moved `extensions/index.ts` to `extensions/rich/index.ts` (update any manual path filters in `settings.json`).
- Added Grok / xAI extension (`extensions/grok/index.ts`): `/grok` (`usage`, `tier`, `web_search`, `x_search`, `image`, `code_interpreter`), footer service tier display, and native xAI server tools with auto-saved inline image rendering.
- Added Gemini extension (`extensions/gemini/index.ts`): `/gemini` (`google_search`, `url_context`, `code_execution`) for native Google Interactions server tools.
- Added TypeScript type-checking and Vitest unit/integration test suite (`npm test`).

## [0.1.0] - 2026-12-23

- Initial release of `pi-rich`.
- Added 24K gold metallic `RICH` startup header (with compact mode for narrow terminals).
- Added `/rich [seconds]` command displaying a dense 24K falling-gold rain animation overlay (`Esc` to exit).
