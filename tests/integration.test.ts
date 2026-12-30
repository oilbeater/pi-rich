import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
	discoverAndLoadExtensions,
	ExtensionRunner,
	FooterComponent,
	initTheme,
	SessionManager,
} from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import grokPlugin from "../extensions/grok/index.ts";
import { createMockContext, createMockPi, useTempAgentDir, type TempAgentDir } from "./helpers.ts";

describe("pi runtime integration", () => {
	let temp: TempAgentDir;

	beforeEach(() => {
		temp = useTempAgentDir();
	});

	afterEach(() => {
		temp.restore();
	});

	it("loads all package.json extensions through Pi discoverAndLoadExtensions without errors", async () => {
		const pkg = JSON.parse(readFileSync(resolve("package.json"), "utf8")) as {
			pi: { extensions: string[] };
		};
		const paths = pkg.pi.extensions.map((p) => resolve(p));
		const loaded = await discoverAndLoadExtensions(paths, process.cwd(), temp.dir);

		expect(loaded.errors).toEqual([]);
		expect(loaded.extensions).toHaveLength(4);

		const commands = loaded.extensions.flatMap((ext) => [...ext.commands.keys()]).sort();
		expect(commands).toEqual(["gemini", "grok", "minimax", "rich"]);
	});

	it("dispatches before_provider_request through real ExtensionRunner", async () => {
		writeFileSync(
			join(temp.dir, "grok.json"),
			JSON.stringify({ tier: "priority", web_search: true, x_search: false, image: "off", code_interpreter: false }),
		);

		const loaded = await discoverAndLoadExtensions(
			[
				resolve("extensions/gemini/index.ts"),
				resolve("extensions/grok/index.ts"),
				resolve("extensions/minimax/index.ts"),
			],
			process.cwd(),
			temp.dir,
		);
		expect(loaded.errors).toEqual([]);

		let currentModel: any = { provider: "google-ai-ultra", id: "gemini-4-neon", api: "google-interactions" };
		const runner = new ExtensionRunner(
			loaded.extensions,
			loaded.runtime,
			process.cwd(),
			SessionManager.inMemory(),
			{} as any,
		);
		runner.bindCore({} as any, { getModel: () => currentModel } as any);

		const geminiPayload = (await runner.emitBeforeProviderRequest({
			model: "gemini-4-neon",
			tools: [{ type: "function", name: "web_search" }],
		})) as Record<string, unknown>;
		expect(geminiPayload.tools).toEqual([{ type: "google_search" }, { type: "url_context" }]);

		currentModel = { provider: "xai", id: "grok-4.7", api: "openai-responses" };
		const grokPayload = (await runner.emitBeforeProviderRequest({
			model: "grok-4.7",
			tools: [],
		})) as Record<string, unknown>;
		expect(grokPayload.service_tier).toBe("priority");
		expect(grokPayload.tools).toEqual([{ type: "web_search" }]);

		currentModel = { provider: "minimax", id: "MiniMax-M2.7", api: "anthropic-messages" };
		const minimaxPayload = (await runner.emitBeforeProviderRequest({
			model: "MiniMax-M2.7",
			messages: [],
			tools: [{ name: "web_search", input_schema: { type: "object" } }],
		})) as Record<string, unknown>;
		expect(minimaxPayload.tools).toEqual([{ type: "web_search_20250305", name: "web_search" }]);
	});

	it("patches real FooterComponent render for xai models and respects width", () => {
		initTheme();
		writeFileSync(join(temp.dir, "grok.json"), JSON.stringify({ tier: "priority" }));

		const pi = createMockPi();
		grokPlugin(pi.api);

		const xaiModel = { provider: "xai", id: "grok-4.7", api: "openai-responses", reasoning: false };
		pi.emit("session_start", {}, createMockContext({ model: xaiModel }).ctx);

		const makeFooter = (model: any) =>
			new FooterComponent(
				{
					state: { model, thinkingLevel: "off", messages: [] },
					sessionManager: SessionManager.inMemory(),
					modelRuntime: { isUsingSubscription: () => false },
					getContextUsage: () => undefined,
				} as any,
				{
					getGitBranch: () => "main",
					getExtensionStatuses: () => new Map(),
					getAvailableProviderCount: () => 1,
					onBranchChange: () => () => {},
				},
			);

		const xaiLines = makeFooter(xaiModel).render(100);
		expect(xaiLines[1]).toContain("grok-4.7 • priority");
		for (const line of xaiLines) expect(visibleWidth(line)).toBeLessThanOrEqual(100);

		const otherModel = { provider: "anthropic", id: "claude-sonnet", api: "anthropic-messages", reasoning: false };
		const otherLines = makeFooter(otherModel).render(100);
		expect(otherLines[1]).toContain("claude-sonnet");
		expect(otherLines[1]).not.toContain("• priority");
	});
});
