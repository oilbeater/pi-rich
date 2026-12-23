# pi-rich

A Pi package that replaces Pi's startup header with a 24K gold **RICH** banner and adds a `/rich` command that triggers a dense falling-gold rain animation in the terminal TUI.

## Features

- **24K Gold Startup Header**: Automatically replaces Pi's default startup header with a 24-bit TrueColor metallic gold `RICH · GOLD EDITION` banner (auto-adapts to narrow terminals).
- **`/rich [seconds]` Command**: Opens a centered overlay right in the terminal with:
  - High-density falling 24K gold bars (`▐999▌`, `▐AU▌`, `▄███▄`, `▐$$$▌`), spinning coins (`$`, `¥`, `◉`, `●`), gems, and golden dust.
  - Animated metallic sheen sweeping across the central `RICH` emblem and borders.
  - Impact sparks, an accumulating gold pile at the bottom, and a live wealth counter.
  - Press **`Esc`** to exit (or pass an optional duration in seconds, e.g. `/rich 5`).
- **`/builtin-header` Command**: Restores Pi's built-in startup header anytime.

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

## Usage

After installing, start `pi` (or run `/reload` inside an active session):

- `/rich` — Start the 24K falling-gold animation (`Esc` to exit)
- `/rich 5` — Play the animation for 5 seconds and close automatically
- `/builtin-header` — Restore Pi's default startup header

> Note: Both the custom header and the `/rich` overlay require Pi's interactive terminal TUI mode.
