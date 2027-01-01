# pi-rich

**RICH — Recursive Improvement Capability Harness** for Pi.  
*Spend less where you can, spend double where it counts, and rain 24K gold when the code won't compile.*

![pi-rich demo](docs/demo.gif)

A multi-extension Pi package built around the art of being **RICH**:
- **Save money** — inject native Grok, Gemini & MiniMax search tools and suppress local `web_search` so you stop paying extra for third-party search APIs.
- **Spend 2x faster** — flip Grok into `priority` tier to pay double for lower latency, complete with a VIP badge in your footer.
- **Watch the balance** — check xAI subscription usage before `2x` drains your quota.
- **Feel rich** — replace Pi's banner with 24K gold and trigger a falling-gold terminal animation.

## Extensions

| Extension | Command | What it does |
| --- | --- | --- |
| `extensions/rich/index.ts` | `/rich` | 24K TrueColor startup banner & falling-gold TUI animation |
| `extensions/grok/index.ts` | `/grok` | xAI `tier` (1x/2x), `usage` quota check, native search/image/code tools |
| `extensions/gemini/index.ts` | `/gemini` | Google Interactions native `google_search`, `url_context`, `code_execution` |
| `extensions/minimax/index.ts` | `/minimax` | MiniMax native `web_search` (`minimax` & `minimax-cn`) |
| `extensions/oppi/index.ts` | *(tools)* | Oppi harness upgrades for `bash`, `read`, `edit`, and `write` |
| `extensions/pi-docs/index.ts` | `/pi-docs` | Automatically strip Pi `<docs>` prompt section until conversation mentions Pi |

## Features

### `/rich` — Emotional Wealth (TUI only)
- **24K Gold Banner**: Replaces Pi's default startup header with a TrueColor `RICH · GOLD EDITION` banner (auto-compacts on narrow terminals).
- **`/rich [seconds]`**: Drops 24K gold bars, spinning coins, gems, sparks, a rising gold pile, and a live wealth counter over your terminal. Press `Esc` to return to reality, or pass seconds (e.g. `/rich 5`).

### `/grok` — Save Smart, Spend Double (`xai` / `openai-responses`)
- **Double the spend (`tier`)**: Switch between `default` (1x) and `priority` (2x, lower latency; aliases `fast`/`on`). Injects `service_tier` and stamps the active tier next to the model name in Pi's footer.
- **Check the tab (`usage`)**: Fetches xAI subscription quota, reset countdown, product breakdown, and prepaid balance (requires xAI OAuth via `/login`).
- **Save on tools**:
  - `web_search` *(default: `on`)* — native xAI web search & browsing; automatically suppresses local `web_search`.
  - `x_search` *(default: `on`)* — native X posts, users, and threads search.
  - `image` *(default: `auto`, `auto | generate | edit | off`)* — native image generation/editing; auto-saves to `~/.pi/agent/xai-images` (override via `imageDir`), renders inline in TUI, and replays the last 2 images for multi-turn edits.
  - `code_interpreter` *(default: `off`)* — xAI cloud Python sandbox.

### `/gemini` — Free Rides on Google (`google-interactions`)
- `google_search` *(default: `on`)* — native Google Search grounding; automatically suppresses local `web_search`.
- `url_context` *(default: `on`)* — native public URL fetching (up to 20 URLs; no localhost, private hosts, or tunnels).
- `code_execution` *(default: `off`)* — Google server-side Python sandbox.

### `/minimax` — Native Search on MiniMax (`minimax`, `minimax-cn` / `anthropic-messages`)
- `web_search` *(default: `on`)* — native MiniMax server-side web search (`web_search_20250305`); automatically suppresses local `web_search`.

