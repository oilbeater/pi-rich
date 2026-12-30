import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

interface MinimaxConfig {
	web_search: boolean;
}

const ON_OFF = ["on", "off"] as const;
const SECTION_KEY = "minimax_tools";

const TOGGLES = {
	web_search: {
		on: "native MiniMax web search",
		off: "disable web_search",
		note: "web_search searches the web natively on MiniMax servers.",
	},
} as const;

type ToggleKey = keyof typeof TOGGLES;

const TOGGLE_KEYS = Object.keys(TOGGLES) as ToggleKey[];
const WEB_SEARCH_TOOL = { type: "web_search_20250305", name: "web_search" };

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

function resolveToggleKey(name: string): ToggleKey | undefined {
	return name === "web_search" ? name : undefined;
}

function loadConfig(): MinimaxConfig {
	const cfg: MinimaxConfig = { web_search: true };
	const path = join(agentDir(), "minimax.json");
	if (!existsSync(path)) return cfg;
	try {
		const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
		if (!isRecord(raw)) return cfg;
		cfg.web_search = parseToggle(raw.web_search) ?? cfg.web_search;
	} catch {}
	return cfg;
}

function saveConfig(config: MinimaxConfig): void {
	const dir = agentDir();
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, "minimax.json"), JSON.stringify(config, null, 2) + "\n");
}

function isMinimaxAnthropic(model: ExtensionContext["model"]): boolean {
	return (model?.provider === "minimax" || model?.provider === "minimax-cn") && model.api === "anthropic-messages";
}

function isExternalWebSearch(tool: unknown): boolean {
	return isRecord(tool) && (tool.type === undefined || tool.type === "custom") && tool.name === "web_search";
}

function buildGuidance(model: ExtensionContext["model"], config: MinimaxConfig): string | undefined {
	if (!isMinimaxAnthropic(model)) return undefined;
	const enabled = TOGGLE_KEYS.filter((k) => config[k]);
	if (enabled.length === 0) return undefined;
	return [
		`Native MiniMax server tools enabled: ${enabled.join(", ")}. Use them directly; cite source URLs inline.`,
		...enabled.map((k) => TOGGLES[k].note),
	].join(" ");
}

function applyServerToolsPayload(
	payload: Record<string, unknown>,
	model: ExtensionContext["model"],
	config: MinimaxConfig,
): Record<string, unknown> | undefined {
	if (!isMinimaxAnthropic(model)) return undefined;
	if (!("model" in payload) && !("messages" in payload)) return undefined;

	const injected = config.web_search ? [WEB_SEARCH_TOOL] : [];
	const existing = Array.isArray(payload.tools) ? payload.tools : [];
	const filtered = existing.filter(
		(t) => !(isRecord(t) && t.type === WEB_SEARCH_TOOL.type) && !(config.web_search && isExternalWebSearch(t)),
	);
	if (injected.length === 0 && filtered.length === existing.length) return undefined;

	const next: Record<string, unknown> = { ...payload };
	const tools = [...filtered, ...injected];
	if (tools.length > 0) next.tools = tools;
	else delete next.tools;
	return next;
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

export default function minimaxPlugin(pi: ExtensionAPI) {
	let config = loadConfig();
	let suppressedWebSearch = false;

	const syncTools = (ctx: ExtensionContext): void => {
		const active = pi.getActiveTools();
		if (config.web_search && isMinimaxAnthropic(ctx.model)) {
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
	};

	const updateConfig = (ctx: ExtensionContext, patch: Partial<MinimaxConfig>, message: string): void => {
		config = { ...config, ...patch };
		saveConfig(config);
		syncTools(ctx);
		print(ctx, message);
	};

	const menuItems = (): Array<{ name: string; value: string }> =>
		TOGGLE_KEYS.map((key) => {
			const state = config[key] ? "on" : "off";
			return { name: key, value: `${state} — ${TOGGLES[key][state]}` };
		});

	const formatStatus = (ctx: ExtensionContext): string => {
		const model = ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : "none";
		const suffix = isMinimaxAnthropic(ctx.model) ? "" : " (inactive until a MiniMax model is selected)";
		const flags = TOGGLE_KEYS.map((key) => `${key}: ${config[key] ? "on" : "off"}`).join(" | ");
		return `${model}${suffix}\n${flags}`;
	};

	const runToggle = async (ctx: ExtensionContext, key: ToggleKey, arg: string, suffix: string): Promise<void> => {
		const spec = TOGGLES[key];
		if (arg) {
			const on = parseToggle(arg);
			if (on === undefined) return print(ctx, "Use: on | off", "warning");
			return updateConfig(ctx, { [key]: on }, `minimax ${key}: ${on ? "on" : "off"}`);
		}
		const cur = config[key] ? "on" : "off";
		const picked = await pickOption(ctx, `MiniMax ${key}${suffix}`, ON_OFF, cur, (m) => spec[m]);
		if (picked) updateConfig(ctx, { [key]: picked === "on" }, `minimax ${key}: ${picked}`);
		else if (!ctx.hasUI) print(ctx, `minimax ${key}: ${cur}`);
	};

	const runSubcommand = async (ctx: ExtensionContext, sub: string, rest: string, fromMenu = false): Promise<void> => {
		const arg = rest.trim().split(/\s+/)[0] ?? "";
		const suffix = fromMenu ? " (Esc: back)" : "";
		const key = resolveToggleKey(sub);
		if (key) return runToggle(ctx, key, arg, suffix);
		print(ctx, "Use: /minimax [web_search]", "warning");
	};

	pi.registerCommand("minimax", {
		description: "MiniMax server tools: web_search",
		getArgumentCompletions: (prefix) => {
			const trimmed = prefix.trimStart();
			if (!trimmed.includes(" ")) {
				const items = menuItems()
					.filter((s) => s.name.startsWith(trimmed))
					.map((s) => ({ value: s.name, label: s.name, description: s.value }));
				return items.length > 0 ? items : null;
			}
			const [sub, ...rest] = trimmed.split(/\s+/);
			const key = resolveToggleKey(sub);
			if (!key) return null;
			const cur = config[key] ? "on" : "off";
			return completeOptions(sub, rest.join(" "), ON_OFF, cur, (m) => TOGGLES[key][m]);
		},
		handler: async (args, ctx) => {
			const trimmed = args.trim();
			if (!trimmed) {
				if (!ctx.hasUI) return print(ctx, formatStatus(ctx));
				while (true) {
					const picked = await ctx.ui.select(
						ctx.model ? `MiniMax (${ctx.model.provider}/${ctx.model.id})` : "MiniMax",
						menuItems().map((s) => `${s.name.padEnd(10)} · ${s.value}`),
					);
					if (!picked) return;
					await runSubcommand(ctx, picked.split(/\s+/)[0] ?? "", "", true);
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
		if (ctx.hasUI) ctx.ui.setStatus("minimax", undefined);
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
		return applyServerToolsPayload(event.payload, ctx.model, config);
	});
}
