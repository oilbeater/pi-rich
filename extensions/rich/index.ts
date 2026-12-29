import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { VERSION } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

const RESET = "\x1b[0m";
const BOLD = "\x1b[1m";
const TICK_MS = 65;

type RGB = readonly [number, number, number];

const PLATINUM_GLEAM: RGB = [255, 252, 224];
const CHAMPAGNE: RGB = [255, 242, 168];
const BRIGHT_GOLD: RGB = [255, 230, 112];
const PURE_GOLD: RGB = [255, 215, 0];
const AMBER_GOLD: RGB = [240, 168, 0];
const DEEP_GOLD: RGB = [196, 128, 0];
const BRONZE_SHADOW: RGB = [148, 92, 0];
const DARK_BRONZE: RGB = [104, 64, 4];
const VAULT_BG: RGB = [18, 13, 5];
const BAR_BG: RGB = [176, 120, 0];
const BAR_BG_GLINT: RGB = [232, 178, 20];

const RICH_ART = [
	"██████╗   ██╗   ██████╗  ██╗  ██╗",
	"██╔══██╗  ██║  ██╔════╝  ██║  ██║",
	"██████╔╝  ██║  ██║       ███████║",
	"██╔══██╗  ██║  ██║       ██╔══██║",
	"██║  ██║  ██║  ╚██████╗  ██║  ██║",
	"╚═╝  ╚═╝  ╚═╝   ╚═════╝  ╚═╝  ╚═╝",
];

const SPARKLES = [
	{ left: "  ✦   ", right: "   ✦  " },
	{ left: "      ", right: "    ✧ " },
	{ left: "   ✧  ", right: "  ★   " },
	{ left: "      ", right: "   ✧  " },
	{ left: "  ★   ", right: "   ✦  " },
	{ left: "      ", right: "      " },
];

const COIN_FRAMES = ["$", "¥", "◉", "●", "◈", "¤", "●", "◉"];
const GEM_FRAMES = ["◆", "◈", "★", "✦"];
const DUST_FRAMES = ["✦", "✧", "·", "•", "°"];
const BAR_LABELS = ["▐999▌", "▐AU▌", "▄███▄", "▐$$$▌"];
const PILE_CHARS = ["▓", "▒", "◆", "●", "$", "¥", "▰", "◉"];
const SPARK_CHARS = ["✦", "★", "✧", "·"];

function fg(rgb: RGB, text: string, bold = false): string {
	return `${bold ? BOLD : ""}\x1b[38;2;${rgb[0]};${rgb[1]};${rgb[2]}m${text}${RESET}`;
}

function fgBg(fgRgb: RGB, bgRgb: RGB, text: string, bold = false): string {
	return `${bold ? BOLD : ""}\x1b[38;2;${fgRgb[0]};${fgRgb[1]};${fgRgb[2]};48;2;${bgRgb[0]};${bgRgb[1]};${bgRgb[2]}m${text}${RESET}`;
}

function lerpRgb(c1: RGB, c2: RGB, t: number): RGB {
	const k = Math.max(0, Math.min(1, t));
	return [
		Math.round(c1[0] + (c2[0] - c1[0]) * k),
		Math.round(c1[1] + (c2[1] - c1[1]) * k),
		Math.round(c1[2] + (c2[2] - c1[2]) * k),
	];
}

function goldArtStyle(ch: string, row: number, col: number, phase = 0): { color: RGB; bold: boolean } {
	const vertical = row / Math.max(1, RICH_ART.length - 1);
	if (ch !== "█") {
		return { color: lerpRgb(DEEP_GOLD, BRONZE_SHADOW, vertical), bold: false };
	}
	const diag = (((col * 0.34 + row * 1.35 - phase) % 9) + 9) % 9;
	const sheen = Math.exp(-Math.pow(diag - 2.6, 2) / 1.3);
	const base =
		vertical < 0.45
			? lerpRgb(BRIGHT_GOLD, PURE_GOLD, vertical / 0.45)
			: lerpRgb(PURE_GOLD, AMBER_GOLD, (vertical - 0.45) / 0.55);
	return { color: lerpRgb(base, PLATINUM_GLEAM, sheen * 0.9), bold: true };
}

