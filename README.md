# pi-rich

**RICH — Recursive Improvement Capability Harness** for Pi.

A multi-extension Pi package bundling:

- **`extensions/rich/index.ts`**: 24K gold **RICH** startup header and `/rich` falling-gold rain animation in the terminal TUI.
- **`extensions/grok/index.ts`**: Grok / xAI `/grok` extension with service tier control, usage quota display, and native xAI server tools.
- **`extensions/gemini/index.ts`**: Gemini `/gemini` extension that injects native Interactions API server tools.

## Features

- **24K Gold Startup Header**: Automatically replaces Pi's default startup header with a 24-bit TrueColor metallic gold `RICH · GOLD EDITION` banner (auto-adapts to narrow terminals).
- **`/rich [seconds]` Command**: Opens a centered overlay right in the terminal with:
  - High-density falling 24K gold bars (`▐999▌`, `▐AU▌`, `▄███▄`, `▐$$$▌`), spinning coins (`$`, `¥`, `◉`, `●`), gems, and golden dust.
  - Animated metallic sheen sweeping across the central `RICH` emblem and borders.
  - Impact sparks, an accumulating gold pile at the bottom, and a live wealth counter.
  - Press **`Esc`** to exit (or pass an optional duration in seconds, e.g. `/rich 5`).
- **Grok / xAI Extension (`/grok`)**:
  - Service tier control (`default` / `priority`) with footer indicator for xAI models.
  - xAI subscription usage/quota checking (`/grok usage`).
  - Native xAI server tools (`web_search`, `x_search`, `image_generation`, `code_interpreter`) with auto-saving and inline display of generated images.
- **Gemini Extension (`/gemini`)**:
  - Injects Interactions API server tools into Google AI Ultra (`google-interactions`) requests.
  - `google_search` and `url_context` default on; `code_execution` defaults off.
  - Local `web_search` is suppressed while native search is on.

## Installation

### Local path

```bash
pi install /root/workspace/pi-rich
```

### One-off test (without adding to settings)

```bash
pi -e /root/workspace/pi-rich
```

### From git / npm (once published)

```bash
pi install git:github.com/<your-user>/pi-rich
# or
pi install npm:pi-rich
```

## Selecting Extensions

By default, installing `pi-rich` enables all bundled extensions. You can toggle individual sub-extensions interactively with `pi config`, or filter them in `~/.pi/agent/settings.json` (or project `.pi/settings.json`):

```json
{
  "packages": [
    {
      "source": "npm:pi-rich",
      "extensions": ["extensions/grok/index.ts"]
    }
  ]
}
```

Or exclude a specific one:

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

## Package Layout

```text
pi-rich/
├── package.json
├── README.md
├── CHANGELOG.md
└── extensions/
    ├── rich/
    │   └── index.ts
    ├── grok/
    │   ├── index.ts
    │   ├── tools.ts
    │   └── usage.ts
    └── gemini/
        └── index.ts
```

## Usage

After installing, start `pi` (or run `/reload` inside an active session):

- `/rich` — Start the 24K falling-gold animation (`Esc` to exit)
- `/rich 5` — Play the animation for 5 seconds and close automatically
- `/grok [usage | tier | web_search | x_search | image | code_interpreter]` — Manage Grok / xAI usage, service tier, and native server tools
- `/gemini [google_search | url_context | code_execution]` — Toggle Gemini `google_search`, `url_context`, and `code_execution`

> Note: Both the custom header and the `/rich` overlay require Pi's interactive terminal TUI mode.
