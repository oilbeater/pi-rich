import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	applyServerToolsPayload,
	buildGuidance,
	extractStreamActivity,
	hydrateSessionImages,
	IMAGE_ENTRY_TYPE,
	isXaiResponses,
	MAX_REPLAY_IMAGES,
	registerImageRenderer,
	saveGeneratedImage,
	type GeneratedImage,
	type GrokToolsConfig,
} from "../extensions/grok/tools.ts";
import { createMockContext, createMockPi, useTempAgentDir, type TempAgentDir } from "./helpers.ts";

const XAI_MODEL = { provider: "xai", id: "grok-4.7", api: "openai-responses" } as any;
const XAI_CHAT = { provider: "xai", id: "grok-4.7", api: "openai-completions" } as any;

const PNG_B64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]).toString("base64");
const WEBP_B64 = Buffer.from("RIFF1234WEBPdata").toString("base64");
const JPG_B64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]).toString("base64");

describe("grok tools", () => {
	let temp: TempAgentDir;

	beforeEach(() => {
		temp = useTempAgentDir();
	});

	afterEach(() => {
		temp.restore();
	});

	it("identifies xai openai-responses models and builds guidance", () => {
		expect(isXaiResponses(XAI_MODEL)).toBe(true);
		expect(isXaiResponses(XAI_CHAT)).toBe(false);
		expect(isXaiResponses(undefined)).toBe(false);

		const allOff: GrokToolsConfig = { web_search: false, x_search: false, image: "off", code_interpreter: false };
		expect(buildGuidance(XAI_MODEL, allOff)).toBeUndefined();

		const full: GrokToolsConfig = { web_search: true, x_search: true, image: "edit", code_interpreter: true };
		const guidance = buildGuidance(XAI_MODEL, full);
		expect(guidance).toContain("web_search, x_search, image_generation(edit), code_interpreter");
	});

	it("saves generated images with detected format and edit/gen filename prefix", () => {
		const png = saveGeneratedImage(temp.dir, "ig_123", "a cat", PNG_B64);
		expect(png.mimeType).toBe("image/png");
		expect(png.isEdit).toBe(false);
		expect(png.filePath.endsWith("_gen_ig_123.png")).toBe(true);
		expect(existsSync(png.filePath)).toBe(true);

		const webp = saveGeneratedImage(temp.dir, "ie_999", "edit cat", WEBP_B64);
		expect(webp.mimeType).toBe("image/webp");
		expect(webp.isEdit).toBe(true);
		expect(webp.filePath.endsWith("_edit_ie_999.webp")).toBe(true);

		const jpg = saveGeneratedImage(temp.dir, "ig_jpg", "dog", JPG_B64);
		expect(jpg.mimeType).toBe("image/jpeg");
		expect(jpg.filePath.endsWith(".jpg")).toBe(true);
	});

	it("injects server tools, strips duplicates/external web_search, and replays anchored/unanchored images", () => {
		const img1 = saveGeneratedImage(temp.dir, "ig_1", "first", PNG_B64);
		img1.anchorMessageId = "msg_1";
		const img2 = saveGeneratedImage(temp.dir, "ig_2", "second", JPG_B64);

		const config: GrokToolsConfig = { web_search: true, x_search: false, image: "generate", code_interpreter: true };
		const payload = {
			model: "grok-4.7",
			tools: [
				{ type: "function", name: "read" },
				{ type: "function", name: "web_search" },
				{ type: "code_interpreter" },
			],
			input: [
				{ type: "message", role: "user", content: "draw" },
				{ type: "message", role: "assistant", id: "msg_1", content: "done" },
				{ type: "message", role: "user", content: "edit it" },
			],
		};

		const next = applyServerToolsPayload(payload, XAI_MODEL, config, [img1, img2]);
		expect(next?.tools).toEqual([
			{ type: "function", name: "read" },
			{ type: "web_search" },
			{ type: "image_generation", action: "generate" },
			{ type: "code_interpreter" },
		]);

		const input = next?.input as Array<Record<string, unknown>>;
		expect(input[1]).toMatchObject({ type: "image_generation_call", id: "ig_1", result: PNG_B64 });
		expect(input[2]).toMatchObject({ type: "message", id: "msg_1" });
		expect(input[3]).toMatchObject({ type: "image_generation_call", id: "ig_2", result: JPG_B64 });
		expect(input[4]).toMatchObject({ type: "message", role: "user", content: "edit it" });
	});

	it("extracts stream activity for messages, images, and server custom tool calls", () => {
		const localTools = new Set(["read", "bash"]);

		expect(
			extractStreamActivity(
				{ type: "response.output_item.done", item: { type: "message", id: "msg_42" } },
				localTools,
			),
		).toEqual({ completedMessageId: "msg_42" });

		expect(
			extractStreamActivity(
				{
					type: "response.output_item.done",
					item: { type: "image_generation_call", id: "ig_7", prompt: "sun", result: PNG_B64 },
				},
				localTools,
			),
		).toEqual({ completedImage: { id: "ig_7", prompt: "sun", result: PNG_B64 } });

		expect(
			extractStreamActivity(
				{
					type: "response.output_item.added",
					item: { type: "custom_tool_call", id: "it_1", call_id: "call_1", name: "x_keyword_search" },
				},
				localTools,
			),
		).toEqual({ serverToolCallId: "call_1|it_1" });

		expect(
			extractStreamActivity(
				{
					type: "response.output_item.added",
					item: { type: "custom_tool_call", id: "it_2", call_id: "call_2", name: "bash" },
				},
				localTools,
			),
		).toBeUndefined();
	});

	it("hydrates up to MAX_REPLAY_IMAGES from session branch", () => {
		const branch = [
			{ type: "message", message: { role: "user" } },
			{ type: "custom", customType: IMAGE_ENTRY_TYPE, data: { id: "ig_1", filePath: "/a.png" } },
			{ type: "custom", customType: IMAGE_ENTRY_TYPE, data: { id: "ig_2", filePath: "/b.png" } },
			{ type: "custom", customType: IMAGE_ENTRY_TYPE, data: { id: "ig_3", filePath: "/c.png", isEdit: true } },
			{ type: "custom", customType: IMAGE_ENTRY_TYPE, data: { id: 123 } },
		];
		const hydrated = hydrateSessionImages(createMockContext({ branch }).ctx);
		expect(hydrated).toHaveLength(MAX_REPLAY_IMAGES);
		expect(hydrated.map((i) => i.id)).toEqual(["ig_2", "ig_3"]);
		expect(hydrated[1]?.isEdit).toBe(true);
	});

	it("renders image entries in collapsed, expanded, and missing-data states", () => {
		const pi = createMockPi();
		registerImageRenderer(pi.api);
		const renderer = pi.renderers.get(IMAGE_ENTRY_TYPE)!;
		const theme = { fg: (_c: string, s: string) => s, bg: (_c: string, s: string) => s };
		const opts = { expanded: false, keyHint: () => "ctrl+o" };

		const missing = renderer({ data: undefined }, opts, theme);
		expect(missing.render(80).join("\n")).toContain("missing data");

		const saved = saveGeneratedImage(temp.dir, "ig_render", "golden dragon", PNG_B64);
		const collapsed = renderer({ data: saved }, opts, theme);
		const collapsedText = collapsed.render(80).join("\n");
		expect(collapsedText).toContain("[image]");
		expect(collapsedText).not.toContain("golden dragon");

		const expanded = renderer({ data: saved }, { ...opts, expanded: true }, theme);
		expect(expanded.render(80).join("\n")).toContain("golden dragon");

		const broken: GeneratedImage = { ...saved, filePath: join(temp.dir, "missing.png") };
		expect(renderer({ data: broken }, opts, theme).render(80).join("\n")).toContain("[image]");
		expect(readFileSync(saved.filePath).length).toBeGreaterThan(0);

		writeFileSync(join(temp.dir, "dir-placeholder"), "");
	});
});
