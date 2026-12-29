import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import geminiPlugin from "../extensions/gemini/index.ts";
import { createMockContext, createMockPi, useTempAgentDir, type TempAgentDir } from "./helpers.ts";

const GOOGLE_MODEL = { provider: "google-ai-ultra", id: "gemini-4-neon", api: "google-interactions" };
const OTHER_MODEL = { provider: "anthropic", id: "claude-sonnet", api: "anthropic-messages" };

describe("gemini extension", () => {
	let temp: TempAgentDir;

	beforeEach(() => {
		temp = useTempAgentDir();
	});

	afterEach(() => {
		temp.restore();
		vi.restoreAllMocks();
	});

	it("loads defaults, reads gemini.json, and falls back on invalid json", () => {
		const pi = createMockPi();
		geminiPlugin(pi.api);
		const ctx = createMockContext({ model: GOOGLE_MODEL }).ctx;

		const res1 = pi.emit("before_provider_request", { payload: { model: "gemini-4-neon" } }, ctx);
		expect(res1.tools).toEqual([{ type: "google_search" }, { type: "url_context" }]);

		writeFileSync(
			join(temp.dir, "gemini.json"),
			JSON.stringify({ google_search: "off", url_context: "false", code_execution: "on" }),
		);
		pi.emit("session_start", {}, ctx);
		const res2 = pi.emit("before_provider_request", { payload: { model: "gemini-4-neon" } }, ctx);
		expect(res2.tools).toEqual([{ type: "code_execution" }]);

		writeFileSync(join(temp.dir, "gemini.json"), "{not-valid-json");
		pi.emit("session_start", {}, ctx);
		const res3 = pi.emit("before_provider_request", { payload: { model: "gemini-4-neon" } }, ctx);
		expect(res3.tools).toEqual([{ type: "google_search" }, { type: "url_context" }]);
	});

	it("suppresses local web_search on google-interactions and restores on model change or toggle off", async () => {
		const pi = createMockPi(["read", "web_search"]);
		geminiPlugin(pi.api);

		const google = createMockContext({ model: GOOGLE_MODEL, hasUI: true });
		pi.emit("session_start", {}, google.ctx);
		expect(pi.getActiveTools()).toEqual(["read"]);

		const other = createMockContext({ model: OTHER_MODEL, hasUI: true });
		pi.emit("model_select", {}, other.ctx);
		expect(pi.getActiveTools()).toEqual(["read", "web_search"]);

		pi.emit("model_select", {}, google.ctx);
		expect(pi.getActiveTools()).toEqual(["read"]);

		await pi.commands.get("gemini")!.handler("google_search off", google.ctx);
		expect(pi.getActiveTools()).toEqual(["read", "web_search"]);
	});

	it("injects and clears system prompt guidance", async () => {
		const pi = createMockPi();
		geminiPlugin(pi.api);
		const google = createMockContext({ model: GOOGLE_MODEL, hasUI: true });
		const other = createMockContext({ model: OTHER_MODEL, hasUI: true });

		const event1 = { systemPromptOptions: { sections: {} as Record<string, string> } };
		pi.emit("before_agent_start", event1, google.ctx);
		expect(event1.systemPromptOptions.sections.gemini_tools).toContain("google_search, url_context");

		pi.emit("before_agent_start", event1, other.ctx);
		expect(event1.systemPromptOptions.sections.gemini_tools).toBeUndefined();

		await pi.commands.get("gemini")!.handler("google_search off", google.ctx);
		await pi.commands.get("gemini")!.handler("url_context off", google.ctx);
		const event2 = { systemPromptOptions: { sections: { gemini_tools: "stale" } as Record<string, string> } };
		pi.emit("before_agent_start", event2, google.ctx);
		expect(event2.systemPromptOptions.sections.gemini_tools).toBeUndefined();
	});

	it("deduplicates managed tools and strips external web_search only when google_search is enabled", async () => {
		const pi = createMockPi();
		geminiPlugin(pi.api);
		const google = createMockContext({ model: GOOGLE_MODEL, hasUI: true });

		const payload = {
			model: "gemini-4-neon",
			tools: [
				{ type: "function", name: "read" },
				{ type: "function", name: "web_search" },
				{ type: "function", function: { name: "web_search" } },
				{ type: "google_search" },
			],
		};
		const res = pi.emit("before_provider_request", { payload }, google.ctx);
		expect(res.tools).toEqual([
			{ type: "function", name: "read" },
			{ type: "google_search" },
			{ type: "url_context" },
		]);

		await pi.commands.get("gemini")!.handler("google_search off", google.ctx);
		await pi.commands.get("gemini")!.handler("url_context off", google.ctx);
		const stripped = pi.emit(
			"before_provider_request",
			{ payload: { model: "gemini-4-neon", tools: [{ type: "google_search" }] } },
			google.ctx,
		);
		expect(stripped.tools).toBeUndefined();

		const kept = pi.emit(
			"before_provider_request",
			{ payload: { model: "gemini-4-neon", tools: [{ type: "function", name: "web_search" }] } },
			google.ctx,
		);
		expect(kept).toBeUndefined();

		expect(
			pi.emit("before_provider_request", { payload: { model: "claude" } }, createMockContext({ model: OTHER_MODEL }).ctx),
		).toBeUndefined();
	});

	it("handles /gemini command arguments, interactive menu, non-UI status, and completions", async () => {
		const pi = createMockPi();
		geminiPlugin(pi.api);
		const cmd = pi.commands.get("gemini")!;

		expect(cmd.getArgumentCompletions!("")?.map((c) => c.value)).toEqual([
			"google_search",
			"url_context",
			"code_execution",
		]);
		expect(cmd.getArgumentCompletions!("code_execution ")?.map((c) => c.value)).toEqual([
			"code_execution on",
			"code_execution off",
		]);
		expect(cmd.getArgumentCompletions!("unknown ")).toBeNull();

		const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
		await cmd.handler("", createMockContext({ model: OTHER_MODEL, hasUI: false }).ctx);
		expect(logSpy).toHaveBeenCalledWith(expect.stringContaining("inactive until a Google Interactions model"));

		const uiMock = createMockContext({
			model: GOOGLE_MODEL,
			hasUI: true,
			selectQueue: ["code_execution · off — disable code execution", "on — server-side Python sandbox", undefined],
		});
		await cmd.handler("", uiMock.ctx);
		const saved = JSON.parse(readFileSync(join(temp.dir, "gemini.json"), "utf8"));
		expect(saved.code_execution).toBe(true);

		await cmd.handler("code_execution maybe", uiMock.ctx);
		await cmd.handler("bogus", uiMock.ctx);
		expect(uiMock.notifications.filter((n) => n.level === "warning")).toHaveLength(2);
	});
});
