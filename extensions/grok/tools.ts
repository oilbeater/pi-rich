import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Box, Image, Spacer, Text } from "@earendil-works/pi-tui";

export const IMAGE_MODES = ["auto", "generate", "edit", "off"] as const;
export type ImageMode = (typeof IMAGE_MODES)[number];

export interface GrokToolsConfig {
	web_search: boolean;
	x_search: boolean;
	image: ImageMode;
	code_interpreter: boolean;
	imageDir?: string;
}

export const IMAGE_ENTRY_TYPE = "xai-generated-image";
export const MAX_REPLAY_IMAGES = 2;

const MANAGED_TOOLS = new Set(["web_search", "x_search", "image_generation", "code_interpreter"]);

export interface GeneratedImage {
	id: string;
	isEdit: boolean;
	prompt: string;
	filePath: string;
	mimeType: string;
	bytes: number;
	anchorMessageId?: string;
}

export interface StreamActivity {
	serverToolCallId?: string;
	completedImage?: { id: string; prompt: string; result: string };
	completedMessageId?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value);
}

export function isXaiResponses(model: ExtensionContext["model"]): boolean {
	return model?.provider === "xai" && model.api === "openai-responses";
}

function isExternalWebSearch(tool: unknown): boolean {
	if (!isRecord(tool)) return false;
	if (tool.type === "function" && tool.name === "web_search") return true;
	return isRecord(tool.function) && tool.function.name === "web_search";
}

export function buildGuidance(model: ExtensionContext["model"], config: GrokToolsConfig): string | undefined {
	if (!isXaiResponses(model)) return undefined;
	const enabled: string[] = [];
	if (config.web_search) enabled.push("web_search");
	if (config.x_search) enabled.push("x_search");
	if (config.image !== "off") enabled.push(`image_generation(${config.image})`);
	if (config.code_interpreter) enabled.push("code_interpreter");
	if (enabled.length === 0) return undefined;
	return `Native xAI server tools enabled: ${enabled.join(", ")}. Use them directly; cite URLs inline and treat generated images as auto-saved and displayed.`;
}

export function applyServerToolsPayload(
	payload: Record<string, unknown>,
	model: ExtensionContext["model"],
	config: GrokToolsConfig,
	historyImages: readonly GeneratedImage[],
): Record<string, unknown> | undefined {
	if (!isXaiResponses(model)) return undefined;
	if (!("model" in payload) && !("input" in payload)) return undefined;

	const injected: Record<string, unknown>[] = [];
	if (config.web_search) injected.push({ type: "web_search" });
	if (config.x_search) injected.push({ type: "x_search" });
	if (config.image !== "off") {
		injected.push(
			config.image === "auto"
				? { type: "image_generation" }
				: { type: "image_generation", action: config.image },
		);
	}
	if (config.code_interpreter) injected.push({ type: "code_interpreter" });
	if (injected.length === 0) return undefined;

	const existing = Array.isArray(payload.tools) ? payload.tools : [];
	const filtered = existing.filter(
		(t) =>
			!(isRecord(t) && typeof t.type === "string" && MANAGED_TOOLS.has(t.type)) &&
			!(config.web_search && isExternalWebSearch(t)),
	);
	const next: Record<string, unknown> = { ...payload, tools: [...filtered, ...injected] };

	if (config.image !== "off" && Array.isArray(payload.input) && historyImages.length > 0) {
		next.input = buildReplayInput(payload.input, historyImages);
	}
	return next;
}

function detectImageFormat(buf: Buffer): { ext: string; mimeType: string } {
	if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
		return { ext: ".png", mimeType: "image/png" };
	}
	if (
		buf.length >= 12 &&
		buf.subarray(0, 4).toString("ascii") === "RIFF" &&
		buf.subarray(8, 12).toString("ascii") === "WEBP"
	) {
		return { ext: ".webp", mimeType: "image/webp" };
	}
	return { ext: ".jpg", mimeType: "image/jpeg" };
}

export function saveGeneratedImage(
	outputDir: string,
	id: string,
	prompt: string,
	base64: string,
): GeneratedImage {
	const buf = Buffer.from(base64, "base64");
	const { ext, mimeType } = detectImageFormat(buf);
	mkdirSync(outputDir, { recursive: true });
	const stamp = new Date().toISOString().replace(/[:.]/g, "-");
	const suffix = id.replace(/[^a-zA-Z0-9_-]/g, "").slice(-16) || "img";
	const filePath = join(outputDir, `${stamp}_${id.startsWith("ie_") ? "edit" : "gen"}_${suffix}${ext}`);
	writeFileSync(filePath, buf);
	return { id, isEdit: id.startsWith("ie_"), prompt, filePath, mimeType, bytes: buf.length };
}

function isServerCustomTool(name: string): boolean {
	const n = name.toLowerCase();
	return (
		n.startsWith("x_") ||
		n === "view_x_video" ||
		n.startsWith("web_") ||
		n === "browse_page" ||
		n === "view_image" ||
		n.includes("code_execution") ||
		n.includes("code_interpreter")
	);
}

