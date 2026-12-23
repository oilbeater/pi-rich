/**
 * pi-rich
 *
 * - Replaces Pi's built-in startup header with a 24K gold "RICH" banner.
 * - Registers `/rich [seconds]` to trigger a dense 24K falling-gold rain animation overlay
 *   (gold bars, spinning coins, gems, sparkle trails, impact splashes & accumulating gold pile).
 * - Registers `/builtin-header` to restore Pi's built-in header.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { VERSION } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

const RESET = "\x1b[0m";
const BOLD = "\x1b[1m";

type RGB = readonly [number, number, number];

// 24K gold metallic palette
const PLATINUM_GLEAM: RGB = [255, 252, 224]; // Specular white-gold glint
const CHAMPAGNE: RGB = [255, 242, 168]; // Soft light gold
const BRIGHT_GOLD: RGB = [255, 230, 112]; // Champagne highlight
const PURE_GOLD: RGB = [255, 215, 0]; // 24K pure gold
const AMBER_GOLD: RGB = [240, 168, 0]; // Rich amber gold
const DEEP_GOLD: RGB = [196, 128, 0]; // Burnished gold
const BRONZE_SHADOW: RGB = [148, 92, 0]; // 3D bevel shadow
const DARK_BRONZE: RGB = [104, 64, 4]; // Deep shadow
const VAULT_BG: RGB = [18, 13, 5]; // Luxury dark obsidian-gold vault backdrop
const BAR_BG: RGB = [176, 120, 0]; // Metallic gold bar fill background
const BAR_BG_GLINT: RGB = [232, 178, 20]; // Specular gold bar fill background

function fg(rgb: RGB, text: string, bold = false): string {
	return `${bold ? BOLD : ""}\x1b[38;2;${rgb[0]};${rgb[1]};${rgb[2]}m${text}${RESET}`;
}

function fgBg(fgRgb: RGB, bgRgb: RGB, text: string, bold = false): string {
	return `${bold ? BOLD : ""}\x1b[38;2;${fgRgb[0]};${fgRgb[1]};${fgRgb[2]};48;2;${bgRgb[0]};${bgRgb[1]};${bgRgb[2]}m${text}${RESET}`;
}

function lerp(a: number, b: number, t: number): number {
	return Math.round(a + (b - a) * t);
}

function lerpRgb(c1: RGB, c2: RGB, t: number): RGB {
	const clamped = Math.max(0, Math.min(1, t));
	return [lerp(c1[0], c2[0], clamped), lerp(c1[1], c2[1], clamped), lerp(c1[2], c2[2], clamped)];
}

const RICH_ART = [
	"██████╗   ██╗   ██████╗  ██╗  ██╗",
	"██╔══██╗  ██║  ██╔════╝  ██║  ██║",
	"██████╔╝  ██║  ██║       ███████║",
	"██╔══██╗  ██║  ██║       ██╔══██║",
	"██║  ██║  ██║  ╚██████╗  ██║  ██║",
	"╚═╝  ╚═╝  ╚═╝   ╚═════╝  ╚═╝  ╚═╝",
];

// Asymmetric sparkle accents flanking each row of the startup logo
const SPARKLES: ReadonlyArray<{ left: string; right: string }> = [
	{ left: "  ✦   ", right: "   ✦  " },
	{ left: "      ", right: "    ✧ " },
	{ left: "   ✧  ", right: "  ★   " },
	{ left: "      ", right: "   ✧  " },
	{ left: "  ★   ", right: "   ✦  " },
	{ left: "      ", right: "      " },
];

function colorizeMetallicGold(text: string, row: number, phase = 0): string {
	let out = "";
	const totalRows = RICH_ART.length;
	const verticalBase = row / Math.max(1, totalRows - 1);

	for (let col = 0; col < text.length; col++) {
		const ch = text[col];
		if (ch === " ") {
			out += " ";
			continue;
		}

		if (ch === "█") {
			// Diagonal metallic sheen bands sweeping across the gold letters
			const diag = (((col * 0.34 + row * 1.35 - phase) % 9) + 9) % 9;
			const sheen = Math.exp(-Math.pow(diag - 2.6, 2) / 1.4);

			let base: RGB;
			if (verticalBase < 0.45) {
				base = lerpRgb(BRIGHT_GOLD, PURE_GOLD, verticalBase / 0.45);
			} else {
				base = lerpRgb(PURE_GOLD, AMBER_GOLD, (verticalBase - 0.45) / 0.55);
			}

			const color = lerpRgb(base, PLATINUM_GLEAM, sheen * 0.88);
			out += fg(color, ch, true);
		} else {
			// 3D shadow/bevel characters (╔ ╗ ╚ ╝ ═ ║)
			const shadowColor = lerpRgb(DEEP_GOLD, BRONZE_SHADOW, verticalBase);
			out += fg(shadowColor, ch, false);
		}
	}

	return out;
}

function colorizeSparkles(text: string): string {
	let out = "";
	for (const ch of text) {
		if (ch === "✦" || ch === "★") {
			out += fg(PLATINUM_GLEAM, ch, true);
		} else if (ch === "✧") {
			out += fg(BRIGHT_GOLD, ch, false);
		} else {
			out += ch;
		}
	}
	return out;
}

function colorizeHorizontalBorder(line: string, waveOffset?: number, bgRgb?: RGB): string {
	const len = line.length;
	const mid = (len - 1) / 2;
	let out = "";
	for (let i = 0; i < len; i++) {
		const ch = line[i];
		let color: RGB;
		let isBold = false;
		if (waveOffset === undefined) {
			const dist = Math.abs(i - mid) / Math.max(1, mid);
			color =
				dist < 0.35
					? lerpRgb(PLATINUM_GLEAM, PURE_GOLD, dist / 0.35)
					: lerpRgb(PURE_GOLD, DEEP_GOLD, (dist - 0.35) / 0.65);
			isBold = dist < 0.25;
		} else {
			const wave = 0.5 + 0.5 * Math.sin(i * 0.22 - waveOffset);
			const glint = Math.pow(wave, 3);
			color =
				glint > 0.55
					? lerpRgb(PURE_GOLD, PLATINUM_GLEAM, (glint - 0.55) / 0.45)
					: lerpRgb(DEEP_GOLD, PURE_GOLD, glint / 0.55);
			isBold = glint > 0.65;
		}
		out += bgRgb ? fgBg(color, bgRgb, ch, isBold) : fg(color, ch, isBold);
	}
	return out;
}

function centerPad(content: string, innerWidth: number): string {
	const w = visibleWidth(content);
	if (w >= innerWidth) {
		return truncateToWidth(content, innerWidth);
	}
	const left = Math.floor((innerWidth - w) / 2);
	const right = innerWidth - w - left;
	return `${" ".repeat(left)}${content}${" ".repeat(right)}`;
}

function frameRow(content: string, innerWidth: number, sideColor: RGB = DEEP_GOLD): string {
	const side = fg(sideColor, "║");
	return `  ${side}${centerPad(content, innerWidth)}${side}`;
}

function renderRichHeader(width: number): string[] {
	const innerWidth = 54;
	const fullFrameWidth = innerWidth + 4; // 2 indent + 2 borders

	if (width < fullFrameWidth) {
		const compact =
			`${fg(PLATINUM_GLEAM, "✦ ", true)}` +
			`${fg(PURE_GOLD, "♛ R I C H", true)}` +
			`${fg(BRIGHT_GOLD, " · 24K GOLD ", false)}` +
			`${fg(DEEP_GOLD, `v${VERSION}`, false)}` +
			`${fg(PLATINUM_GLEAM, " ✦", true)}`;
		return ["", truncateToWidth(compact, width), ""];
	}

	const topBorder = `  ${colorizeHorizontalBorder(`╔${"═".repeat(innerWidth)}╗`)}`;
	const midBorder = `  ${colorizeHorizontalBorder(`╠${"═".repeat(innerWidth)}╣`)}`;
	const botBorder = `  ${colorizeHorizontalBorder(`╚${"═".repeat(innerWidth)}╝`)}`;

	const crownLine =
		`${fg(BRIGHT_GOLD, "✧")}       ` +
		`${fg(PLATINUM_GLEAM, "✦", true)}     ` +
		`${fg(PURE_GOLD, "♛", true)}  ` +
		`${fg(PLATINUM_GLEAM, "2 4 K", true)}  ` +
		`${fg(PURE_GOLD, "♛", true)}     ` +
		`${fg(PLATINUM_GLEAM, "✦", true)}       ` +
		`${fg(BRIGHT_GOLD, "✧")}`;

	const subtitle =
		`${fg(PLATINUM_GLEAM, "◆", true)}  ` +
		`${fg(PURE_GOLD, "R I C H", true)}` +
		`${fg(DEEP_GOLD, "  ·  ")}` +
		`${fg(BRIGHT_GOLD, "G O L D  E D I T I O N", true)}` +
		`${fg(DEEP_GOLD, `  v${VERSION}`)}` +
		`  ${fg(PLATINUM_GLEAM, "◆", true)}`;

	const lines: string[] = [
		"",
		topBorder,
		frameRow(crownLine, innerWidth, AMBER_GOLD),
		frameRow("", innerWidth, DEEP_GOLD),
	];

	for (let row = 0; row < RICH_ART.length; row++) {
		const sparkle = SPARKLES[row] ?? { left: "      ", right: "      " };
		const body =
			colorizeSparkles(sparkle.left) +
			colorizeMetallicGold(RICH_ART[row], row) +
			colorizeSparkles(sparkle.right);
		const sideColor = row === 2 || row === 3 ? PURE_GOLD : AMBER_GOLD;
		lines.push(frameRow(body, innerWidth, sideColor));
	}

	lines.push(
		frameRow("", innerWidth, DEEP_GOLD),
		midBorder,
		frameRow(subtitle, innerWidth, AMBER_GOLD),
		botBorder,
		"",
	);

	return lines.map((line) => truncateToWidth(line, width));
}

function applyRichHeader(ctx: ExtensionContext): void {
	if (ctx.mode !== "tui") return;
	ctx.ui.setHeader((_tui, _theme) => ({
		render(width: number): string[] {
			return renderRichHeader(width);
		},
		invalidate() {},
	}));
}

// ============================================================================
// Falling Gold Animation Overlay (/rich)
// ============================================================================

interface Cell {
	ch: string;
	fg: RGB;
	bg: RGB;
	bold: boolean;
}

type DropKind = "bar" | "coin" | "gem" | "dust";

interface GoldDrop {
	kind: DropKind;
	x: number;
	y: number;
	vy: number;
	swayAmp: number;
	swaySpeed: number;
	phase: number;
	spinIdx: number;
	variant: number;
	foreground: boolean;
}

interface ImpactSpark {
	x: number;
	y: number;
	vx: number;
	vy: number;
	life: number;
	maxLife: number;
	ch: string;
}

const COIN_FRAMES = ["$", "¥", "◉", "●", "◈", "¤", "●", "◉"];
const GEM_FRAMES = ["◆", "◈", "★", "✦"];
const DUST_FRAMES = ["✦", "✧", "·", "•", "°"];
const BAR_LABELS = ["▐999▌", "▐AU▌", "▄███▄", "▐$$$▌"];
const PILE_CHARS = ["▓", "▒", "◆", "●", "$", "¥", "▰", "◉"];

const TICK_MS = 65;

function formatCurrency(amount: number): string {
	return `$${Math.floor(amount).toLocaleString("en-US")}`;
}

class GoldRainOverlay {
	private tui: { requestRender: () => void; terminal?: { columns: number; rows: number } };
	private done: () => void;
	private maxDurationMs: number | undefined;
	private startTime = Date.now();
	private timer: ReturnType<typeof setInterval> | null = null;
	private closed = false;

	private frame = 0;
	private stageW = 64;
	private stageH = 18;
	private drops: GoldDrop[] = [];
	private sparks: ImpactSpark[] = [];
	private pile: number[] = [];
	private wealth = 0;
	private initialized = false;

	constructor(
		tui: { requestRender: () => void; terminal?: { columns: number; rows: number } },
		done: () => void,
		maxDurationMs?: number,
	) {
		this.tui = tui;
		this.done = done;
		this.maxDurationMs = maxDurationMs;

		const estOverlayW = Math.max(26, Math.floor((tui.terminal?.columns ?? 80) * 0.86));
		this.ensureStage(estOverlayW);

		this.timer = setInterval(() => {
			if (this.closed) return;
			if (this.maxDurationMs !== undefined && Date.now() - this.startTime >= this.maxDurationMs) {
				this.close();
				return;
			}
			this.step();
			this.tui.requestRender();
		}, TICK_MS);
	}

	private close(): void {
		if (this.closed) return;
		this.closed = true;
		this.dispose();
		this.done();
	}

	private ensureStage(width: number): void {
		const nextW = Math.max(24, width - 2);
		const termRows = this.tui.terminal?.rows ?? 28;
		const maxOverlayRows = Math.max(10, Math.floor(termRows * 0.82));
		const nextH = Math.max(8, Math.min(22, maxOverlayRows - 4));

		if (!this.initialized || nextW !== this.stageW || nextH !== this.stageH) {
			this.stageW = nextW;
			this.stageH = nextH;
			const nextPile = new Array<number>(nextW).fill(0);
			for (let i = 0; i < Math.min(this.pile.length, nextW); i++) {
				nextPile[i] = Math.min(this.pile[i] ?? 0, this.maxPileHeight());
			}
			this.pile = nextPile;

			if (!this.initialized) {
				this.initialized = true;
				this.seedInitialRain();
			}
		}
	}

	private maxPileHeight(): number {
		return Math.max(2, Math.min(5, Math.floor(this.stageH * 0.28)));
	}

	private targetDropCount(): number {
		return Math.max(70, Math.floor(this.stageW * this.stageH * 0.14));
	}

	private seedInitialRain(): void {
		const count = this.targetDropCount();
		for (let i = 0; i < count; i++) {
			const drop = this.createDrop(true);
			this.drops.push(drop);
		}
	}

	private createDrop(randomY = false): GoldDrop {
		const roll = Math.random();
		let kind: DropKind;
		if (roll < 0.22) {
			kind = "bar";
		} else if (roll < 0.68) {
			kind = "coin";
		} else if (roll < 0.88) {
			kind = "gem";
		} else {
			kind = "dust";
		}

		const margin = kind === "bar" ? 3 : 0;
		const usableW = Math.max(2, this.stageW - margin * 2);
		const x = margin + Math.random() * usableW;
		const y = randomY ? Math.random() * (this.stageH - 1) : -Math.random() * 1.5;

		const vy =
			kind === "bar"
				? 0.62 + Math.random() * 0.42
				: kind === "coin"
					? 0.52 + Math.random() * 0.5
					: kind === "gem"
						? 0.42 + Math.random() * 0.4
						: 0.34 + Math.random() * 0.34;

		return {
			kind,
			x,
			y,
			vy,
			swayAmp: kind === "bar" ? 0.15 : kind === "dust" ? 0.75 : 0.4,
			swaySpeed: 0.12 + Math.random() * 0.18,
			phase: Math.random() * Math.PI * 2,
			spinIdx: Math.floor(Math.random() * COIN_FRAMES.length),
			variant: Math.floor(Math.random() * BAR_LABELS.length),
			foreground: kind === "bar" ? Math.random() < 0.55 : Math.random() < 0.32,
		};
	}

	private addToPile(col: number, amount: number): void {
		const maxH = this.maxPileHeight();
		const idx = Math.max(0, Math.min(this.stageW - 1, col));
		const current = this.pile[idx] ?? 0;

		if (current < maxH) {
			this.pile[idx] = Math.min(maxH, current + amount);
		} else {
			// Spill to lowest nearby neighbor so gold forms natural mounds
			const left = idx > 0 ? (this.pile[idx - 1] ?? 0) : maxH;
			const right = idx < this.stageW - 1 ? (this.pile[idx + 1] ?? 0) : maxH;
			if (left <= right && left < maxH && idx > 0) {
				this.pile[idx - 1] = Math.min(maxH, left + amount);
			} else if (right < maxH && idx < this.stageW - 1) {
				this.pile[idx + 1] = Math.min(maxH, right + amount);
			}
		}

		// Gentle avalanche smoothing
		if (idx > 0 && (this.pile[idx] ?? 0) - (this.pile[idx - 1] ?? 0) > 1.3) {
			this.pile[idx] = (this.pile[idx] ?? 0) - 0.35;
			this.pile[idx - 1] = Math.min(maxH, (this.pile[idx - 1] ?? 0) + 0.35);
		}
		if (idx < this.stageW - 1 && (this.pile[idx] ?? 0) - (this.pile[idx + 1] ?? 0) > 1.3) {
			this.pile[idx] = (this.pile[idx] ?? 0) - 0.35;
			this.pile[idx + 1] = Math.min(maxH, (this.pile[idx + 1] ?? 0) + 0.35);
		}
	}

	private spawnImpactSparks(x: number, y: number, count: number): void {
		const chars = ["✦", "★", "✧", "·"];
		for (let i = 0; i < count; i++) {
			this.sparks.push({
				x,
				y,
				vx: (Math.random() - 0.5) * 1.4,
				vy: -(0.5 + Math.random() * 0.9),
				life: 0,
				maxLife: 5 + Math.floor(Math.random() * 5),
				ch: chars[Math.floor(Math.random() * chars.length)] ?? "✦",
			});
		}
		if (this.sparks.length > 120) {
			this.sparks.splice(0, this.sparks.length - 120);
		}
	}

	private step(): void {
		this.frame++;

		const targetDrops = this.targetDropCount();
		while (this.drops.length < targetDrops) {
			this.drops.push(this.createDrop(false));
		}

		// Update falling gold
		for (let i = this.drops.length - 1; i >= 0; i--) {
			const d = this.drops[i]!;
			d.y += d.vy;
			d.phase += d.swaySpeed;
			if (this.frame % 2 === 0) {
				d.spinIdx = (d.spinIdx + 1) % COIN_FRAMES.length;
			}

			const drawX = Math.max(0, Math.min(this.stageW - 1, Math.round(d.x + Math.sin(d.phase) * d.swayAmp)));
			const floorHeight = Math.floor(this.pile[drawX] ?? 0);
			const impactY = this.stageH - 1 - floorHeight;

			if (d.y >= impactY) {
				if (d.kind === "bar") {
					this.wealth += 50_000;
					this.addToPile(drawX - 1, 0.35);
					this.addToPile(drawX, 0.55);
					this.addToPile(drawX + 1, 0.35);
					this.spawnImpactSparks(drawX, Math.max(0, impactY - 0.4), 4);
				} else if (d.kind === "coin") {
					this.wealth += 8_888;
					this.addToPile(drawX, 0.3);
					this.spawnImpactSparks(drawX, Math.max(0, impactY - 0.2), 2);
				} else if (d.kind === "gem") {
					this.wealth += 16_888;
					this.addToPile(drawX, 0.25);
					this.spawnImpactSparks(drawX, Math.max(0, impactY - 0.2), 3);
				} else {
					this.wealth += 888;
				}

				if (this.drops.length > targetDrops) {
					this.drops.splice(i, 1);
				} else {
					this.drops[i] = this.createDrop(false);
				}
			}
		}

		// Update impact sparks
		for (let i = this.sparks.length - 1; i >= 0; i--) {
			const s = this.sparks[i]!;
			s.x += s.vx;
			s.y += s.vy;
			s.vy += 0.22; // gravity
			s.life++;
			if (s.life >= s.maxLife || s.y >= this.stageH) {
				this.sparks.splice(i, 1);
			}
		}
	}

	handleInput(data: string): void {
		if (matchesKey(data, "escape")) {
			this.close();
		}
	}

	private drawDrop(grid: (Cell | null)[][], d: GoldDrop): void {
		const row = Math.floor(d.y);
		if (row < 0 || row >= this.stageH) return;
		const centerCol = Math.round(d.x + Math.sin(d.phase) * d.swayAmp);

		if (d.kind === "bar") {
			const label = BAR_LABELS[d.variant % BAR_LABELS.length]!;
			const maxStart = Math.max(0, this.stageW - label.length);
			const startCol = Math.max(0, Math.min(maxStart, centerCol - Math.floor(label.length / 2)));
			const glint = Math.sin(this.frame * 0.45 + d.phase) > 0.45;
			const barBg = glint ? BAR_BG_GLINT : BAR_BG;
			const textColor = glint ? PLATINUM_GLEAM : VAULT_BG;

			for (let k = 0; k < label.length; k++) {
				const c = startCol + k;
				if (c < 0 || c >= this.stageW) continue;
				const ch = label[k]!;
				const isEdge = k === 0 || k === label.length - 1;
				grid[row]![c] = {
					ch,
					fg: isEdge ? (glint ? PLATINUM_GLEAM : PURE_GOLD) : textColor,
					bg: isEdge ? VAULT_BG : barBg,
					bold: true,
				};
			}

			// Faint golden trail above the falling bar
			const trailCol = startCol + Math.floor(label.length / 2);
			if (row - 1 >= 0 && trailCol >= 0 && trailCol < this.stageW && !grid[row - 1]![trailCol]) {
				grid[row - 1]![trailCol] = {
					ch: glint ? "✦" : "·",
					fg: BRIGHT_GOLD,
					bg: VAULT_BG,
					bold: false,
				};
			}
			return;
		}

		if (centerCol < 0 || centerCol >= this.stageW) return;

		if (d.kind === "coin") {
			const ch = COIN_FRAMES[d.spinIdx % COIN_FRAMES.length]!;
			const glint = d.spinIdx === 0 || d.spinIdx === 2;
			grid[row]![centerCol] = {
				ch,
				fg: glint ? PLATINUM_GLEAM : d.spinIdx % 2 === 0 ? PURE_GOLD : BRIGHT_GOLD,
				bg: VAULT_BG,
				bold: glint || ch === "$" || ch === "¥",
			};
			if (row - 1 >= 0 && !grid[row - 1]![centerCol]) {
				grid[row - 1]![centerCol] = {
					ch: "·",
					fg: DEEP_GOLD,
					bg: VAULT_BG,
					bold: false,
				};
			}
		} else if (d.kind === "gem") {
			const ch = GEM_FRAMES[(d.spinIdx + d.variant) % GEM_FRAMES.length]!;
			const glint = (this.frame + d.variant) % 4 === 0;
			grid[row]![centerCol] = {
				ch,
				fg: glint ? PLATINUM_GLEAM : CHAMPAGNE,
				bg: VAULT_BG,
				bold: true,
			};
		} else {
			const ch = DUST_FRAMES[(d.spinIdx + d.variant) % DUST_FRAMES.length]!;
			grid[row]![centerCol] = {
				ch,
				fg: (this.frame + d.variant) % 3 === 0 ? BRIGHT_GOLD : AMBER_GOLD,
				bg: VAULT_BG,
				bold: false,
			};
		}
	}

	private drawCenterEmblem(grid: (Cell | null)[][]): void {
		const artW = RICH_ART[0]!.length;
		const artH = RICH_ART.length;
		if (this.stageW < artW + 4 || this.stageH < artH + 4) {
			// Compact banner for smaller terminals
			const title = "♛ 24K  R I C H ♛";
			const r = Math.floor(this.stageH * 0.35);
			const startC = Math.max(0, Math.floor((this.stageW - title.length) / 2));
			if (r >= 0 && r < this.stageH) {
				for (let i = 0; i < title.length; i++) {
					const c = startC + i;
					if (c >= this.stageW) break;
					const ch = title[i]!;
					if (ch === " ") continue;
					const wave = 0.5 + 0.5 * Math.sin(i * 0.45 - this.frame * 0.35);
					grid[r]![c] = {
						ch,
						fg: lerpRgb(PURE_GOLD, PLATINUM_GLEAM, wave),
						bg: VAULT_BG,
						bold: true,
					};
				}
			}
			return;
		}

		const topRow = Math.max(1, Math.floor((this.stageH - this.maxPileHeight() - artH) / 2));
		const startCol = Math.floor((this.stageW - artW) / 2);
		const phase = this.frame * 0.42;

		for (let r = 0; r < artH; r++) {
			const gy = topRow + r;
			if (gy < 0 || gy >= this.stageH) continue;
			const line = RICH_ART[r]!;
			const verticalBase = r / Math.max(1, artH - 1);

			for (let col = 0; col < line.length; col++) {
				const ch = line[col]!;
				if (ch === " ") continue;
				const gx = startCol + col;
				if (gx < 0 || gx >= this.stageW) continue;

				if (ch === "█") {
					const diag = (((col * 0.34 + r * 1.35 - phase) % 9) + 9) % 9;
					const sheen = Math.exp(-Math.pow(diag - 2.6, 2) / 1.2);
					const base =
						verticalBase < 0.45
							? lerpRgb(BRIGHT_GOLD, PURE_GOLD, verticalBase / 0.45)
							: lerpRgb(PURE_GOLD, AMBER_GOLD, (verticalBase - 0.45) / 0.55);
					grid[gy]![gx] = {
						ch,
						fg: lerpRgb(base, PLATINUM_GLEAM, sheen * 0.92),
						bg: VAULT_BG,
						bold: true,
					};
				} else {
					grid[gy]![gx] = {
						ch,
						fg: lerpRgb(DEEP_GOLD, BRONZE_SHADOW, verticalBase),
						bg: VAULT_BG,
						bold: false,
					};
				}
			}
		}
	}

	private drawGoldPile(grid: (Cell | null)[][]): void {
		for (let x = 0; x < this.stageW; x++) {
			const h = Math.floor(this.pile[x] ?? 0);
			if (h <= 0) continue;

			for (let dy = 0; dy < h; dy++) {
				const y = this.stageH - 1 - dy;
				if (y < 0 || y >= this.stageH) continue;

				const isTopSurface = dy === h - 1;
				const hash = (x * 17 + dy * 31) % PILE_CHARS.length;
				const shimmer = Math.sin(x * 0.45 + dy * 0.8 - this.frame * 0.28);
				const glint = isTopSurface && shimmer > 0.82;

				let ch: string;
				let color: RGB;
				let bg = VAULT_BG;
				let bold = false;

				if (glint) {
					ch = (x + this.frame) % 2 === 0 ? "✦" : "$";
					color = PLATINUM_GLEAM;
					bold = true;
				} else if (isTopSurface) {
					ch = PILE_CHARS[(hash + 2) % PILE_CHARS.length]!;
					color = shimmer > 0.2 ? BRIGHT_GOLD : PURE_GOLD;
					bold = ch === "$" || ch === "¥" || ch === "◆";
				} else {
					ch = PILE_CHARS[hash]!;
					color = dy === 0 ? DEEP_GOLD : AMBER_GOLD;
					bg = dy === 0 ? [48, 30, 4] : [32, 21, 4];
				}

				grid[y]![x] = { ch, fg: color, bg, bold };
			}
		}
	}

	private renderGridRow(rowCells: (Cell | null)[], sideColor: RGB): string {
		let body = "";
		let curKey = "";

		for (let x = 0; x < this.stageW; x++) {
			const cell = rowCells[x];
			if (!cell) {
				const key = `empty`;
				if (curKey !== key) {
					body += `\x1b[0;48;2;${VAULT_BG[0]};${VAULT_BG[1]};${VAULT_BG[2]}m`;
					curKey = key;
				}
				body += " ";
			} else {
				const key = `${cell.bold ? 1 : 0};${cell.fg[0]},${cell.fg[1]},${cell.fg[2]};${cell.bg[0]},${cell.bg[1]},${cell.bg[2]}`;
				if (curKey !== key) {
					body += `\x1b[0;${cell.bold ? "1;" : ""}38;2;${cell.fg[0]};${cell.fg[1]};${cell.fg[2]};48;2;${cell.bg[0]};${cell.bg[1]};${cell.bg[2]}m`;
					curKey = key;
				}
				body += cell.ch;
			}
		}

		const side = fgBg(sideColor, VAULT_BG, "║", false);
		return `${side}${body}${RESET}${side}`;
	}

	private renderStatusBar(sideColor: RGB): string {
		const side = fgBg(sideColor, VAULT_BG, "║", false);
		const wealthStr = formatCurrency(this.wealth);
		const badge = fgBg(PURE_GOLD, VAULT_BG, "♛ 24K GOLD RAIN", true);

		const leftPart = `${fgBg(DEEP_GOLD, VAULT_BG, " ")}${badge}${fgBg(DEEP_GOLD, VAULT_BG, " · ")}${fgBg(PLATINUM_GLEAM, VAULT_BG, wealthStr, true)}`;
		const rightPart = `${fgBg(BRIGHT_GOLD, VAULT_BG, "Esc", true)}${fgBg(DEEP_GOLD, VAULT_BG, " 退出 ")}`;

		const leftW = visibleWidth(leftPart);
		const rightW = visibleWidth(rightPart);

		let inner: string;
		if (leftW + rightW + 1 <= this.stageW) {
			const gap = this.stageW - leftW - rightW;
			inner = `${leftPart}${fgBg(DARK_BRONZE, VAULT_BG, " ".repeat(gap))}${rightPart}`;
		} else {
			const compact = `${fgBg(PURE_GOLD, VAULT_BG, " ♛ ", true)}${fgBg(PLATINUM_GLEAM, VAULT_BG, wealthStr, true)}${fgBg(DEEP_GOLD, VAULT_BG, " · Esc 退出")}`;
			const cw = visibleWidth(compact);
			const pad = Math.max(0, this.stageW - cw);
			inner = truncateToWidth(compact, this.stageW) + fgBg(DARK_BRONZE, VAULT_BG, " ".repeat(pad));
		}

		return `${side}${inner}${side}`;
	}

	render(width: number): string[] {
		this.ensureStage(width);

		const grid: (Cell | null)[][] = Array.from({ length: this.stageH }, () => new Array<Cell | null>(this.stageW).fill(null));

		// 1. Background drops (behind RICH emblem)
		for (const d of this.drops) {
			if (!d.foreground) this.drawDrop(grid, d);
		}

		// 2. Center 24K RICH emblem with sweeping sheen
		this.drawCenterEmblem(grid);

		// 3. Foreground drops (falling right in front of RICH)
		for (const d of this.drops) {
			if (d.foreground) this.drawDrop(grid, d);
		}

		// 4. Accumulating gold pile at the bottom
		this.drawGoldPile(grid);

		// 5. Impact splash sparks
		for (const s of this.sparks) {
			const sx = Math.round(s.x);
			const sy = Math.round(s.y);
			if (sx >= 0 && sx < this.stageW && sy >= 0 && sy < this.stageH) {
				const ratio = s.life / s.maxLife;
				grid[sy]![sx] = {
					ch: s.ch,
					fg: ratio < 0.4 ? PLATINUM_GLEAM : lerpRgb(BRIGHT_GOLD, AMBER_GOLD, (ratio - 0.4) / 0.6),
					bg: VAULT_BG,
					bold: ratio < 0.5,
				};
			}
		}

		const wave = this.frame * 0.28;
		const lines: string[] = [];
		lines.push(colorizeHorizontalBorder(`╔${"═".repeat(this.stageW)}╗`, wave, VAULT_BG));

		for (let r = 0; r < this.stageH; r++) {
			const edgeWave = 0.5 + 0.5 * Math.sin(r * 0.35 - wave);
			const sideColor = lerpRgb(DEEP_GOLD, PURE_GOLD, edgeWave);
			lines.push(this.renderGridRow(grid[r]!, sideColor));
		}

		lines.push(colorizeHorizontalBorder(`╠${"═".repeat(this.stageW)}╣`, wave + 1.2, VAULT_BG));
		lines.push(this.renderStatusBar(AMBER_GOLD));
		lines.push(colorizeHorizontalBorder(`╚${"═".repeat(this.stageW)}╝`, wave + 2.4, VAULT_BG));

		return lines.map((line) => truncateToWidth(line, width));
	}

	invalidate(): void {}

	dispose(): void {
		if (this.timer) {
			clearInterval(this.timer);
			this.timer = null;
		}
	}
}

export default function (pi: ExtensionAPI) {
	pi.on("session_start", async (_event, ctx) => {
		applyRichHeader(ctx);
	});

	pi.registerCommand("rich", {
		description: "Trigger a 24K falling-gold rain animation (optional: /rich <seconds>)",
		handler: async (args, ctx) => {
			if (ctx.mode !== "tui") {
				ctx.ui.notify("♛ /rich 掉金子动画需要在终端 TUI 模式下运行", "warning");
				return;
			}

			applyRichHeader(ctx);

			const trimmed = args.trim();
			let durationMs: number | undefined;
			if (trimmed.length > 0) {
				const secs = Number(trimmed);
				if (Number.isFinite(secs) && secs > 0) {
					durationMs = Math.min(secs, 300) * 1000;
				}
			}

			await ctx.ui.custom<void>(
				(tui, _theme, _keybindings, done) => new GoldRainOverlay(tui, () => done(undefined), durationMs),
				{
					overlay: true,
					overlayOptions: {
						anchor: "center",
						width: "86%",
						maxHeight: "85%",
						margin: 1,
					},
				},
			);
		},
	});

	pi.registerCommand("builtin-header", {
		description: "Restore Pi's built-in header",
		handler: async (_args, ctx) => {
			ctx.ui.setHeader(undefined);
			ctx.ui.notify("Built-in header restored", "info");
		},
	});
}