### `oppi` — Harness Upgrades for `bash`, `read`, `edit`, and `write`
Ports the interactive-safe tool improvements from [`huggingface/oppi`](https://github.com/huggingface/oppi) that upstream Pi has not adopted (without hijacking Pi's system prompt or TUI streaming):
- **`bash`**:
  - **Default timeout** (`300s`, configurable via `OPPI_BASH_TIMEOUT`) with actionable timeout messages and `[took X]` notes for slow commands (`>= 30s`).
  - **Background job survival**: writes stdout/stderr to a log file instead of a pipe (preventing SIGPIPE and blocking), and on timeout stops only foreground processes while keeping most background jobs (`cmd &`, `nohup`, `setsid`) alive, while still streaming throttled live updates to the TUI.
  - **Progress-bar `\r` collapsing**: keeps only the final rendered text per line to save tokens.
  - **Head + tail truncation**: keeps 1/3 head + 2/3 tail (default `12000` chars, configurable via `OPPI_MAX_OUTPUT_CHARS`) on line boundaries, saves full output under `OPPI_OUTPUT_DIR` (default `/tmp/oppi-output`), and includes `grep -n` / `sed -n` hints.
- **`edit`**: returns the changed diff lines (capped at 3,000 chars) directly to the model so it avoids unnecessary re-reads.
- **`write`**: reports written line and byte counts (`Wrote <path> (N lines, M bytes).`).
- **Argument aliases & clearer errors** (`bash`, `read`, `edit`, `write`): accepts common cross-harness parameter aliases (`file_path`, `cmd`, `old_string`, `timeoutSeconds`, etc.) and lists all expected parameters when a required argument is missing.

### `/pi-docs` — On-Demand Pi Documentation
- **`auto` *(default)***: strips Pi's built-in `<docs>` system prompt section on non-Pi conversations to save tokens; keeps native `<docs>` when `AGENTS.md` (`project_context`), custom system prompt instructions (`addendum` / custom `preamble`), or the first user turn mention Pi; if Pi topics appear in a later turn, prepends `<docs>` to that first matching user turn without touching the system prompt so KV cache prefixes stay intact across all providers. The first match (and its exact `<docs>` snapshot) is persisted to the session via `pi.appendEntry("pi-docs", ...)` so resumed sessions reuse KV cache and reconstruct identical context without re-matching.
- **`on` / `off`**: force native `<docs>` on or always strip it.

## Installation

```bash
pi install npm:pi-rich
```

### Selecting Extensions

Toggle sub-extensions with `pi config`, or filter in `~/.pi/agent/settings.json` (or `.pi/settings.json`):

```json
{
  "packages": [
    {
      "source": "npm:pi-rich",
      "extensions": ["extensions/*/index.ts", "!extensions/rich/index.ts"]
    }
  ]
}
```

## Commands

Run `pi` (or `/reload` in an active session):

```text
/rich [seconds]                                                # 24K gold rain (Esc to exit)
/grok                                                          # interactive Grok menu
/grok usage                                                    # xAI quota & prepaid balance
/grok tier [default | priority]                                # 1x standard / 2x priority
/grok [web_search | x_search | code_interpreter] [on | off]    # toggle xAI server tools
/grok image [auto | generate | edit | off]                     # image generation mode
/gemini                                                        # interactive Gemini menu
/gemini [google_search | url_context | code_execution] [on | off]
/minimax                                                       # interactive MiniMax menu
/minimax web_search [on | off]                                 # toggle MiniMax native web_search
/pi-docs [auto | on | off]                                     # automatic Pi docs prompt injection
```

## Configuration

Settings persist under `~/.pi/agent/` (or `$PI_CODING_AGENT_DIR`):

- `grok.json`: `{ "tier": "priority", "web_search": true, "x_search": true, "image": "auto", "code_interpreter": false, "imageDir": "..." }`
- `gemini.json`: `{ "google_search": true, "url_context": true, "code_execution": false }`
- `minimax.json`: `{ "web_search": true }`
- `pi-docs.json`: `{ "mode": "auto" }`

## Layout & Development

```text
pi-rich/
├── extensions/
│   ├── rich/index.ts          # 24K header & /rich gold rain
│   ├── grok/                  # /grok command, footer tier, server tools, usage
│   ├── gemini/index.ts        # /gemini command & Google Interactions tools
│   ├── minimax/index.ts       # /minimax command & MiniMax server tools
│   ├── oppi/index.ts          # Oppi harness upgrades for bash, read, edit, write
│   └── pi-docs/index.ts       # /pi-docs on-demand Pi documentation injection
└── tests/                     # Vitest unit & integration tests
```

```bash
npm test
pi -e .   # local tryout
```
