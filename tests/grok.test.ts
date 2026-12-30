import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import grokPlugin from "../extensions/grok/index.ts";
import { IMAGE_ENTRY_TYPE } from "../extensions/grok/tools.ts";
import { createMockContext, createMockPi, useTempAgentDir, type TempAgentDir } from "./helpers.ts";

const XAI_MODEL = { provider: "xai", id: "grok-4.7", api: "openai-responses" };
const OTHER_MODEL = { provider: "anthropic", id: "claude-sonnet", api: "anthropic-messages" };
const PNG_B64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]).toString("base64");

describe("grok extension", () => {
	let temp: TempAgentDir;

	beforeEach(() => {
		temp = useTempAgentDir();
	});

	afterEach(() => {
		temp.restore();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("manages /grok subcommands, config persistence, completions, and non-UI status", async () => {
		const pi = createMockPi(["read", "web_search"]);
		grokPlugin(pi.api);
		const cmd = pi.commands.get("grok")!;
		const mock = createMockContext({ model: XAI_MODEL, hasUI: true });

		expect(cmd.getArgumentCompletions!("")?.map((c) => c.value)).toEqual([
			"usage",
			"tier",
			"web_search",
			"x_search",
			"image",
			"code_interpreter",
		]);
		expect(cmd.getArgumentCompletions!("tier ")?.map((c) => c.value)).toEqual(["tier default", "tier priority"]);
		expect(cmd.getArgumentCompletions!("image ")?.map((c) => c.value)).toEqual([
			"image auto",
			"image generate",
			"image edit",
			"image off",
		]);
		expect(cmd.getArgumentCompletions!("x_search ")?.map((c) => c.value)).toEqual(["x_search on", "x_search off"]);
		expect(cmd.getArgumentCompletions!("unknown ")).toBeNull();

		await cmd.handler("tier fast", mock.ctx);
		await cmd.handler("web_search off", mock.ctx);
		await cmd.handler("x_search false", mock.ctx);
		await cmd.handler("image edit", mock.ctx);
		await cmd.handler("code_interpreter on", mock.ctx);

		const saved = JSON.parse(readFileSync(join(temp.dir, "grok.json"), "utf8"));
		expect(saved).toEqual({
			tier: "priority",
			web_search: false,
			x_search: false,
			image: "edit",
			code_interpreter: true,
		});

		await cmd.handler("tier nope", mock.ctx);
		await cmd.handler("image nope", mock.ctx);
		await cmd.handler("code_interpreter nope", mock.ctx);
		await cmd.handler("unknown", mock.ctx);
		expect(mock.notifications.filter((n) => n.level === "warning")).toHaveLength(4);

		const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
		await cmd.handler("", createMockContext({ model: XAI_MODEL, hasUI: false }).ctx);
		expect(logSpy).toHaveBeenCalledWith(expect.stringContaining("tier: priority"));
	});

	it("supports interactive menu and /grok usage", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string) =>
				url.includes("/billing")
					? { ok: true, status: 200, json: async () => ({ config: { creditUsagePercent: 10 } }) }
					: { ok: true, status: 200, json: async () => ({ subscription_tier_display: "SuperGrok" }) },
			),
		);

		const pi = createMockPi();
		grokPlugin(pi.api);
		const cmd = pi.commands.get("grok")!;

		const mock = createMockContext({
			model: XAI_MODEL,
			hasUI: true,
			apiKeys: { "grok-4.7": "tok_ok" },
			selectQueue: ["usage · 10% used"],
		});
		await cmd.handler("", mock.ctx);
		expect(mock.notifications.some((n) => n.text.includes("SuperGrok") && n.text.includes("10% used"))).toBe(true);
	});

	it("suppresses local web_search on xai responses and restores on model switch", () => {
		const pi = createMockPi(["read", "web_search"]);
		grokPlugin(pi.api);

		const xai = createMockContext({ model: XAI_MODEL, hasUI: true });
		pi.emit("session_start", {}, xai.ctx);
		expect(pi.getActiveTools()).toEqual(["read"]);

		const other = createMockContext({ model: OTHER_MODEL, hasUI: true });
		pi.emit("model_select", {}, other.ctx);
		expect(pi.getActiveTools()).toEqual(["read", "web_search"]);
	});

	it("injects service_tier and server tools in before_provider_request without modifying system prompt", () => {
		writeFileSync(
			join(temp.dir, "grok.json"),
			JSON.stringify({ tier: "priority", web_search: true, x_search: true, image: "auto", code_interpreter: false }),
		);

		const pi = createMockPi(["read", "web_search"]);
		grokPlugin(pi.api);
		const xai = createMockContext({ model: XAI_MODEL }).ctx;

		const agentEvent = { systemPromptOptions: { sections: {} as Record<string, string> } };
		pi.emit("before_agent_start", agentEvent, xai);
		expect(pi.getActiveTools()).toEqual(["read"]);
		expect(agentEvent.systemPromptOptions.sections).toEqual({});

		const payload = pi.emit(
			"before_provider_request",
			{ payload: { model: "grok-4.7", tools: [{ type: "function", name: "web_search" }] } },
			xai,
		);
		expect(payload.service_tier).toBe("priority");
		expect(payload.tools).toEqual([
			{ type: "web_search" },
			{ type: "x_search" },
			{ type: "image_generation" },
		]);
	});

	it("strips server custom tool calls, saves generated images, updates assistant message, and persists entry", () => {
		const pi = createMockPi(["read", "bash"]);
		grokPlugin(pi.api);
		const xai = createMockContext({ model: XAI_MODEL }).ctx;

		pi.emit("turn_start", {}, xai);
		pi.emit(
			"provider_stream_event",
			{
				data: {
					type: "response.output_item.added",
					item: { type: "custom_tool_call", id: "it_1", call_id: "c_1", name: "x_semantic_search" },
				},
			},
			xai,
		);
		pi.emit(
			"provider_stream_event",
			{
				data: {
					type: "response.output_item.done",
					item: { type: "image_generation_call", id: "ig_55", prompt: "gold bar", result: PNG_B64 },
				},
			},
			xai,
		);
		pi.emit(
			"provider_stream_event",
			{
				data: {
					type: "response.output_item.done",
					item: { type: "message", id: "msg_55" },
				},
			},
			xai,
		);

		const ended = pi.emit(
			"message_end",
			{
				message: {
					role: "assistant",
					stopReason: "toolUse",
					content: [
						{ type: "toolCall", id: "c_1|it_1", name: "x_semantic_search" },
						{ type: "text", text: "Here is your gold bar." },
					],
				},
			},
			xai,
		);

		expect(ended.message.stopReason).toBe("stop");
		expect(ended.message.content).toHaveLength(1);
		expect(ended.message.content[0].text).toContain("Here is your gold bar.");
		expect(ended.message.content[0].text).toContain("[image:");

		pi.emit("turn_end", {}, xai);
		expect(pi.entries).toHaveLength(1);
		expect(pi.entries[0]?.customType).toBe(IMAGE_ENTRY_TYPE);
		expect((pi.entries[0]?.data as { anchorMessageId?: string }).anchorMessageId).toBe("msg_55");

		pi.emit("agent_end", {}, xai);
	});
});