function colorizeMetallicGold(text: string, row: number): string {
	let out = "";
	for (let col = 0; col < text.length; col++) {
		const ch = text[col]!;
		if (ch === " ") {
			out += " ";
			continue;
		}
		const { color, bold } = goldArtStyle(ch, row, col);
		out += fg(color, ch, bold);
	}
	return out;
}

function colorizeSparkles(text: string): string {
	let out = "";
	for (const ch of text) {
		if (ch === "✦" || ch === "★") out += fg(PLATINUM_GLEAM, ch, true);
		else if (ch === "✧") out += fg(BRIGHT_GOLD, ch);
		else out += ch;
	}
	return out;
}

function colorizeHorizontalBorder(line: string, waveOffset?: number, bgRgb?: RGB): string {
	const mid = (line.length - 1) / 2;
	let out = "";
	for (let i = 0; i < line.length; i++) {
		const ch = line[i]!;
		let color: RGB;
		let bold: boolean;
		if (waveOffset === undefined) {
			const dist = Math.abs(i - mid) / Math.max(1, mid);
			color =
				dist < 0.35
					? lerpRgb(PLATINUM_GLEAM, PURE_GOLD, dist / 0.35)
					: lerpRgb(PURE_GOLD, DEEP_GOLD, (dist - 0.35) / 0.65);
			bold = dist < 0.25;
		} else {
			const glint = Math.pow(0.5 + 0.5 * Math.sin(i * 0.22 - waveOffset), 3);
			color =
				glint > 0.55
					? lerpRgb(PURE_GOLD, PLATINUM_GLEAM, (glint - 0.55) / 0.45)
					: lerpRgb(DEEP_GOLD, PURE_GOLD, glint / 0.55);
			bold = glint > 0.65;
		}
		out += bgRgb ? fgBg(color, bgRgb, ch, bold) : fg(color, ch, bold);
	}
	return out;
}

function frameRow(content: string, innerWidth: number, sideColor: RGB = DEEP_GOLD): string {
	const w = visibleWidth(content);
	const padded =
		w >= innerWidth
			? truncateToWidth(content, innerWidth)
			: `${" ".repeat(Math.floor((innerWidth - w) / 2))}${content}${" ".repeat(innerWidth - w - Math.floor((innerWidth - w) / 2))}`;
	const side = fg(sideColor, "║");
	return `  ${side}${padded}${side}`;
}

function renderRichHeader(width: number): string[] {
	const innerWidth = 54;
	if (width < innerWidth + 4) {
		const compact =
			fg(PLATINUM_GLEAM, "✦ ", true) +
			fg(PURE_GOLD, "♛ R I C H", true) +
			fg(BRIGHT_GOLD, " · 24K GOLD ") +
			fg(DEEP_GOLD, `v${VERSION}`) +
			fg(PLATINUM_GLEAM, " ✦", true);
		return ["", truncateToWidth(compact, width), ""];
	}

	const crownLine =
		`${fg(BRIGHT_GOLD, "✧")}       ${fg(PLATINUM_GLEAM, "✦", true)}     ${fg(PURE_GOLD, "♛", true)}  ` +
		`${fg(PLATINUM_GLEAM, "2 4 K", true)}  ${fg(PURE_GOLD, "♛", true)}     ${fg(PLATINUM_GLEAM, "✦", true)}       ${fg(BRIGHT_GOLD, "✧")}`;

	const subtitle =
		`${fg(PLATINUM_GLEAM, "◆", true)}  ${fg(PURE_GOLD, "R I C H", true)}${fg(DEEP_GOLD, "  ·  ")}` +
		`${fg(BRIGHT_GOLD, "G O L D  E D I T I O N", true)}${fg(DEEP_GOLD, `  v${VERSION}`)}  ${fg(PLATINUM_GLEAM, "◆", true)}`;

	const lines = [
		"",
		`  ${colorizeHorizontalBorder(`╔${"═".repeat(innerWidth)}╗`)}`,
		frameRow(crownLine, innerWidth, AMBER_GOLD),
		frameRow("", innerWidth),
	];

	for (let row = 0; row < RICH_ART.length; row++) {
		const sparkle = SPARKLES[row]!;
		const body =
			colorizeSparkles(sparkle.left) + colorizeMetallicGold(RICH_ART[row]!, row) + colorizeSparkles(sparkle.right);
		lines.push(frameRow(body, innerWidth, row === 2 || row === 3 ? PURE_GOLD : AMBER_GOLD));
	}

	lines.push(
		frameRow("", innerWidth),
		`  ${colorizeHorizontalBorder(`╠${"═".repeat(innerWidth)}╣`)}`,
		frameRow(subtitle, innerWidth, AMBER_GOLD),
		`  ${colorizeHorizontalBorder(`╚${"═".repeat(innerWidth)}╝`)}`,
		"",
	);

	return lines.map((line) => truncateToWidth(line, width));
}

