import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

interface GeminiConfig {
	google_search: boolean;
	url_context: boolean;
	code_execution: boolean;
}

const ON_OFF = ["on", "off"] as const;
const SECTION_KEY = "gemini_tools";

const TOGGLES = {
	google_search: {
		on: "google_search grounding",
		off: "disable native search",
		note: "google_search grounds answers in Google Search.",
	},
	url_context: {
		on: "fetch public page content",
		off: "disable URL context",
		note: "url_context fetches public page content (max 20 URLs; no localhost, private hosts, or tunnels).",
	},
	code_execution: {
		on: "server-side Python sandbox",
		off: "disable code execution",
		note: "code_execution runs Python in Google's server sandbox.",
	},
} as const;

type ToggleKey = keyof typeof TOGGLES;

const TOGGLE_KEYS = Object.keys(TOGGLES) as ToggleKey[];
const MANAGED_TOOLS = new Set<string>(TOGGLE_KEYS);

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
	return name === "google_search" || name === "url_context" || name === "code_execution" ? name : undefined;
}

function loadConfig(): GeminiConfig {
	const cfg: GeminiConfig = { google_search: true, url_context: true, code_execution: false };
	const path = join(agentDir(), "gemini.json");
	if (!existsSync(path)) return cfg;
	try {
		const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
		if (!isRecord(raw)) return cfg;
		cfg.google_search = parseToggle(raw.google_search) ?? cfg.google_search;
		cfg.url_context = parseToggle(raw.url_context) ?? cfg.url_context;
		cfg.code_execution = parseToggle(raw.code_execution) ?? cfg.code_execution;
	} catch {}
	return cfg;
}

function saveConfig(config: GeminiConfig): void {
	const dir = agentDir();
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, "gemini.json"), JSON.stringify(config, null, 2) + "\n");
}

function isGoogleInteractions(model: ExtensionContext["model"]): boolean {
	return model?.api === "google-interactions";
}

function isExternalWebSearch(tool: unknown): boolean {
	if (!isRecord(tool)) return false;
	if (tool.type === "function" && tool.name === "web_search") return true;
	return isRecord(tool.function) && tool.function.name === "web_search";
}

function buildGuidance(model: ExtensionContext["model"], config: GeminiConfig): string | undefined {
	if (!isGoogleInteractions(model)) return undefined;
	const enabled = TOGGLE_KEYS.filter((k) => config[k]);
	if (enabled.length === 0) return undefined;
	return [
		`Native Gemini server tools enabled: ${enabled.join(", ")}. Use them directly; cite source URLs inline.`,
		...enabled.map((k) => TOGGLES[k].note),
	].join(" ");
}

function applyServerToolsPayload(
	payload: Record<string, unknown>,
	model: ExtensionContext["model"],
	config: GeminiConfig,
): Record<string, unknown> | undefined {
	if (!isGoogleInteractions(model)) return undefined;
	if (!("model" in payload) && !("input" in payload)) return undefined;

	const injected = TOGGLE_KEYS.filter((k) => config[k]).map((type) => ({ type }));
	const existing = Array.isArray(payload.tools) ? payload.tools : [];
	const filtered = existing.filter(
		(t) =>
			!(isRecord(t) && typeof t.type === "string" && MANAGED_TOOLS.has(t.type)) &&
			!(config.google_search && isExternalWebSearch(t)),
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

export default function geminiPlugin(pi: ExtensionAPI) {
	let config = loadConfig();
	let suppressedWebSearch = false;

	const syncTools = (ctx: ExtensionContext): void => {
		const active = pi.getActiveTools();
		if (config.google_search && isGoogleInteractions(ctx.model)) {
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

	const updateConfig = (ctx: ExtensionContext, patch: Partial<GeminiConfig>, message: string): void => {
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
		const suffix = isGoogleInteractions(ctx.model) ? "" : " (inactive until a Google Interactions model is selected)";
		const flags = TOGGLE_KEYS.map((key) => `${key}: ${config[key] ? "on" : "off"}`).join(" | ");
		return `${model}${suffix}\n${flags}`;
	};

	const runToggle = async (ctx: ExtensionContext, key: ToggleKey, arg: string, suffix: string): Promise<void> => {
		const spec = TOGGLES[key];
		if (arg) {
			const on = parseToggle(arg);
			if (on === undefined) return print(ctx, "Use: on | off", "warning");
			return updateConfig(ctx, { [key]: on }, `gemini ${key}: ${on ? "on" : "off"}`);
		}
		const cur = config[key] ? "on" : "off";
		const picked = await pickOption(ctx, `Gemini ${key}${suffix}`, ON_OFF, cur, (m) => spec[m]);
		if (picked) updateConfig(ctx, { [key]: picked === "on" }, `gemini ${key}: ${picked}`);
		else if (!ctx.hasUI) print(ctx, `gemini ${key}: ${cur}`);
	};

	const runSubcommand = async (ctx: ExtensionContext, sub: string, rest: string, fromMenu = false): Promise<void> => {
		const arg = rest.trim().split(/\s+/)[0] ?? "";
		const suffix = fromMenu ? " (Esc: back)" : "";
		const key = resolveToggleKey(sub);
		if (key) return runToggle(ctx, key, arg, suffix);
		print(ctx, "Use: /gemini [google_search | url_context | code_execution]", "warning");
	};

	pi.registerCommand("gemini", {
		description: "Gemini server tools: google_search, url_context, code_execution",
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
						ctx.model ? `Gemini (${ctx.model.provider}/${ctx.model.id})` : "Gemini",
						menuItems().map((s) => `${s.name.padEnd(14)} · ${s.value}`),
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
		if (ctx.hasUI) ctx.ui.setStatus("gemini", undefined);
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
