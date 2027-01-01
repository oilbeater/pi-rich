import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { ContextWithSystemEvent, ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

type ContextMessage = ContextWithSystemEvent["messages"][number];
type SystemMsg = Extract<ContextMessage, { role: "system" }>;
type UserMsg = Extract<ContextMessage, { role: "user" }>;

const ENTRY_TYPE = "pi-docs";
const MODES = ["auto", "on", "off"] as const;
type PiDocsMode = (typeof MODES)[number];
type SessionMatch = { kind: "native" } | { kind: "user"; userOrdinal: number; docs: string };

const MODE_HINTS: Record<PiDocsMode, string> = {
	auto: "strip Pi docs until conversation mentions Pi",
	on: "always keep native Pi docs",
	off: "always strip Pi docs",
};

const DEFAULT_PREAMBLE =
	"You are a coding assistant running inside pi, a coding agent harness. Help users inspect files, run commands, and modify code.";

const STRONG_PATTERN =
	/(?:^|[\s`"'(])(?:~\/\.pi\/|\.pi\/|PI_CODING_AGENT_DIR\b)|\b(?:pi-coding-agent|pi-tui|pi-ai|pi-package|ExtensionAPI|ExtensionContext|before_agent_start|context_with_system|before_provider_request|registerCommand|registerTool)\b|\bpi\.(?:on|registerCommand|registerTool|sendMessage|sendUserMessage|setActiveTools)\s*\(/i;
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
		return parseMode((JSON.parse(readFileSync(path, "utf8")) as { mode?: unknown })?.mode) ?? "auto";
	} catch {
		return "auto";
	}
}

function saveMode(mode: PiDocsMode): void {
	const path = configPath();
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, JSON.stringify({ mode }, null, 2) + "\n");
}

export function matchesPiDocsIntent(text: string): boolean {
	return Boolean(text) && (STRONG_PATTERN.test(text) || (PI_WORD.test(text) && PI_TOPIC.test(text)));
}

function extractUserText(message: UserMsg): string {
	if (typeof message.content === "string") return message.content;
	return message.content
		.filter((block) => block.type === "text")
		.map((block) => block.text)
		.join("\n");
}

function matchesLeadSystemIntent(lead: SystemMsg): boolean {
	const s = lead.sections;
	return [
		typeof lead.content === "string" ? lead.content : "",
		s?.preamble && s.preamble !== DEFAULT_PREAMBLE ? s.preamble : "",
		s?.addendum ?? "",
		s?.project_context ?? "",
	].some(matchesPiDocsIntent);
}

function parseSessionMatch(data: unknown): SessionMatch | null {
	if (!data || typeof data !== "object" || Array.isArray(data)) return null;
	const { kind, userOrdinal, docs } = data as Record<string, unknown>;
	if (kind === "native") return { kind: "native" };
	if (kind === "user" && typeof userOrdinal === "number" && Number.isInteger(userOrdinal) && userOrdinal > 0 && typeof docs === "string") {
		return { kind: "user", userOrdinal, docs };
	}
	return null;
}

function restoreMatch(ctx?: ExtensionContext): SessionMatch | null {
	const branch = ctx?.sessionManager?.getBranch?.() ?? [];
	for (let i = branch.length - 1; i >= 0; i--) {
		const entry = branch[i]!;
		if (entry.type === "compaction") return null;
		if (entry.type === "custom" && entry.customType === ENTRY_TYPE) {
			const parsed = parseSessionMatch(entry.data);
			if (parsed) return parsed;
		}
	}
	return null;
}

function findPiDocsMatch(messages: ContextMessage[], lead: SystemMsg, docs: string): SessionMatch | null {
	if (matchesLeadSystemIntent(lead)) return { kind: "native" };
	let userOrdinal = 0;
	for (let i = 1; i < messages.length; i++) {
		const msg = messages[i];
		if (msg?.role !== "user") continue;
		if (matchesPiDocsIntent(extractUserText(msg))) {
			return userOrdinal === 0 ? { kind: "native" } : { kind: "user", userOrdinal, docs };
		}
		userOrdinal++;
	}
	return null;
}

function applyPiDocsMatch(messages: ContextMessage[], lead: SystemMsg, match: SessionMatch | null): ContextMessage[] | undefined {
	if (match?.kind === "native") return undefined;
	const { docs: _removed, ...rest } = lead.sections!;
	const next = [...messages];
	next[0] = { ...lead, sections: rest };
	if (match?.kind === "user") {
		let seen = 0;
		for (let i = 1; i < next.length; i++) {
			const msg = next[i];
			if (msg?.role !== "user") continue;
			if (seen++ === match.userOrdinal) {
				next[i] =
					typeof msg.content === "string"
						? { ...msg, content: `${match.docs}\n\n${msg.content}` }
						: { ...msg, content: [{ type: "text", text: match.docs }, ...msg.content] };
				break;
			}
		}
	}
	return next;
}

function print(ctx: ExtensionContext, text: string, level: "info" | "warning" = "info"): void {
	if (ctx.hasUI) ctx.ui.notify(text, level);
	else console.log(text);
}

export default function piDocsPlugin(pi: ExtensionAPI) {
	let mode = loadMode();
	let matched: SessionMatch | null = null;

	const setMode = (ctx: ExtensionContext, next: PiDocsMode): void => {
		mode = next;
		saveMode(mode);
		matched = mode === "auto" ? restoreMatch(ctx) : null;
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

	pi.on("session_start", (_event, ctx) => {
		mode = loadMode();
		matched = restoreMatch(ctx);
	});
	pi.on("session_compact", (_event, ctx) => {
		matched = restoreMatch(ctx);
	});
	pi.on("session_tree", (_event, ctx) => {
		matched = restoreMatch(ctx);
	});

	pi.on("context_with_system", (event) => {
		if (mode === "on") return;
		const lead = event.messages[0];
		if (!lead || lead.role !== "system" || !lead.sections || typeof lead.sections.docs !== "string") return;
		if (mode === "off") return { messages: applyPiDocsMatch(event.messages, lead, null)! };
		if (matched === null) {
			matched = findPiDocsMatch(event.messages, lead, lead.sections.docs);
			if (matched !== null) pi.appendEntry(ENTRY_TYPE, matched);
		}
		const messages = applyPiDocsMatch(event.messages, lead, matched);
		return messages ? { messages } : undefined;
	});
}
