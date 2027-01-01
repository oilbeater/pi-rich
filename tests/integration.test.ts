import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
	discoverAndLoadExtensions,
	ExtensionRunner,
	FooterComponent,
	initTheme,
	SessionManager,
	wrapRegisteredTools,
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
		expect(loaded.extensions).toHaveLength(6);

		const commands = loaded.extensions.flatMap((ext) => [...ext.commands.keys()]).sort();
		expect(commands).toEqual(["gemini", "grok", "minimax", "pi-docs", "rich"]);

		const tools = loaded.extensions.flatMap((ext) => [...ext.tools.keys()]).sort();
		expect(tools).toEqual(["bash", "edit", "read", "write"]);
	});

	it("wraps and executes oppi tools through real ExtensionRunner while preserving TUI renderers", async () => {
		const prevOutputDir = process.env.OPPI_OUTPUT_DIR;
		process.env.OPPI_OUTPUT_DIR = join(temp.dir, "oppi-output");
		try {
			const loaded = await discoverAndLoadExtensions([resolve("extensions/oppi/index.ts")], process.cwd(), temp.dir);
			expect(loaded.errors).toEqual([]);

			const runner = new ExtensionRunner(
				loaded.extensions,
				loaded.runtime,
				temp.dir,
				SessionManager.inMemory(),
				{} as any,
			);
			runner.bindCore({ getThinkingLevel: () => "off" } as any, { getModel: () => undefined } as any);

			const registered = runner.getAllRegisteredTools();
			for (const { definition } of registered) {
				expect(typeof definition.renderCall).toBe("function");
				expect(typeof definition.renderResult).toBe("function");
			}

			const wrapped = new Map(wrapRegisteredTools(registered, runner).map((tool) => [tool.name, tool]));
			const filePath = join(temp.dir, "hello.txt");

			const writeTool = wrapped.get("write")!;
			const writeArgs = writeTool.prepareArguments!({ file_path: filePath, contents: "hello\nworld\n" });
			const writeRes = await writeTool.execute("w1", writeArgs);
			expect((writeRes.content[0] as { text: string }).text).toBe(`Wrote ${filePath} (2 lines, 12 bytes).`);

			const editTool = wrapped.get("edit")!;
			const editArgs = editTool.prepareArguments!({
				file_path: filePath,
				old_string: "world",
				new_string: "oppi",
			});
			const editRes = await editTool.execute("e1", editArgs);
			expect((editRes.content[0] as { text: string }).text).toContain("Changed lines (- old, + new):");
			expect((editRes.content[0] as { text: string }).text).toContain("+2");

			const bashTool = wrapped.get("bash")!;
			const bashArgs = bashTool.prepareArguments!({ cmd: `cat '${filePath}'`, timeoutSeconds: "10" });
			const bashRes = await bashTool.execute("b1", bashArgs);
			expect((bashRes.content[0] as { text: string }).text).toBe("hello\noppi");
		} finally {
			if (prevOutputDir === undefined) delete process.env.OPPI_OUTPUT_DIR;
			else process.env.OPPI_OUTPUT_DIR = prevOutputDir;
		}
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

	it("dispatches context_with_system for pi-docs through real ExtensionRunner and persists match", async () => {
		const loaded = await discoverAndLoadExtensions([resolve("extensions/pi-docs/index.ts")], process.cwd(), temp.dir);
		expect(loaded.errors).toEqual([]);

		const sessionManager = SessionManager.inMemory();
		const runner = new ExtensionRunner(loaded.extensions, loaded.runtime, process.cwd(), sessionManager, {} as any);
		runner.bindCore(
			{ appendEntry: (type: string, data: unknown) => sessionManager.appendCustomEntry(type, data) } as any,
			{ getModel: () => undefined } as any,
		);

		const lead = {
			role: "system" as const,
			content: "",
			sections: { preamble: "You are a coding assistant.", docs: "<docs>\nPi docs\n</docs>" },
			timestamp: 1000,
		};
		const first = await runner.emitContext([lead, { role: "user", content: "Fix the CSS layout", timestamp: 2000 }]);
		expect((first[0] as any).sections.docs).toBeUndefined();

		const second = await runner.emitContext([
			lead,
			{ role: "user", content: "Fix the CSS layout", timestamp: 2000 },
			{ role: "user", content: "Now help me build a pi extension", timestamp: 3000 },
		]);
		expect(second).toHaveLength(3);
		expect((second[0] as any).sections.docs).toBeUndefined();
		expect((second[2] as any).content).toBe("<docs>\nPi docs\n</docs>\n\nNow help me build a pi extension");

		const persisted = sessionManager.getBranch().filter((e) => e.type === "custom" && e.customType === "pi-docs");
		expect(persisted).toHaveLength(1);
		expect((persisted[0] as any).data).toEqual({
			kind: "user",
			userOrdinal: 1,
			docs: "<docs>\nPi docs\n</docs>",
		});
	});
});
