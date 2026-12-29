import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { FooterComponent, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
	applyServerToolsPayload,
	buildGuidance,
	extractStreamActivity,
	hydrateSessionImages,
	IMAGE_ENTRY_TYPE,
	IMAGE_MODES,
	isXaiResponses,
	MAX_REPLAY_IMAGES,
	registerImageRenderer,
	saveGeneratedImage,
	type GeneratedImage,
	type GrokToolsConfig,
	type ImageMode,
} from "./tools.ts";
import {
	fetchUsage,
	formatPercent,
	formatResetShort,
	formatUsage,
	USAGE_REFRESH_MS,
	type UsageSnapshot,
} from "./usage.ts";

const ON_OFF = ["on", "off"] as const;
const SERVICE_TIERS = ["default", "priority"] as const;
const SECTION_KEY = "grok_tools";

type ServiceTier = (typeof SERVICE_TIERS)[number];

interface GrokConfig extends GrokToolsConfig {
	tier?: ServiceTier;
}

const TIER_HINTS: Record<ServiceTier, string> = {
	default: "standard scheduling (1x)",
	priority: "higher priority, lower latency (2x)",
};

const IMAGE_HINTS: Record<ImageMode, string> = {
	auto: "generate and edit images",
	generate: "text-to-image generation only",
	edit: "image editing only",
	off: "disable image generation",
};

const TOGGLES = {
	web_search: { on: "search the web and browse pages", off: "disable web_search" },
	x_search: { on: "search X posts, users, and threads", off: "disable x_search" },
	code_interpreter: { on: "enable cloud Python sandbox", off: "disable cloud Python sandbox" },
} as const;

type ToggleKey = keyof typeof TOGGLES;

const footerSlot = ((globalThis as { __piGrokTier?: { value?: ServiceTier } }).__piGrokTier ??= {});
const footerPatch = Symbol.for("pi.grokTierFooter");

function agentDir(): string {
	return process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value);
}

function parseToggle(value: unknown): boolean | undefined {
	if (typeof value === "boolean") return value;
	if (typeof value !== "string") return undefined;
	const v = value.trim().toLowerCase();
	if (v === "on" || v === "true") return true;
	if (v === "off" || v === "false") return false;
	return undefined;
}

function normalizeTier(value: unknown): ServiceTier | undefined {
	if (typeof value !== "string") return undefined;
	const v = value.trim().toLowerCase();
	if (v === "priority" || v === "fast" || v === "on") return "priority";
	if (v === "default" || v === "off") return "default";
	return undefined;
}

function isImageMode(value: unknown): value is ImageMode {
	return typeof value === "string" && (IMAGE_MODES as readonly string[]).includes(value);
}

function resolveToggleKey(name: string): ToggleKey | undefined {
	return name === "web_search" || name === "x_search" || name === "code_interpreter" ? name : undefined;
}

function loadConfig(): GrokConfig {
	const cfg: GrokConfig = { web_search: true, x_search: true, image: "auto", code_interpreter: false };
	const path = join(agentDir(), "grok.json");
	if (!existsSync(path)) return cfg;
	try {
		const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
		if (!isRecord(raw)) return cfg;
		const tier = normalizeTier(raw.tier);
		if (tier) cfg.tier = tier;
		cfg.web_search = parseToggle(raw.web_search) ?? cfg.web_search;
		cfg.x_search = parseToggle(raw.x_search) ?? cfg.x_search;
		if (isImageMode(raw.image)) cfg.image = raw.image;
		cfg.code_interpreter = parseToggle(raw.code_interpreter) ?? cfg.code_interpreter;
		if (typeof raw.imageDir === "string" && raw.imageDir.trim()) cfg.imageDir = raw.imageDir.trim();
	} catch {}
	return cfg;
}

function saveConfig(config: GrokConfig): void {
	const dir = agentDir();
	mkdirSync(dir, { recursive: true });
	const out: Record<string, unknown> = {
		...(config.tier ? { tier: config.tier } : {}),
		web_search: config.web_search,
		x_search: config.x_search,
		image: config.image,
		code_interpreter: config.code_interpreter,
		...(config.imageDir ? { imageDir: config.imageDir } : {}),
	};
	writeFileSync(join(dir, "grok.json"), JSON.stringify(out, null, 2) + "\n");
}

