import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ContextWithSystemEvent, ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

type ContextMessage = ContextWithSystemEvent["messages"][number];

const MODES = ["auto", "on", "off"] as const;
type PiDocsMode = (typeof MODES)[number];

const MODE_HINTS: Record<PiDocsMode, string> = {
	auto: "strip Pi docs until conversation mentions Pi",
	on: "always keep native Pi docs",
	off: "always strip Pi docs",
};

const DEFAULT_PREAMBLE =
	"You are a coding assistant running inside pi, a coding agent harness. Help users inspect files, run commands, and modify code.";

const STRONG_PATTERNS = [
	/(?:^|[\s`"'(])(?:~\/\.pi\/|\.pi\/|PI_CODING_AGENT_DIR\b)/,
	/\b(?:pi-coding-agent|pi-tui|pi-ai|pi-package|ExtensionAPI|ExtensionContext|before_agent_start|context_with_system|before_provider_request|registerCommand|registerTool)\b/i,
	/\bpi\.(?:on|registerCommand|registerTool|sendMessage|sendUserMessage|setActiveTools)\s*\(/,
];

const PI_WORD = /(?:^|[^a-zA-Z0-9_.])pi(?=$|[^a-zA-Z0-9_])/i;
const PI_TOPIC =
	/\b(?:extension|extensions|plugin|plugins|theme|themes|skill|skills|tui|sdk|hook|hooks|keybinding|keybindings|slash command|system prompt|codemode|mcp|package|packages|harness|prompt template|custom provider|compaction|rpc|subagent|doc|docs|documentation)\b|(?:扩展|插件|主题|技能|快捷键|系统提示词|提示词|斜杠命令|钩子|文档|配置|框架)/i;

function configPath(): string {
	return join(process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent"), "pi-docs.json");
}

function parseMode(value: unknown): PiDocsMode | undefined {
	if (typeof value !== "string") return undefined;
	const v = value.trim().toLowerCase();
	return v === "auto" || v === "on" || v === "off" ? v : undefined;
}

function loadMode(): PiDocsMode {
	const path = configPath();
	if (!existsSync(path)) return "auto";
	try {
		const raw = JSON.parse(readFileSync(path, "utf8")) as { mode?: unknown };
		return parseMode(raw?.mode) ?? "auto";
	} catch {
		return "auto";
	}
}

function saveMode(mode: PiDocsMode): void {
	const path = configPath();
	mkdirSync(join(path, ".."), { recursive: true });
	writeFileSync(path, JSON.stringify({ mode }, null, 2) + "\n");
}

export function matchesPiDocsIntent(text: string): boolean {
	if (!text) return false;
	if (STRONG_PATTERNS.some((pattern) => pattern.test(text))) return true;
	return PI_WORD.test(text) && PI_TOPIC.test(text);
}

function extractUserText(message: ContextMessage): string {
	if (message.role !== "user") return "";
	if (typeof message.content === "string") return message.content;
	if (!Array.isArray(message.content)) return "";
	const parts: string[] = [];
	for (const block of message.content) {
		if (block.type === "text" && typeof block.text === "string") parts.push(block.text);
	}
	return parts.join("\n");
}

function matchesLeadSystemIntent(lead: Extract<ContextMessage, { role: "system" }>): boolean {
	const sections = lead.sections;
	const candidates = [
		typeof lead.content === "string" ? lead.content : "",
		sections?.preamble && sections.preamble !== DEFAULT_PREAMBLE ? sections.preamble : "",
		sections?.addendum ?? "",
		sections?.project_context ?? "",
	];
	return candidates.some((text) => matchesPiDocsIntent(text));
}

function prependDocsToUser(message: Extract<ContextMessage, { role: "user" }>, docs: string): ContextMessage {
	if (typeof message.content === "string") {
		return { ...message, content: `${docs}\n\n${message.content}` };
	}
	return { ...message, content: [{ type: "text", text: docs }, ...message.content] };
}

export function transformContextMessages(messages: ContextMessage[], mode: PiDocsMode): ContextMessage[] | undefined {
	if (mode === "on") return undefined;
	const lead = messages[0];
	if (!lead || lead.role !== "system" || !lead.sections || typeof lead.sections.docs !== "string") return undefined;

	const docs = lead.sections.docs;
	let insertAt = -1;

	if (mode === "auto") {
		if (matchesLeadSystemIntent(lead)) return undefined;
		let seenUser = false;
		for (let i = 1; i < messages.length; i++) {
			const msg = messages[i];
			if (msg?.role !== "user") continue;
			if (matchesPiDocsIntent(extractUserText(msg))) {
				if (!seenUser) return undefined;
				insertAt = i;
				break;
			}
			seenUser = true;
		}
	}

	const { docs: _removed, ...rest } = lead.sections;
	const next = [...messages];
	next[0] = { ...lead, sections: rest };
	if (insertAt !== -1) {
		const target = next[insertAt];
		if (target?.role === "user") next[insertAt] = prependDocsToUser(target, docs);
	}
	return next;
}

function print(ctx: ExtensionContext, text: string, level: "info" | "warning" = "info"): void {
	if (ctx.hasUI) ctx.ui.notify(text, level);
	else console.log(text);
}

export default function piDocsPlugin(pi: ExtensionAPI) {
	let mode = loadMode();

	const setMode = (ctx: ExtensionContext, next: PiDocsMode): void => {
		mode = next;
		saveMode(mode);
		print(ctx, `pi-docs: ${mode}`);
	};

	pi.registerCommand("pi-docs", {
		description: "Control automatic Pi documentation injection (auto | on | off)",
		getArgumentCompletions: (prefix) => {
			const trimmed = prefix.trimStart();
			if (trimmed.includes(" ")) return null;
			const items = MODES.filter((m) => m.startsWith(trimmed)).map((m) => ({
				value: m,
				label: m,
				description: m === mode ? `current · ${MODE_HINTS[m]}` : MODE_HINTS[m],
			}));
			return items.length > 0 ? items : null;
		},
		handler: async (args, ctx) => {
			const arg = args.trim().split(/\s+/)[0] ?? "";
			if (arg) {
				const parsed = parseMode(arg);
				if (!parsed) return print(ctx, "Use: /pi-docs [auto | on | off]", "warning");
				return setMode(ctx, parsed);
			}
			if (!ctx.hasUI) return print(ctx, `pi-docs: ${mode}`);
			const picked = await ctx.ui.select(
				`pi-docs: ${mode}`,
				MODES.map((m) => `${m}${m === mode ? " (current)" : ""} — ${MODE_HINTS[m]}`),
			);
			const parsed = picked ? parseMode(picked.split(/\s+/)[0]) : undefined;
			if (parsed) setMode(ctx, parsed);
		},
	});

	pi.on("session_start", () => {
		mode = loadMode();
	});

	pi.on("context_with_system", (event) => {
		const messages = transformContextMessages(event.messages, mode);
		return messages ? { messages } : undefined;
	});
}
