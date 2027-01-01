import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ContextWithSystemEvent } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import piDocsPlugin, { matchesPiDocsIntent } from "../extensions/pi-docs/index.ts";
import { createMockContext, createMockPi, useTempAgentDir, type TempAgentDir } from "./helpers.ts";

type ContextMessage = ContextWithSystemEvent["messages"][number];

const DOCS_SECTION = "<docs>\nPi documentation\n- Main documentation: /pi/README.md\n</docs>";
const DEFAULT_PREAMBLE =
	"You are a coding assistant running inside pi, a coding agent harness. Help users inspect files, run commands, and modify code.";

function makeSystem(withDocs = true, extraSections: Record<string, string> = {}): ContextMessage {
	return {
		role: "system",
		content: "",
		sections: withDocs
			? { preamble: DEFAULT_PREAMBLE, tools: "<tools>read</tools>", docs: DOCS_SECTION, ...extraSections }
			: { preamble: DEFAULT_PREAMBLE, tools: "<tools>read</tools>", ...extraSections },
		timestamp: 1000,
	};
}

function makeUser(
	content: string | Array<{ type: "text"; text: string } | { type: "image"; data: string; mimeType: string }>,
	timestamp = 2000,
): ContextMessage {
	return { role: "user", content, timestamp } as ContextMessage;
}

function makeAssistant(text: string, timestamp = 3000): ContextMessage {
	return {
		role: "assistant",
		content: [{ type: "text", text }],
		api: "anthropic-messages",
		provider: "anthropic",
		model: "claude-sonnet",
		usage: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 0,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "stop",
		timestamp,
	};
}