function effectiveTier(model: ExtensionContext["model"], saved: ServiceTier | undefined): ServiceTier {
	if (saved) return saved;
	if (model?.provider === "xai") return normalizeTier(model.samplingParams?.service_tier) ?? "default";
	return "default";
}

function visibleLen(text: string): number {
	return text.replace(/\x1b\[[0-9;]*m/g, "").length;
}

function insertTierIntoFooter(line: string, modelId: string, tier: string, width: number): string {
	const separated = line.indexOf(`${modelId} • `);
	const modelAt = separated >= 0 ? separated : line.lastIndexOf(modelId);
	if (modelAt < 0 || !line.startsWith(modelId, modelAt)) return line;
	const after = line.slice(modelAt + modelId.length);
	if (separated < 0 && after !== "" && !after.startsWith("\x1b")) return line;
	let next = `${line.slice(0, modelAt + modelId.length)} • ${tier}${after}`;
	const extra = visibleLen(next) - width;
	if (extra > 0) next = next.replace(/ {2,}/, (gap) => gap.slice(Math.min(extra, gap.length - 1)));
	if (visibleLen(next) > width) next = next.slice(0, Math.max(0, next.length - (visibleLen(next) - width)));
	return next;
}

function installTierFooterPatch(): void {
	const proto = FooterComponent.prototype as FooterComponent & { [footerPatch]?: boolean };
	if (proto[footerPatch]) return;
	const original = FooterComponent.prototype.render;
	FooterComponent.prototype.render = function (width: number): string[] {
		const lines = original.call(this, width);
		const tier = footerSlot.value;
		const model = (this as unknown as { session?: { state?: { model?: { id?: string; provider?: string } } } })
			.session?.state?.model;
		if (!tier || !model?.id || model.provider !== "xai" || lines.length < 2) return lines;
		lines[1] = insertTierIntoFooter(lines[1], model.id, tier, width);
		return lines;
	};
	proto[footerPatch] = true;
}

function print(ctx: ExtensionContext, text: string, level: "info" | "warning" | "error" = "info"): void {
	if (ctx.hasUI) ctx.ui.notify(text, level);
	else if (level === "error") console.error(text);
	else console.log(text);
}

async function pickOption<T extends string>(
	ctx: ExtensionContext,
	title: string,
	values: readonly T[],
	current: T,
	hint: (v: T) => string,
): Promise<T | undefined> {
	if (!ctx.hasUI) return undefined;
	const picked = await ctx.ui.select(
		title,
		values.map((v) => `${v}${v === current ? " (current)" : ""} — ${hint(v)}`),
	);
	return picked ? (picked.split(/\s+/)[0] as T) : undefined;
}

function completeOptions<T extends string>(
	sub: string,
	partial: string,
	values: readonly T[],
	current: T,
	hint: (v: T) => string,
) {
	return values
		.filter((v) => v.startsWith(partial))
		.map((v) => ({
			value: `${sub} ${v}`,
			label: v,
			description: v === current ? `current · ${hint(v)}` : hint(v),
		}));
}

export default function grokPlugin(pi: ExtensionAPI) {
	let config = loadConfig();
	let suppressedWebSearch = false;
	let serverToolCallIds = new Set<string>();
	let activeLocalTools = new Set<string>();
	let turnImages: GeneratedImage[] = [];
	let turnMessageId: string | undefined;
	let sessionImages: GeneratedImage[] = [];
	let latestUsage: UsageSnapshot | undefined;
	let usageInFlight: Promise<UsageSnapshot> | undefined;

	installTierFooterPatch();
	registerImageRenderer(pi);

	const syncTools = (ctx: ExtensionContext): void => {
		const active = pi.getActiveTools();
		if (config.web_search && isXaiResponses(ctx.model)) {
			if (active.includes("web_search")) {
				pi.setActiveTools(active.filter((n) => n !== "web_search"));
				suppressedWebSearch = true;
			}
		} else if (suppressedWebSearch) {
			const all = new Set(pi.getAllTools().map((t) => t.name));
			if (all.has("web_search") && !active.includes("web_search")) {
				pi.setActiveTools([...active, "web_search"]);
			}
			suppressedWebSearch = false;
		}
		footerSlot.value = ctx.model?.provider === "xai" ? effectiveTier(ctx.model, config.tier) : undefined;
	};

	const updateConfig = (ctx: ExtensionContext, patch: Partial<GrokConfig>, message: string): void => {
		config = { ...config, ...patch };
		saveConfig(config);
		syncTools(ctx);
		print(ctx, message);
	};

	const refreshUsage = async (ctx: ExtensionContext, force: boolean): Promise<UsageSnapshot> => {
		if (!force && latestUsage && Date.now() - latestUsage.fetchedAt < USAGE_REFRESH_MS) return latestUsage;
		if (!usageInFlight) {
			usageInFlight = fetchUsage(ctx, latestUsage?.plan, force || !latestUsage?.plan)
				.then((snap) => (latestUsage = snap))
				.finally(() => {
					usageInFlight = undefined;
				});
		}
		return usageInFlight;
	};

	const menuItems = (ctx?: ExtensionContext): Array<{ name: string; value: string }> => {
		const tier = effectiveTier(ctx?.model, config.tier);
		const usageText = latestUsage
			? `${formatPercent(latestUsage.usedPercent)} used${latestUsage.periodEnd ? ` · resets ${formatResetShort(latestUsage.periodEnd)}` : ""}`
			: "weekly quota";
		const toggleItem = (key: ToggleKey) => {
			const state = config[key] ? "on" : "off";
			return { name: key, value: `${state} — ${TOGGLES[key][state]}` };
		};
		return [
			{ name: "usage", value: usageText },
			{ name: "tier", value: `${tier} — ${TIER_HINTS[tier]}` },
			toggleItem("web_search"),
			toggleItem("x_search"),
			{ name: "image", value: `${config.image} — ${IMAGE_HINTS[config.image]}` },
			toggleItem("code_interpreter"),
		];
	};

	const formatStatus = (ctx: ExtensionContext): string => {
		const model = ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : "none";
		const tier = effectiveTier(ctx.model, config.tier);
		const usagePart = latestUsage
			? ` · ${latestUsage.plan || "xAI"} ${formatPercent(latestUsage.usedPercent)} used${latestUsage.periodEnd ? ` (resets ${formatResetShort(latestUsage.periodEnd)})` : ""}`
			: "";
		const flags = `tier: ${tier} | web_search: ${config.web_search ? "on" : "off"} | x_search: ${config.x_search ? "on" : "off"} | image: ${config.image} | code_interpreter: ${config.code_interpreter ? "on" : "off"}`;
		return `${model}${usagePart}\n${flags}`;
	};

	const runToggle = async (ctx: ExtensionContext, key: ToggleKey, arg: string, suffix: string): Promise<void> => {
		const spec = TOGGLES[key];
		if (arg) {
			const on = parseToggle(arg);
			if (on === undefined) return print(ctx, "Use: on | off", "warning");
			return updateConfig(ctx, { [key]: on }, `grok ${key}: ${on ? "on" : "off"}`);
		}
		const cur = config[key] ? "on" : "off";
		const picked = await pickOption(ctx, `Grok ${key}${suffix}`, ON_OFF, cur, (m) => spec[m]);
		if (picked) updateConfig(ctx, { [key]: picked === "on" }, `grok ${key}: ${picked}`);
		else if (!ctx.hasUI) print(ctx, `grok ${key}: ${cur} (${spec[cur]})`);
	};

	const runSubcommand = async (ctx: ExtensionContext, sub: string, rest: string, fromMenu = false): Promise<void> => {
		const arg = rest.trim().split(/\s+/)[0] ?? "";
		const suffix = fromMenu ? " (Esc: back)" : "";

		if (sub === "usage") {
			try {
				print(ctx, formatUsage(await refreshUsage(ctx, true)));
			} catch (err) {
				print(ctx, `grok usage: ${err instanceof Error ? err.message : String(err)}`, "error");
			}
			return;
		}

		if (sub === "tier") {
			if (arg) {
				const tier = normalizeTier(arg);
				if (!tier) return print(ctx, "Use: default | priority", "warning");
				return updateConfig(ctx, { tier }, `grok tier: ${tier} (${TIER_HINTS[tier]})`);
			}
			const eff = effectiveTier(ctx.model, config.tier);
			const picked = await pickOption(ctx, `Grok tier${suffix}`, SERVICE_TIERS, eff, (t) => TIER_HINTS[t]);
			if (picked) updateConfig(ctx, { tier: picked }, `grok tier: ${picked} (${TIER_HINTS[picked]})`);
			else if (!ctx.hasUI) print(ctx, `grok tier: ${eff}`);
			return;
		}

		if (sub === "image") {
			if (arg) {
				if (!isImageMode(arg)) return print(ctx, "Use: auto | generate | edit | off", "warning");
				return updateConfig(ctx, { image: arg }, `grok image: ${arg}`);
			}
			const picked = await pickOption(ctx, `Grok image${suffix}`, IMAGE_MODES, config.image, (m) => IMAGE_HINTS[m]);
			if (picked) updateConfig(ctx, { image: picked }, `grok image: ${picked}`);
			else if (!ctx.hasUI) print(ctx, `grok image: ${config.image} (${IMAGE_HINTS[config.image]})`);
			return;
		}

		const key = resolveToggleKey(sub);
		if (key) return runToggle(ctx, key, arg, suffix);

		print(ctx, "Use: /grok [usage | tier | web_search | x_search | image | code_interpreter]", "warning");
	};

	pi.registerCommand("grok", {
		description: "Grok settings: usage, tier, web_search, x_search, image, code_interpreter",
		getArgumentCompletions: (prefix) => {
			const trimmed = prefix.trimStart();
			if (!trimmed.includes(" ")) {
				const items = menuItems()
					.filter((s) => s.name.startsWith(trimmed))
					.map((s) => ({ value: s.name, label: s.name, description: s.value }));
				return items.length > 0 ? items : null;
			}
			const [sub, ...rest] = trimmed.split(/\s+/);
			const partial = rest.join(" ");
			if (sub === "tier") {
				return completeOptions(sub, partial, SERVICE_TIERS, config.tier ?? "default", (t) => TIER_HINTS[t]);
			}
			if (sub === "image") {
				return completeOptions(sub, partial, IMAGE_MODES, config.image, (m) => IMAGE_HINTS[m]);
			}
			const key = resolveToggleKey(sub);
			if (key) {
				const cur = config[key] ? "on" : "off";
				return completeOptions(sub, partial, ON_OFF, cur, (m) => TOGGLES[key][m]);
			}
			return null;
		},
		handler: async (args, ctx) => {
			const trimmed = args.trim();
			if (!trimmed) {
				try {
					await refreshUsage(ctx, false);
				} catch {}
				if (!ctx.hasUI) return print(ctx, formatStatus(ctx));
				while (true) {
					const picked = await ctx.ui.select(
						ctx.model ? `Grok (${ctx.model.provider}/${ctx.model.id})` : "Grok",
						menuItems(ctx).map((s) => `${s.name.padEnd(16)} · ${s.value}`),
					);
					if (!picked) return;
					const sub = picked.split(/\s+/)[0] ?? "";
					await runSubcommand(ctx, sub, "", true);
					if (sub === "usage") return;
				}
			}
			const space = trimmed.indexOf(" ");
			const sub = (space >= 0 ? trimmed.slice(0, space) : trimmed).toLowerCase();
			const rest = space >= 0 ? trimmed.slice(space + 1).trim() : "";
			await runSubcommand(ctx, sub, rest);
		},
	});

	pi.on("session_start", (_event, ctx) => {
		config = loadConfig();
		turnImages = [];
		sessionImages = hydrateSessionImages(ctx);
		if (ctx.hasUI) ctx.ui.setStatus("grok", undefined);
		syncTools(ctx);
	});

	pi.on("model_select", (_event, ctx) => {
		syncTools(ctx);
	});

	pi.on("before_agent_start", (event, ctx) => {
		syncTools(ctx);
		const guidance = buildGuidance(ctx.model, config);
		if (guidance) event.systemPromptOptions.sections[SECTION_KEY] = guidance;
		else delete event.systemPromptOptions.sections[SECTION_KEY];
	});

	pi.on("before_provider_request", (event, ctx) => {
		if (!isRecord(event.payload)) return;
		let payload = event.payload;
		let changed = false;

		if (
			config.tier &&
			ctx.model?.provider === "xai" &&
			("model" in payload || "input" in payload || "messages" in payload)
		) {
			payload = { ...payload, service_tier: config.tier };
			changed = true;
		}
		const withTools = applyServerToolsPayload(payload, ctx.model, config, sessionImages);
		if (withTools) {
			payload = withTools;
			changed = true;
		}
		return changed ? payload : undefined;
	});

	pi.on("turn_start", () => {
		serverToolCallIds = new Set();
		turnImages = [];
		turnMessageId = undefined;
		activeLocalTools = new Set(pi.getActiveTools());
	});

	pi.on("provider_stream_event", (event, ctx) => {
		if (!isXaiResponses(ctx.model)) return;
		const activity = extractStreamActivity(event.data, activeLocalTools);
		if (!activity) return;

		if (activity.completedMessageId) {
			turnMessageId = activity.completedMessageId;
			return;
		}
		if (activity.serverToolCallId) serverToolCallIds.add(activity.serverToolCallId);

		if (activity.completedImage) {
			try {
				turnImages.push(
					saveGeneratedImage(
						config.imageDir || join(agentDir(), "xai-images"),
						activity.completedImage.id,
						activity.completedImage.prompt,
						activity.completedImage.result,
					),
				);
			} catch (err) {
				print(ctx, `grok image: ${err instanceof Error ? err.message : String(err)}`, "warning");
			}
		}
	});

	pi.on("message_end", (event, ctx) => {
		if (!isXaiResponses(ctx.model) || event.message.role !== "assistant") return;

		let content = Array.isArray(event.message.content) ? [...event.message.content] : [];
		let changed = false;

		if (serverToolCallIds.size > 0) {
			const strip = serverToolCallIds;
			serverToolCallIds = new Set();
			const next = content.filter((b) => !(b.type === "toolCall" && strip.has(b.id)));
			if (next.length !== content.length) {
				content = next;
				changed = true;
			}
		}

		if (turnImages.length > 0) {
			if (turnMessageId) {
				for (const img of turnImages) img.anchorMessageId = turnMessageId;
			}
			const note = turnImages.map((img) => `[image: ${img.filePath}]`).join("\n");
			let lastText = -1;
			for (let i = content.length - 1; i >= 0; i--) {
				if (content[i].type === "text") {
					lastText = i;
					break;
				}
			}
			if (lastText >= 0) {
				const prev = content[lastText] as { type: "text"; text: string; textSignature?: string };
				content[lastText] = { ...prev, text: prev.text.trimEnd() ? `${prev.text.trimEnd()}\n\n${note}` : note };
			} else {
				content.push({ type: "text", text: note });
			}
			changed = true;
		}

		if (!changed) return;
		const hasTools = content.some((b) => b.type === "toolCall");
		return {
			message: {
				...event.message,
				content,
				stopReason: !hasTools && event.message.stopReason === "toolUse" ? "stop" : event.message.stopReason,
			},
		};
	});

	pi.on("turn_end", () => {
		if (turnImages.length > 0) {
			for (const img of turnImages) {
				pi.appendEntry<GeneratedImage>(IMAGE_ENTRY_TYPE, img);
				sessionImages.push(img);
			}
			sessionImages = sessionImages.slice(-MAX_REPLAY_IMAGES);
			turnImages = [];
		}
		serverToolCallIds = new Set();
		turnMessageId = undefined;
	});

	pi.on("agent_end", () => {
		serverToolCallIds = new Set();
		turnImages = [];
		turnMessageId = undefined;
	});
}