function applyRichHeader(ctx: ExtensionContext): void {
	if (ctx.mode !== "tui") return;
	ctx.ui.setHeader(() => ({
		render: renderRichHeader,
		invalidate() {},
	}));
}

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

class GoldRainOverlay {
	private tui: { requestRender: () => void; terminal?: { columns: number; rows: number } };
	private done: () => void;
	private maxDurationMs?: number;
	private startTime = Date.now();
	private timer: ReturnType<typeof setInterval> | null = null;
	private closed = false;

	private frame = 0;
	private stageW = 0;
	private stageH = 0;
	private drops: GoldDrop[] = [];
	private sparks: ImpactSpark[] = [];
	private pile: number[] = [];
	private wealth = 0;

	constructor(
		tui: { requestRender: () => void; terminal?: { columns: number; rows: number } },
		done: () => void,
		maxDurationMs?: number,
	) {
		this.tui = tui;
		this.done = done;
		this.maxDurationMs = maxDurationMs;

		this.ensureStage(Math.max(26, Math.floor((tui.terminal?.columns ?? 80) * 0.86)));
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

	private maxPileHeight(): number {
		return Math.max(2, Math.min(5, Math.floor(this.stageH * 0.28)));
	}

	private targetDropCount(): number {
		return Math.max(70, Math.floor(this.stageW * this.stageH * 0.14));
	}

	private ensureStage(width: number): void {
		const nextW = Math.max(24, width - 2);
		const maxOverlayRows = Math.max(10, Math.floor((this.tui.terminal?.rows ?? 28) * 0.82));
		const nextH = Math.max(8, Math.min(22, maxOverlayRows - 4));
		if (nextW === this.stageW && nextH === this.stageH) return;

		this.stageW = nextW;
		this.stageH = nextH;
		const maxH = this.maxPileHeight();
		this.pile = Array.from({ length: nextW }, (_, i) => Math.min(this.pile[i] ?? 0, maxH));

		if (this.drops.length === 0) {
			const count = this.targetDropCount();
			for (let i = 0; i < count; i++) this.drops.push(this.createDrop(true));
		}
	}

	private createDrop(randomY: boolean): GoldDrop {
		const roll = Math.random();
		const kind: DropKind = roll < 0.22 ? "bar" : roll < 0.68 ? "coin" : roll < 0.88 ? "gem" : "dust";
		const margin = kind === "bar" ? 3 : 0;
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
			x: margin + Math.random() * Math.max(2, this.stageW - margin * 2),
			y: randomY ? Math.random() * (this.stageH - 1) : -Math.random() * 1.5,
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

		if (this.pile[idx]! < maxH) {
			this.pile[idx] = Math.min(maxH, this.pile[idx]! + amount);
		} else {
			const left = idx > 0 ? this.pile[idx - 1]! : maxH;
			const right = idx < this.stageW - 1 ? this.pile[idx + 1]! : maxH;
			if (left <= right && left < maxH) this.pile[idx - 1] = Math.min(maxH, left + amount);
			else if (right < maxH) this.pile[idx + 1] = Math.min(maxH, right + amount);
		}

		for (const neighbor of [idx - 1, idx + 1]) {
			if (neighbor >= 0 && neighbor < this.stageW && this.pile[idx]! - this.pile[neighbor]! > 1.3) {
				this.pile[idx] = this.pile[idx]! - 0.35;
				this.pile[neighbor] = Math.min(maxH, this.pile[neighbor]! + 0.35);
			}
		}
	}

	private spawnImpactSparks(x: number, y: number, count: number): void {
		for (let i = 0; i < count; i++) {
			this.sparks.push({
				x,
				y,
				vx: (Math.random() - 0.5) * 1.4,
				vy: -(0.5 + Math.random() * 0.9),
				life: 0,
				maxLife: 5 + Math.floor(Math.random() * 5),
				ch: SPARK_CHARS[Math.floor(Math.random() * SPARK_CHARS.length)]!,
			});
		}
		if (this.sparks.length > 120) this.sparks.splice(0, this.sparks.length - 120);
	}

	private step(): void {
		this.frame++;
		const targetDrops = this.targetDropCount();
		while (this.drops.length < targetDrops) this.drops.push(this.createDrop(false));

		for (let i = this.drops.length - 1; i >= 0; i--) {
			const d = this.drops[i]!;
			d.y += d.vy;
			d.phase += d.swaySpeed;
			if (this.frame % 2 === 0) d.spinIdx = (d.spinIdx + 1) % COIN_FRAMES.length;

			const drawX = Math.max(0, Math.min(this.stageW - 1, Math.round(d.x + Math.sin(d.phase) * d.swayAmp)));
			const impactY = this.stageH - 1 - Math.floor(this.pile[drawX]!);
			if (d.y < impactY) continue;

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

			if (this.drops.length > targetDrops) this.drops.splice(i, 1);
			else this.drops[i] = this.createDrop(false);
		}

		for (let i = this.sparks.length - 1; i >= 0; i--) {
			const s = this.sparks[i]!;
			s.x += s.vx;
			s.y += s.vy;
			s.vy += 0.22;
			s.life++;
			if (s.life >= s.maxLife || s.y >= this.stageH) this.sparks.splice(i, 1);
		}
	}

	handleInput(data: string): void {
		if (matchesKey(data, "escape")) this.close();
	}

	private drawDrop(grid: (Cell | null)[][], d: GoldDrop): void {
		const row = Math.floor(d.y);
		if (row < 0 || row >= this.stageH) return;
		const centerCol = Math.round(d.x + Math.sin(d.phase) * d.swayAmp);

		if (d.kind === "bar") {
			const label = BAR_LABELS[d.variant % BAR_LABELS.length]!;
			const startCol = Math.max(0, Math.min(Math.max(0, this.stageW - label.length), centerCol - Math.floor(label.length / 2)));
			const glint = Math.sin(this.frame * 0.45 + d.phase) > 0.45;
			const barBg = glint ? BAR_BG_GLINT : BAR_BG;
			const textColor = glint ? PLATINUM_GLEAM : VAULT_BG;

			for (let k = 0; k < label.length; k++) {
				const c = startCol + k;
				if (c < 0 || c >= this.stageW) continue;
				const isEdge = k === 0 || k === label.length - 1;
				grid[row]![c] = {
					ch: label[k]!,
					fg: isEdge ? (glint ? PLATINUM_GLEAM : PURE_GOLD) : textColor,
					bg: isEdge ? VAULT_BG : barBg,
					bold: true,
				};
			}

			const trailCol = startCol + Math.floor(label.length / 2);
			if (row > 0 && trailCol < this.stageW && !grid[row - 1]![trailCol]) {
				grid[row - 1]![trailCol] = { ch: glint ? "✦" : "·", fg: BRIGHT_GOLD, bg: VAULT_BG, bold: false };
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
			if (row > 0 && !grid[row - 1]![centerCol]) {
				grid[row - 1]![centerCol] = { ch: "·", fg: DEEP_GOLD, bg: VAULT_BG, bold: false };
			}
		} else if (d.kind === "gem") {
			grid[row]![centerCol] = {
				ch: GEM_FRAMES[(d.spinIdx + d.variant) % GEM_FRAMES.length]!,
				fg: (this.frame + d.variant) % 4 === 0 ? PLATINUM_GLEAM : CHAMPAGNE,
				bg: VAULT_BG,
				bold: true,
			};
		} else {
			grid[row]![centerCol] = {
				ch: DUST_FRAMES[(d.spinIdx + d.variant) % DUST_FRAMES.length]!,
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
			const title = "♛ 24K  R I C H ♛";
			const r = Math.floor(this.stageH * 0.35);
			const startC = Math.max(0, Math.floor((this.stageW - title.length) / 2));
			if (r < 0 || r >= this.stageH) return;
			for (let i = 0; i < title.length && startC + i < this.stageW; i++) {
				const ch = title[i]!;
				if (ch === " ") continue;
				const wave = 0.5 + 0.5 * Math.sin(i * 0.45 - this.frame * 0.35);
				grid[r]![startC + i] = { ch, fg: lerpRgb(PURE_GOLD, PLATINUM_GLEAM, wave), bg: VAULT_BG, bold: true };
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
			for (let col = 0; col < line.length; col++) {
				const ch = line[col]!;
				if (ch === " ") continue;
				const gx = startCol + col;
				if (gx < 0 || gx >= this.stageW) continue;
				const { color, bold } = goldArtStyle(ch, r, col, phase);
				grid[gy]![gx] = { ch, fg: color, bg: VAULT_BG, bold };
			}
		}
	}

	private drawGoldPile(grid: (Cell | null)[][]): void {
		for (let x = 0; x < this.stageW; x++) {
			const h = Math.floor(this.pile[x]!);
			for (let dy = 0; dy < h; dy++) {
				const y = this.stageH - 1 - dy;
				if (y < 0 || y >= this.stageH) continue;

				const isTop = dy === h - 1;
				const hash = (x * 17 + dy * 31) % PILE_CHARS.length;
				const shimmer = Math.sin(x * 0.45 + dy * 0.8 - this.frame * 0.28);

				if (isTop && shimmer > 0.82) {
					grid[y]![x] = {
						ch: (x + this.frame) % 2 === 0 ? "✦" : "$",
						fg: PLATINUM_GLEAM,
						bg: VAULT_BG,
						bold: true,
					};
				} else if (isTop) {
					const ch = PILE_CHARS[(hash + 2) % PILE_CHARS.length]!;
					grid[y]![x] = {
						ch,
						fg: shimmer > 0.2 ? BRIGHT_GOLD : PURE_GOLD,
						bg: VAULT_BG,
						bold: ch === "$" || ch === "¥" || ch === "◆",
					};
				} else {
					grid[y]![x] = {
						ch: PILE_CHARS[hash]!,
						fg: dy === 0 ? DEEP_GOLD : AMBER_GOLD,
						bg: dy === 0 ? [48, 30, 4] : [32, 21, 4],
						bold: false,
					};
				}
			}
		}
	}

	private renderGridRow(rowCells: (Cell | null)[], sideColor: RGB): string {
		let body = "";
		let curKey = "";

		for (let x = 0; x < this.stageW; x++) {
			const cell = rowCells[x];
			if (!cell) {
				if (curKey !== "empty") {
					body += `\x1b[0;48;2;${VAULT_BG[0]};${VAULT_BG[1]};${VAULT_BG[2]}m`;
					curKey = "empty";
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

		const side = fgBg(sideColor, VAULT_BG, "║");
		return `${side}${body}${RESET}${side}`;
	}

	private renderStatusBar(sideColor: RGB): string {
		const side = fgBg(sideColor, VAULT_BG, "║");
		const wealthStr = `$${Math.floor(this.wealth).toLocaleString("en-US")}`;
		const left =
			fgBg(DEEP_GOLD, VAULT_BG, " ") +
			fgBg(PURE_GOLD, VAULT_BG, "♛ 24K GOLD RAIN", true) +
			fgBg(DEEP_GOLD, VAULT_BG, " · ") +
			fgBg(PLATINUM_GLEAM, VAULT_BG, wealthStr, true);
		const right = fgBg(BRIGHT_GOLD, VAULT_BG, "Esc", true) + fgBg(DEEP_GOLD, VAULT_BG, " exit ");
		const gap = this.stageW - visibleWidth(left) - visibleWidth(right);

		if (gap >= 1) {
			return `${side}${left}${fgBg(DARK_BRONZE, VAULT_BG, " ".repeat(gap))}${right}${side}`;
		}

		const compact =
			fgBg(PURE_GOLD, VAULT_BG, " ♛ ", true) +
			fgBg(PLATINUM_GLEAM, VAULT_BG, wealthStr, true) +
			fgBg(DEEP_GOLD, VAULT_BG, " · Esc exit");
		const pad = Math.max(0, this.stageW - visibleWidth(compact));
		return `${side}${truncateToWidth(compact, this.stageW)}${fgBg(DARK_BRONZE, VAULT_BG, " ".repeat(pad))}${side}`;
	}

	render(width: number): string[] {
		this.ensureStage(width);
		const grid: (Cell | null)[][] = Array.from({ length: this.stageH }, () => new Array<Cell | null>(this.stageW).fill(null));

		for (const d of this.drops) if (!d.foreground) this.drawDrop(grid, d);
		this.drawCenterEmblem(grid);
		for (const d of this.drops) if (d.foreground) this.drawDrop(grid, d);
		this.drawGoldPile(grid);

		for (const s of this.sparks) {
			const sx = Math.round(s.x);
			const sy = Math.round(s.y);
			if (sx < 0 || sx >= this.stageW || sy < 0 || sy >= this.stageH) continue;
			const ratio = s.life / s.maxLife;
			grid[sy]![sx] = {
				ch: s.ch,
				fg: ratio < 0.4 ? PLATINUM_GLEAM : lerpRgb(BRIGHT_GOLD, AMBER_GOLD, (ratio - 0.4) / 0.6),
				bg: VAULT_BG,
				bold: ratio < 0.5,
			};
		}

		const wave = this.frame * 0.28;
		const lines = [colorizeHorizontalBorder(`╔${"═".repeat(this.stageW)}╗`, wave, VAULT_BG)];
		for (let r = 0; r < this.stageH; r++) {
			const sideColor = lerpRgb(DEEP_GOLD, PURE_GOLD, 0.5 + 0.5 * Math.sin(r * 0.35 - wave));
			lines.push(this.renderGridRow(grid[r]!, sideColor));
		}
		lines.push(
			colorizeHorizontalBorder(`╠${"═".repeat(this.stageW)}╣`, wave + 1.2, VAULT_BG),
			this.renderStatusBar(AMBER_GOLD),
			colorizeHorizontalBorder(`╚${"═".repeat(this.stageW)}╝`, wave + 2.4, VAULT_BG),
		);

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
	pi.on("session_start", (_event, ctx) => {
		applyRichHeader(ctx);
	});

	pi.registerCommand("rich", {
		description: "Trigger a 24K falling-gold rain animation (optional: /rich <seconds>)",
		handler: async (args, ctx) => {
			if (ctx.mode !== "tui") {
				ctx.ui.notify("♛ /rich gold-rain animation requires terminal TUI mode", "warning");
				return;
			}

			applyRichHeader(ctx);

			const secs = Number(args.trim());
			const durationMs = Number.isFinite(secs) && secs > 0 ? Math.min(secs, 300) * 1000 : undefined;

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
}
