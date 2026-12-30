import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import minimaxPlugin from "../extensions/minimax/index.ts";
import { createMockContext, createMockPi, useTempAgentDir, type TempAgentDir } from "./helpers.ts";

const MINIMAX_ANTHROPIC = { provider: "minimax", id: "MiniMax-M2.7", api: "anthropic-messages" };
const MINIMAX_CN_ANTHROPIC = { provider: "minimax-cn", id: "MiniMax-M2.7", api: "anthropic-messages" };
const MINIMAX_RESPONSES = { provider: "minimax", id: "MiniMax-M2.7", api: "openai-responses" };
const MINIMAX_COMPLETIONS = { provider: "minimax", id: "MiniMax-M2.7", api: "openai-completions" };
const OTHER_MODEL = { provider: "anthropic", id: "claude-sonnet", api: "anthropic-messages" };

describe("minimax extension", () => {
	let temp: TempAgentDir;

	beforeEach(() => {
		temp = useTempAgentDir();
	});

	afterEach(() => {
		temp.restore();
		vi.restoreAllMocks();
	});

	it("loads defaults, reads minimax.json, and falls back on invalid json", () => {
		const pi = createMockPi();
		minimaxPlugin(pi.api);
		const ctx = createMockContext({ model: MINIMAX_ANTHROPIC }).ctx;

		const res1 = pi.emit("before_provider_request", { payload: { model: "MiniMax-M2.7", messages: [] } }, ctx);
		expect(res1.tools).toEqual([{ type: "web_search_20250305", name: "web_search" }]);

		writeFileSync(join(temp.dir, "minimax.json"), JSON.stringify({ web_search: "off" }));
		pi.emit("session_start", {}, ctx);
		const res2 = pi.emit("before_provider_request", { payload: { model: "MiniMax-M2.7", messages: [] } }, ctx);
		expect(res2).toBeUndefined();

		writeFileSync(join(temp.dir, "minimax.json"), "{not-valid-json");
		pi.emit("session_start", {}, ctx);
		const res3 = pi.emit("before_provider_request", { payload: { model: "MiniMax-M2.7", messages: [] } }, ctx);
		expect(res3.tools).toEqual([{ type: "web_search_20250305", name: "web_search" }]);
	});

	it("injects web_search_20250305 only for anthropic-messages on minimax and minimax-cn", () => {
		const pi = createMockPi();
		minimaxPlugin(pi.api);

		const cnRes = pi.emit(
			"before_provider_request",
			{ payload: { model: "MiniMax-M2.7", messages: [] } },
			createMockContext({ model: MINIMAX_CN_ANTHROPIC }).ctx,
		);
		expect(cnRes.tools).toEqual([{ type: "web_search_20250305", name: "web_search" }]);

		expect(
			pi.emit(
				"before_provider_request",
				{ payload: { model: "MiniMax-M2.7", input: [] } },
				createMockContext({ model: MINIMAX_RESPONSES }).ctx,
			),
		).toBeUndefined();

		expect(
			pi.emit(
				"before_provider_request",
				{ payload: { model: "MiniMax-M2.7", messages: [] } },
				createMockContext({ model: MINIMAX_COMPLETIONS }).ctx,
			),
		).toBeUndefined();

		expect(
			pi.emit(
				"before_provider_request",
				{ payload: { model: "claude-sonnet", messages: [] } },
				createMockContext({ model: OTHER_MODEL }).ctx,
			),
		).toBeUndefined();
	});

	it("suppresses local web_search on minimax models and restores on model change or toggle off", async () => {
		const pi = createMockPi(["read", "web_search"]);
		minimaxPlugin(pi.api);

		const mm = createMockContext({ model: MINIMAX_ANTHROPIC, hasUI: true });
		pi.emit("session_start", {}, mm.ctx);
		expect(pi.getActiveTools()).toEqual(["read"]);

		const other = createMockContext({ model: OTHER_MODEL, hasUI: true });
		pi.emit("model_select", {}, other.ctx);
		expect(pi.getActiveTools()).toEqual(["read", "web_search"]);

		const mmCn = createMockContext({ model: MINIMAX_CN_ANTHROPIC, hasUI: true });
		pi.emit("model_select", {}, mmCn.ctx);
		expect(pi.getActiveTools()).toEqual(["read"]);

		await pi.commands.get("minimax")!.handler("web_search off", mmCn.ctx);
		expect(pi.getActiveTools()).toEqual(["read", "web_search"]);
	});

	it("injects and clears system prompt guidance", async () => {
		const pi = createMockPi();
		minimaxPlugin(pi.api);
		const mm = createMockContext({ model: MINIMAX_ANTHROPIC, hasUI: true });
		const other = createMockContext({ model: OTHER_MODEL, hasUI: true });

		const event1 = { systemPromptOptions: { sections: {} as Record<string, string> } };
		pi.emit("before_agent_start", event1, mm.ctx);
		expect(event1.systemPromptOptions.sections.minimax_tools).toContain("web_search");

		pi.emit("before_agent_start", event1, other.ctx);
		expect(event1.systemPromptOptions.sections.minimax_tools).toBeUndefined();

		await pi.commands.get("minimax")!.handler("web_search off", mm.ctx);
		const event2 = { systemPromptOptions: { sections: { minimax_tools: "stale" } as Record<string, string> } };
		pi.emit("before_agent_start", event2, mm.ctx);
		expect(event2.systemPromptOptions.sections.minimax_tools).toBeUndefined();
	});

	it("deduplicates managed tools and strips external web_search only when web_search is enabled", async () => {
		const pi = createMockPi();
		minimaxPlugin(pi.api);
		const mm = createMockContext({ model: MINIMAX_ANTHROPIC, hasUI: true });

		const payload = {
			model: "MiniMax-M2.7",
			messages: [],
			tools: [
				{ name: "read", input_schema: { type: "object" } },
				{ name: "web_search", input_schema: { type: "object" } },
				{ type: "custom", name: "web_search", input_schema: { type: "object" } },
				{ type: "web_search_20250305", name: "web_search" },
			],
		};
		const res = pi.emit("before_provider_request", { payload }, mm.ctx);
		expect(res.tools).toEqual([
			{ name: "read", input_schema: { type: "object" } },
			{ type: "web_search_20250305", name: "web_search" },
		]);

		await pi.commands.get("minimax")!.handler("web_search off", mm.ctx);
		const stripped = pi.emit(
			"before_provider_request",
			{
				payload: {
					model: "MiniMax-M2.7",
					messages: [],
					tools: [{ type: "web_search_20250305", name: "web_search" }],
				},
			},
			mm.ctx,
		);
		expect(stripped.tools).toBeUndefined();

		const kept = pi.emit(
			"before_provider_request",
			{
				payload: {
					model: "MiniMax-M2.7",
					messages: [],
					tools: [{ name: "web_search", input_schema: { type: "object" } }],
				},
			},
			mm.ctx,
		);
		expect(kept).toBeUndefined();
	});

	it("handles /minimax command arguments, interactive menu, non-UI status, and completions", async () => {
		const pi = createMockPi();
		minimaxPlugin(pi.api);
		const cmd = pi.commands.get("minimax")!;

		expect(cmd.getArgumentCompletions!("")?.map((c) => c.value)).toEqual(["web_search"]);
		expect(cmd.getArgumentCompletions!("web_search ")?.map((c) => c.value)).toEqual([
			"web_search on",
			"web_search off",
		]);
		expect(cmd.getArgumentCompletions!("unknown ")).toBeNull();

		const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
		await cmd.handler("", createMockContext({ model: OTHER_MODEL, hasUI: false }).ctx);
		expect(logSpy).toHaveBeenCalledWith(expect.stringContaining("inactive until a MiniMax model"));

		await cmd.handler("web_search", createMockContext({ model: MINIMAX_ANTHROPIC, hasUI: false }).ctx);
		expect(logSpy).toHaveBeenCalledWith("minimax web_search: on");

		const uiMock = createMockContext({
			model: MINIMAX_ANTHROPIC,
			hasUI: true,
			selectQueue: ["web_search · on — native MiniMax web search", "off — disable web_search", undefined],
		});
		await cmd.handler("", uiMock.ctx);
		const saved = JSON.parse(readFileSync(join(temp.dir, "minimax.json"), "utf8"));
		expect(saved.web_search).toBe(false);

		await cmd.handler("web_search maybe", uiMock.ctx);
		await cmd.handler("bogus", uiMock.ctx);
		expect(uiMock.notifications.filter((n) => n.level === "warning")).toHaveLength(2);
	});
});