describe("pi-docs extension", () => {
	let temp: TempAgentDir;

	beforeEach(() => {
		temp = useTempAgentDir();
	});

	afterEach(() => {
		temp.restore();
		vi.restoreAllMocks();
	});

	it("matches Pi harness intents and ignores unrelated words", () => {
		expect(matchesPiDocsIntent("帮我写一个 pi 插件")).toBe(true);
		expect(matchesPiDocsIntent("How do I write a Pi extension?")).toBe(true);
		expect(matchesPiDocsIntent("Check ~/.pi/agent/settings.json")).toBe(true);
		expect(matchesPiDocsIntent("Use before_agent_start in ExtensionAPI")).toBe(true);
		expect(matchesPiDocsIntent("pi.registerCommand('foo', ...)")).toBe(true);
		expect(matchesPiDocsIntent("Update @earendil-works/pi-coding-agent")).toBe(true);
		expect(matchesPiDocsIntent("配置 pi 的系统提示词")).toBe(true);

		expect(matchesPiDocsIntent("")).toBe(false);
		expect(matchesPiDocsIntent("Fix the REST API endpoint and pipe output")).toBe(false);
		expect(matchesPiDocsIntent("Calculate Math.PI * r * r in extension")).toBe(false);
		expect(matchesPiDocsIntent("What is the value of pi?")).toBe(false);
		expect(matchesPiDocsIntent("Add a new React component and unit test")).toBe(false);
	});

	it("strips docs on non-Pi first turn and keeps prefix immutable across non-Pi turns", () => {
		const pi = createMockPi();
		piDocsPlugin(pi.api);

		const sys = makeSystem(true);
		const turn1 = [sys, makeUser("Refactor the SQL query")];
		const res1 = pi.emit("context_with_system", { messages: turn1 });

		expect(res1.messages).toHaveLength(2);
		expect((res1.messages[0] as any).sections.docs).toBeUndefined();
		expect((res1.messages[0] as any).sections.tools).toBe("<tools>read</tools>");
		expect((sys as any).sections.docs).toBe(DOCS_SECTION);

		const turn2 = [sys, makeUser("Refactor the SQL query"), makeAssistant("Done"), makeUser("Now add indexes")];
		const res2 = pi.emit("context_with_system", { messages: turn2 });
		expect(res2.messages).toHaveLength(4);
		expect((res2.messages[0] as any).sections.docs).toBeUndefined();
	});

	it("keeps native docs untouched when first turn mentions Pi", () => {
		const pi = createMockPi();
		piDocsPlugin(pi.api);

		const turn1 = [makeSystem(true), makeUser("Help me build a pi extension")];
		expect(pi.emit("context_with_system", { messages: turn1 })).toBeUndefined();

		const turn2 = [
			makeSystem(true),
			makeUser("Help me build a pi extension"),
			makeAssistant("Sure"),
			makeUser("Now write a unit test"),
		];
		expect(pi.emit("context_with_system", { messages: turn2 })).toBeUndefined();
	});

	it("keeps native docs when project_context (AGENTS.md), addendum, or custom preamble matches Pi intent", () => {
		const pi = createMockPi();
		piDocsPlugin(pi.api);

		const withAgents = makeSystem(true, {
			project_context: "<project_context>\nBuilt against @earendil-works/pi-coding-agent\n</project_context>",
		});
		expect(pi.emit("context_with_system", { messages: [withAgents, makeUser("Refactor helper")] })).toBeUndefined();

		const withAddendum = makeSystem(true, {
			addendum: "<addendum>\nAlways follow Pi extension conventions.\n</addendum>",
		});
		pi.emit("session_start", {});
		expect(pi.emit("context_with_system", { messages: [withAddendum, makeUser("Fix typo")] })).toBeUndefined();

		const withCustomPreamble = makeSystem(true, {
			preamble: "You are a Pi plugin development specialist.",
		});
		pi.emit("session_start", {});
		expect(
			pi.emit("context_with_system", { messages: [withCustomPreamble, makeUser("Fix typo")] }),
		).toBeUndefined();

		const withGlobalSkills = makeSystem(true, {
			skills: "<skills>\n<location>/Users/me/.pi/agent/skills/demo/SKILL.md</location>\n</skills>",
		});
		pi.emit("session_start", {});
		const stripped = pi.emit("context_with_system", { messages: [withGlobalSkills, makeUser("Fix typo")] });
		expect((stripped.messages[0] as any).sections.docs).toBeUndefined();
	});

	it("prepends docs to the first matching mid-conversation user turn without mutating history or duplicating", () => {
		const pi = createMockPi();
		piDocsPlugin(pi.api);

		const u1 = makeUser("Explain TCP slow start", 2000);
		const a1 = makeAssistant("TCP slow start...", 3000);
		const u2 = makeUser([{ type: "text", text: "顺便帮我写个 pi 扩展" }], 4000);
		const a2 = makeAssistant("Here is the extension...", 5000);
		const u3 = makeUser("再帮我看看 pi theme 怎么写", 6000);

		const r1 = pi.emit("context_with_system", { messages: [makeSystem(true), u1] });
		expect((r1.messages[0] as any).sections.docs).toBeUndefined();

		const r2 = pi.emit("context_with_system", { messages: [makeSystem(true), u1, a1, u2] });
		expect(r2.messages).toHaveLength(4);
		expect((r2.messages[0] as any).sections.docs).toBeUndefined();
		expect(r2.messages[1]).toBe(u1);
		expect(r2.messages[2]).toBe(a1);
		expect(r2.messages[3]).toEqual({
			role: "user",
			content: [{ type: "text", text: DOCS_SECTION }, { type: "text", text: "顺便帮我写个 pi 扩展" }],
			timestamp: 4000,
		});
		expect((u2 as any).content).toEqual([{ type: "text", text: "顺便帮我写个 pi 扩展" }]);

		const r3 = pi.emit("context_with_system", { messages: [makeSystem(true), u1, a1, u2, a2, u3] });
		expect(r3.messages).toHaveLength(6);
		expect(r3.messages.slice(0, 4)).toEqual(r2.messages);
		expect(r3.messages[4]).toBe(a2);
		expect(r3.messages[5]).toBe(u3);
		expect(pi.entries).toEqual([
			{ customType: "pi-docs", data: { kind: "user", userOrdinal: 1, docs: DOCS_SECTION } },
		]);
	});

	it("persists match to session entries, restores exact docs on resume, and clears across compaction", () => {
		const pi = createMockPi();
		piDocsPlugin(pi.api);

		const savedDocs = "<docs>\nPi docs v1.12.0\n</docs>";
		const u1 = makeUser("Hello", 2000);
		const a1 = makeAssistant("Hi", 3000);
		const u2 = makeUser("How do Pi themes work?", 4000);

		const resumedCtx = createMockContext({
			branch: [{ type: "custom", customType: "pi-docs", data: { kind: "user", userOrdinal: 1, docs: savedDocs } }],
		}).ctx;
		pi.emit("session_start", {}, resumedCtx);

		const resumed = pi.emit("context_with_system", {
			messages: [makeSystem(true), u1, a1, makeUser("Unrelated follow-up", 4000)],
		});
		expect((resumed.messages[0] as any).sections.docs).toBeUndefined();
		expect((resumed.messages[3] as any).content).toBe(`${savedDocs}\n\nUnrelated follow-up`);
		expect(pi.entries).toEqual([]);

		const compactedCtx = createMockContext({
			branch: [
				{ type: "custom", customType: "pi-docs", data: { kind: "user", userOrdinal: 1, docs: savedDocs } },
				{ type: "compaction", summary: "earlier summary" },
			],
		}).ctx;
		pi.emit("session_compact", {}, compactedCtx);
		const afterCompact = pi.emit("context_with_system", {
			messages: [makeSystem(true), makeUser("Continue")],
		});
		expect((afterCompact.messages[0] as any).sections.docs).toBeUndefined();
		expect((afterCompact.messages[1] as any).content).toBe("Continue");

		pi.emit("session_tree", {}, createMockContext({ branch: [] }).ctx);
		const rewound = pi.emit("context_with_system", { messages: [makeSystem(true), u1, a1, makeUser("Continue")] });
		expect((rewound.messages[0] as any).sections.docs).toBeUndefined();
		expect((rewound.messages[3] as any).content).toBe("Continue");

		const nativeCtx = createMockContext({
			branch: [{ type: "custom", customType: "pi-docs", data: { kind: "native" } }],
		}).ctx;
		pi.emit("session_start", {}, nativeCtx);
		expect(
			pi.emit("context_with_system", {
				messages: [makeSystem(true), makeUser("Completely unrelated")],
			}),
		).toBeUndefined();

		pi.emit("session_start", {}, createMockContext({ branch: [] }).ctx);
		const fresh = pi.emit("context_with_system", {
			messages: [makeSystem(true), u1, a1, u2],
		});
		expect((fresh.messages[3] as any).content).toBe(`${DOCS_SECTION}\n\nHow do Pi themes work?`);
		expect(pi.entries).toEqual([
			{ customType: "pi-docs", data: { kind: "user", userOrdinal: 1, docs: DOCS_SECTION } },
		]);
	});

	it("is a no-op when lead system message has no docs section or when mode is on/off", () => {
		const pi = createMockPi();
		piDocsPlugin(pi.api);

		expect(
			pi.emit("context_with_system", { messages: [makeSystem(false), makeUser("Hello")] }),
		).toBeUndefined();

		expect(
			pi.emit("context_with_system", { messages: [makeSystem(true)] }).messages[0].sections.docs,
		).toBeUndefined();

		writeFileSync(join(temp.dir, "pi-docs.json"), JSON.stringify({ mode: "on" }));
		pi.emit("session_start", {});
		expect(
			pi.emit("context_with_system", { messages: [makeSystem(true), makeUser("Hello")] }),
		).toBeUndefined();

		writeFileSync(join(temp.dir, "pi-docs.json"), JSON.stringify({ mode: "off" }));
		pi.emit("session_start", {});
		const offRes = pi.emit("context_with_system", {
			messages: [makeSystem(true), makeUser("Write a Pi extension with ExtensionAPI")],
		});
		expect((offRes.messages[0] as any).sections.docs).toBeUndefined();

		writeFileSync(join(temp.dir, "pi-docs.json"), "{broken-json");
		pi.emit("session_start", {});
		expect(
			pi.emit("context_with_system", { messages: [makeSystem(true), makeUser("Write a Pi extension")] }),
		).toBeUndefined();
	});

	it("handles /pi-docs command arguments, interactive menu, non-UI status, and completions", async () => {
		const pi = createMockPi();
		piDocsPlugin(pi.api);
		const cmd = pi.commands.get("pi-docs")!;

		expect(cmd.getArgumentCompletions!("")?.map((c) => c.value)).toEqual(["auto", "on", "off"]);
		expect(cmd.getArgumentCompletions!("o")?.map((c) => c.value)).toEqual(["on", "off"]);
		expect(cmd.getArgumentCompletions!("auto ")).toBeNull();
		expect(cmd.getArgumentCompletions!("zzz")).toBeNull();

		const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
		await cmd.handler("", createMockContext({ hasUI: false }).ctx);
		expect(logSpy).toHaveBeenCalledWith("pi-docs: auto");

		const uiMock = createMockContext({ hasUI: true, selectQueue: ["off — always strip Pi docs"] });
		await cmd.handler("", uiMock.ctx);
		expect(JSON.parse(readFileSync(join(temp.dir, "pi-docs.json"), "utf8"))).toEqual({ mode: "off" });

		await cmd.handler("on", uiMock.ctx);
		expect(JSON.parse(readFileSync(join(temp.dir, "pi-docs.json"), "utf8"))).toEqual({ mode: "on" });

		await cmd.handler("bogus", uiMock.ctx);
		expect(uiMock.notifications.filter((n) => n.level === "warning")).toHaveLength(1);
	});
});