export function extractStreamActivity(
	data: unknown,
	activeLocalTools: ReadonlySet<string>,
): StreamActivity | undefined {
	if (!isRecord(data)) return undefined;
	const type = typeof data.type === "string" ? data.type : "";
	if (type !== "response.output_item.added" && type !== "response.output_item.done") return undefined;

	const item = data.item;
	if (!isRecord(item)) return undefined;
	const itemType = typeof item.type === "string" ? item.type : "";
	const itemId = typeof item.id === "string" ? item.id : "";
	const isDone = type === "response.output_item.done";

	if (itemType === "message" && isDone && itemId) {
		return { completedMessageId: itemId };
	}
	if (itemType === "image_generation_call" && isDone) {
		const result = typeof item.result === "string" ? item.result : "";
		if (!result) return undefined;
		const prompt = typeof item.prompt === "string" ? item.prompt : "";
		return { completedImage: { id: itemId || `ig_${Date.now()}`, prompt, result } };
	}
	if (itemType === "custom_tool_call") {
		const name = typeof item.name === "string" ? item.name : "";
		if (!name || (!isServerCustomTool(name) && activeLocalTools.has(name))) return undefined;
		const callId = typeof item.call_id === "string" ? item.call_id : "";
		if (callId || itemId) return { serverToolCallId: `${callId}|${itemId}` };
	}
	return undefined;
}

function buildReplayInput(input: unknown[], history: readonly GeneratedImage[]): unknown[] {
	const recent = history.slice(-MAX_REPLAY_IMAGES).filter((r) => existsSync(r.filePath));
	if (recent.length === 0) return input;

	const existingIds = new Set<string>();
	for (const item of input) {
		if (isRecord(item) && item.type === "image_generation_call" && typeof item.id === "string") {
			existingIds.add(item.id);
		}
	}

	const byAnchor = new Map<string, GeneratedImage[]>();
	for (const rec of recent) {
		if (!rec.anchorMessageId) continue;
		const list = byAnchor.get(rec.anchorMessageId) ?? [];
		list.push(rec);
		byAnchor.set(rec.anchorMessageId, list);
	}

	const toReplay = (rec: GeneratedImage): Record<string, unknown> | undefined => {
		try {
			return {
				type: "image_generation_call",
				id: rec.id,
				status: "completed",
				prompt: rec.prompt,
				result: readFileSync(rec.filePath).toString("base64"),
			};
		} catch {
			return undefined;
		}
	};

	const result: unknown[] = [];
	const inserted = new Set<string>();
	for (const item of input) {
		if (isRecord(item) && item.type === "message" && item.role === "assistant" && typeof item.id === "string") {
			for (const rec of byAnchor.get(item.id) ?? []) {
				if (existingIds.has(rec.id) || inserted.has(rec.id)) continue;
				const replay = toReplay(rec);
				if (replay) {
					result.push(replay);
					inserted.add(rec.id);
				}
			}
		}
		result.push(item);
	}

	const remaining = recent
		.filter((r) => !existingIds.has(r.id) && !inserted.has(r.id))
		.map(toReplay)
		.filter((x): x is Record<string, unknown> => x !== undefined);
	if (remaining.length > 0) {
		let lastUser = -1;
		for (let i = result.length - 1; i >= 0; i--) {
			const entry = result[i];
			if (isRecord(entry) && entry.role === "user") {
				lastUser = i;
				break;
			}
		}
		if (lastUser > 0) result.splice(lastUser, 0, ...remaining);
	}
	return result;
}

export function hydrateSessionImages(ctx: ExtensionContext): GeneratedImage[] {
	const out: GeneratedImage[] = [];
	try {
		for (const entry of ctx.sessionManager.getBranch()) {
			if (entry.type === "custom" && entry.customType === IMAGE_ENTRY_TYPE && entry.data) {
				const d = entry.data as Partial<GeneratedImage>;
				if (typeof d.id === "string" && typeof d.filePath === "string") {
					out.push({
						id: d.id,
						isEdit: Boolean(d.isEdit),
						prompt: typeof d.prompt === "string" ? d.prompt : "",
						filePath: d.filePath,
						mimeType: typeof d.mimeType === "string" ? d.mimeType : "image/jpeg",
						bytes: typeof d.bytes === "number" ? d.bytes : 0,
						anchorMessageId: typeof d.anchorMessageId === "string" ? d.anchorMessageId : undefined,
					});
				}
			}
		}
	} catch {}
	return out.slice(-MAX_REPLAY_IMAGES);
}

export function registerImageRenderer(pi: ExtensionAPI): void {
	pi.registerEntryRenderer<GeneratedImage>(IMAGE_ENTRY_TYPE, (entry, { expanded, keyHint }, theme) => {
		const data = entry.data;
		if (!data) return new Text(theme.fg("warning", "[grok image] missing data"), 0, 0);

		const box = new Box(1, 1, (text) => theme.bg("customMessageBg", text));
		const sizeKb = Math.max(1, Math.round(data.bytes / 1024));
		const hint = expanded ? "" : ` (${keyHint("app.tools.expand", "prompt")})`;
		box.addChild(
			new Text(
				`${theme.fg("accent", data.isEdit ? "[edited]" : "[image]")} ${theme.fg("muted", `${basename(data.filePath)} · ${sizeKb} KB`)}${hint}`,
				0,
				0,
			),
		);
		box.addChild(new Text(theme.fg("dim", data.filePath), 0, 0));

		if (existsSync(data.filePath)) {
			try {
				const base64 = readFileSync(data.filePath).toString("base64");
				box.addChild(new Spacer(1));
				box.addChild(
					new Image(
						base64,
						data.mimeType,
						{ fallbackColor: (s) => theme.fg("muted", s) },
						{ maxWidthCells: 60, filename: basename(data.filePath) },
					),
				);
			} catch {
				box.addChild(new Text(theme.fg("warning", "(failed to read image)"), 0, 0));
			}
		}

		if (expanded && data.prompt) {
			box.addChild(new Spacer(1));
			box.addChild(new Text(theme.fg("muted", data.prompt), 0, 0));
		}
		return box;
	});
}
