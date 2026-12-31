import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { vi } from "vitest";

export interface TempAgentDir {
	dir: string;
	restore: () => void;
}

export function useTempAgentDir(): TempAgentDir {
	const prev = process.env.PI_CODING_AGENT_DIR;
	const dir = mkdtempSync(join(tmpdir(), "pi-rich-test-"));
	process.env.PI_CODING_AGENT_DIR = dir;
	return {
		dir,
		restore: () => {
			if (prev === undefined) delete process.env.PI_CODING_AGENT_DIR;
			else process.env.PI_CODING_AGENT_DIR = prev;
			rmSync(dir, { recursive: true, force: true });
		},
	};
}

export interface RegisteredMockCommand {
	description?: string;
	getArgumentCompletions?: (prefix: string) => Array<{ value: string; label: string; description?: string }> | null;
	handler: (args: string, ctx: ExtensionContext) => Promise<void> | void;
}

export interface MockPi {
	api: ExtensionAPI;
	commands: Map<string, RegisteredMockCommand>;
	tools: Map<string, ToolDefinition<any, any>>;
	hooks: Map<string, Array<(event: any, ctx: any) => any>>;
	renderers: Map<string, (entry: any, opts: any, theme: any) => any>;
	entries: Array<{ customType: string; data: unknown }>;
	getActiveTools: () => string[];
	setTools: (all: string[], active?: string[]) => void;
	emit: (eventName: string, event: any, ctx?: any) => any;
}

export function createMockPi(initialTools = ["read", "web_search"]): MockPi {
	const commands = new Map<string, RegisteredMockCommand>();
	const tools = new Map<string, ToolDefinition<any, any>>();
	const hooks = new Map<string, Array<(event: any, ctx: any) => any>>();
	const renderers = new Map<string, (entry: any, opts: any, theme: any) => any>();
	const entries: Array<{ customType: string; data: unknown }> = [];
	let allTools = [...initialTools];
	let activeTools = [...initialTools];

	const api = {
		registerCommand(name: string, def: RegisteredMockCommand) {
			commands.set(name, def);
		},
		registerTool(def: ToolDefinition<any, any>) {
			tools.set(def.name, def);
		},
		registerEntryRenderer(type: string, renderer: (entry: any, opts: any, theme: any) => any) {
			renderers.set(type, renderer);
		},
		appendEntry(customType: string, data: unknown) {
			entries.push({ customType, data });
		},
		on(event: string, fn: (event: any, ctx: any) => any) {
			const list = hooks.get(event) ?? [];
			list.push(fn);
			hooks.set(event, list);
		},
		getActiveTools: () => [...activeTools],
		getAllTools: () => allTools.map((name) => ({ name })),
		setActiveTools(next: string[]) {
			activeTools = [...next];
		},
	} as unknown as ExtensionAPI;

	return {
		api,
		commands,
		tools,
		hooks,
		renderers,
		entries,
		getActiveTools: () => [...activeTools],
		setTools(all: string[], active = all) {
			allTools = [...all];
			activeTools = [...active];
		},
		emit(eventName: string, event: any, ctx?: any) {
			let result: any;
			for (const fn of hooks.get(eventName) ?? []) {
				const next = fn(event, ctx);
				if (next !== undefined) result = next;
			}
			return result;
		},
	};
}

export interface MockContextOptions {
	model?: { provider: string; id: string; api?: string; samplingParams?: Record<string, unknown> };
	hasUI?: boolean;
	mode?: "tui" | "rpc" | "print";
	selectQueue?: Array<string | undefined>;
	branch?: unknown[];
	models?: Array<{ provider: string; id: string; api?: string }>;
	apiKeys?: Record<string, string>;
}

export function createMockContext(opts: MockContextOptions = {}) {
	const selectQueue = [...(opts.selectQueue ?? [])];
	const notifications: Array<{ text: string; level: string }> = [];
	const statuses: Array<{ key: string; value: string | undefined }> = [];
	let headerFactory: ((tui: any, theme: any) => { render: (w: number) => string[]; invalidate: () => void }) | undefined;
	let lastOverlay: any;

	const ui = {
		notify: vi.fn((text: string, level = "info") => {
			notifications.push({ text, level });
		}),
		select: vi.fn(async () => selectQueue.shift()),
		setStatus: vi.fn((key: string, value: string | undefined) => {
			statuses.push({ key, value });
		}),
		setHeader: vi.fn((factory: any) => {
			headerFactory = factory;
		}),
		custom: vi.fn(async (factory: any) => {
			let resolved = false;
			const done = () => {
				resolved = true;
			};
			const tui = { requestRender: vi.fn(), terminal: { columns: 90, rows: 30 } };
			lastOverlay = { component: factory(tui, {}, {}, done), tui, isDone: () => resolved };
		}),
	};

	const models = opts.models ?? (opts.model ? [opts.model] : []);
	const modelRegistry = {
		find: vi.fn((provider: string, id: string) => models.find((m) => m.provider === provider && m.id === id)),
		getAll: vi.fn(() => models),
		getApiKeyAndHeaders: vi.fn(async (m: { id: string }) => {
			const apiKey = opts.apiKeys?.[m.id];
			return apiKey ? { ok: true, apiKey } : { ok: false };
		}),
	};

	const ctx = {
		model: opts.model,
		hasUI: opts.hasUI ?? false,
		mode: opts.mode ?? "tui",
		ui,
		modelRegistry,
		sessionManager: {
			getBranch: vi.fn(() => opts.branch ?? []),
		},
	} as unknown as ExtensionContext;

	return {
		ctx,
		ui,
		notifications,
		statuses,
		getHeader: () => headerFactory?.({}, {}),
		getOverlay: () => lastOverlay,
	};
}
