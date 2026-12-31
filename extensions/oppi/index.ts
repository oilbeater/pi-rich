import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { constants as osConstants, tmpdir } from "node:os";
import { join } from "node:path";
import {
	createBashToolDefinition, createEditToolDefinition, createReadToolDefinition, createWriteToolDefinition,
	getShellConfig, SettingsManager, SHELL_COMMAND_ENV_VAR, type BashToolDetails, type ExtensionAPI,
} from "@earendil-works/pi-coding-agent";

const DEFAULT_TIMEOUT_S = 300;
const MAX_TIMEOUT_S = 24 * 3600;
const DEFAULT_MAX_CHARS = 12_000;
const KILL_GRACE_MS = 2_000;
const EDIT_SNIPPET_CHARS = 3_000;
const STREAM_POLL_MS = 150;
const STREAM_TAIL_BYTES = 16_384;
const STRUCTURED_MAX_BYTES = 1024 * 1024;
const SIGINT_BIT = 1n << 1n;
const WIN = process.platform === "win32";

const PATH_ALIASES = { file_path: "path", filePath: "path", filename: "path", file: "path", absolute_path: "path" };
const BASH_ALIASES = { cmd: "command", script: "command", timeout_seconds: "timeout", timeoutSeconds: "timeout", timeout_sec: "timeout" };
const READ_ALIASES = { ...PATH_ALIASES, start_line: "offset", line: "offset", lines: "limit", max_lines: "limit" };
const EDIT_ALIASES = { old_string: "oldText", new_string: "newText", old_str: "oldText", new_str: "newText", old: "oldText", new: "newText" };
const WRITE_ALIASES = { ...PATH_ALIASES, contents: "content", text: "content", data: "content" };

let runId = 0;

const envNum = (name: string, fallback: number): number => {
	const v = Number(process.env[name]);
	return Number.isFinite(v) && v > 0 ? v : fallback;
};
const defaultTimeout = () => envNum("OPPI_BASH_TIMEOUT", DEFAULT_TIMEOUT_S);
const maxChars = () => envNum("OPPI_MAX_OUTPUT_CHARS", DEFAULT_MAX_CHARS);
const outputDir = () => process.env.OPPI_OUTPUT_DIR || (WIN ? join(tmpdir(), "oppi-output") : "/tmp/oppi-output");

function isRecord(v: unknown): v is Record<string, unknown> {
	return !!v && typeof v === "object" && !Array.isArray(v);
}

export function aliasArgs(args: unknown, map: Record<string, string>): unknown {
	if (!isRecord(args)) return args;
	const out: Record<string, unknown> = { ...args };
	for (const [from, to] of Object.entries(map)) {
		if (from in out && !(to in out)) out[to] = out[from];
		if (from in out) delete out[from];
	}
	return out;
}

export function requireArgs(tool: string, args: unknown, params: Record<string, string>, required: string[]): unknown {
	if (!isRecord(args)) return args;
	const missing = required.filter((k) => args[k] === undefined);
	if (missing.length === 0) return args;
	const unknown = Object.keys(args).filter((k) => !(k in params));
	const expected = Object.entries(params)
		.map(([k, type]) => `${k} (${type}${required.includes(k) ? ", required" : ", optional"})`)
		.join(", ");
	throw new Error(
		`${tool}: missing required argument ${missing.map((m) => `"${m}"`).join(", ")}.` +
			(unknown.length ? ` Unknown argument ${unknown.map((u) => `"${u}"`).join(", ")}.` : "") +
			` ${tool} takes: ${expected}.`,
	);
}

export function collapseCarriageReturns(text: string): string {
	if (!text.includes("\r")) return text;
	return text
		.replace(/\r\n/g, "\n")
		.split("\n")
		.map((line) => {
			const parts = line.split("\r");
			for (let i = parts.length - 1; i >= 0; i--) if (parts[i] !== "") return parts[i]!;
			return "";
		})
		.join("\n");
}

export function countLines(text: string): number {
	return text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
}

export function truncateMiddle(text: string, limit: number, fullPath?: string): { text: string; truncated: boolean } {
	if (text.length <= limit) return { text, truncated: false };
	const headBudget = Math.floor(limit / 3);
	const tailBudget = limit - headBudget;
	let headEnd = text.lastIndexOf("\n", headBudget);
	headEnd = headEnd < headBudget / 2 ? headBudget : headEnd + 1;
	let tailStart = text.indexOf("\n", text.length - tailBudget);
	tailStart = tailStart === -1 || tailStart - (text.length - tailBudget) > tailBudget / 2 ? text.length - tailBudget : tailStart + 1;
	if (tailStart <= headEnd) return { text, truncated: false };
	const head = text.slice(0, headEnd);
	const tail = text.slice(tailStart);
	const firstOmitted = countLines(head) + (head.endsWith("\n") || head === "" ? 1 : 0);
	const totalLines = countLines(text);
	const lastOmitted = totalLines - countLines(tail) + (tail.startsWith("\n") || text[tailStart - 1] === "\n" ? 0 : 1);
	const where = fullPath
		? ` Full output (${totalLines} lines): ${fullPath}. Search it with grep -n PATTERN ${fullPath}, or print a range with sed -n 'START,ENDp' ${fullPath}.`
		: "";
	const marker = `${head.endsWith("\n") ? "" : "\n"}[... ${tailStart - headEnd} chars omitted (lines ${firstOmitted}-${Math.max(firstOmitted, lastOmitted)} of ${totalLines}).${where} ...]\n`;
	return { text: head + marker + tail, truncated: true };
}

function groupMembers(pgid: number): number[] {
	if (fs.existsSync("/proc/self/stat")) {
		const pids: number[] = [];
		for (const entry of fs.readdirSync("/proc")) {
			if (!/^\d+$/.test(entry)) continue;
			try {
				const stat = fs.readFileSync(`/proc/${entry}/stat`, "utf8");
				if (Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[2]) === pgid) pids.push(Number(entry));
			} catch {}
		}
		return pids;
	}
	const ps = spawnSync("ps", ["-A", "-o", "pid=,pgid="], { encoding: "utf8" });
	return (ps.stdout || "")
		.split("\n")
		.map((l) => l.trim().split(/\s+/).map(Number))
		.filter(([pid, grp]) => grp === pgid && pid! > 0)
		.map(([pid]) => pid!);
}

function isBgJob(pid: number): boolean {
	try {
		const mask = /SigIgn:\s*([0-9a-f]+)/.exec(fs.readFileSync(`/proc/${pid}/status`, "utf8"))?.[1];
		return mask !== undefined && (BigInt(`0x${mask}`) & SIGINT_BIT) !== 0n;
	} catch {
		return false;
	}
}

function sendSig(pid: number, sig: NodeJS.Signals): void {
	try {
		process.kill(pid, sig);
	} catch {}
}

async function stopForeground(pgid: number, exited: () => boolean): Promise<void> {
	sendSig(-pgid, "SIGINT");
	const deadline = Date.now() + KILL_GRACE_MS;
	while (!exited() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
	for (const pid of groupMembers(pgid)) if (!isBgJob(pid)) sendSig(pid, "SIGKILL");
	sendSig(pgid, "SIGKILL");
}

function killTree(pid: number): void {
	const exe = join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe");
	spawn(exe, ["/F", "/T", "/PID", String(pid)], { stdio: "ignore", windowsHide: true }).once("error", () => {});
}

function resolveShell(cwd: string): { shell: string; args: string[]; commandTransport?: string } {
	try {
		return getShellConfig(SettingsManager.create(cwd).getShellPath());
	} catch {
		return getShellConfig();
	}
}

interface BashCtx {
	cwd?: string;
	sessionManager?: { getSessionId(): string; getSessionFile(): string | undefined };
	model?: { provider: string; id: string };
	thinkingLevel?: string;
}

interface ShellRun {
	exitCode: number | null;
	signal: NodeJS.Signals | null;
	timedOut: boolean;
	aborted: boolean;
	seconds: number;
	output: string;
	outputFile: string;
}

function sessionEnv(ctx?: BashCtx): NodeJS.ProcessEnv {
	const env = { ...process.env };
	delete env.PI_SESSION_ID;
	delete env.PI_SESSION_FILE;
	delete env.PI_PROVIDER;
	delete env.PI_MODEL;
	delete env.PI_REASONING_LEVEL;
	if (ctx?.sessionManager) {
		env.PI_SESSION_ID = ctx.sessionManager.getSessionId();
		const file = ctx.sessionManager.getSessionFile();
		if (file) env.PI_SESSION_FILE = file;
		if (ctx.model) {
			env.PI_PROVIDER = ctx.model.provider;
			env.PI_MODEL = ctx.model.id;
		}
		if (ctx.thinkingLevel) env.PI_REASONING_LEVEL = ctx.thinkingLevel;
	}
	return env;
}

function readSnapshot(path: string, maxBytes?: number): string {
	const size = fs.statSync(path).size;
	if (size <= 0) return "";
	const start = maxBytes !== undefined && size > maxBytes ? size - maxBytes : 0;
	const buf = Buffer.alloc(size - start);
	const fd = fs.openSync(path, "r");
	try {
		let pos = 0;
		while (pos < buf.length) {
			const n = fs.readSync(fd, buf, pos, buf.length - pos, start + pos);
			if (n <= 0) break;
			pos += n;
		}
		return buf.subarray(0, pos).toString("utf8");
	} finally {
		fs.closeSync(fd);
	}
}

async function runShell(
	cmd: string,
	cwd: string,
	timeoutS: number,
	abort?: AbortSignal,
	baseEnv: NodeJS.ProcessEnv = process.env,
	onProgress?: (text: string) => void,
): Promise<ShellRun> {
	if (abort?.aborted) return { exitCode: null, signal: null, timedOut: false, aborted: true, seconds: 0, output: "", outputFile: "" };
	const dir = outputDir();
	fs.mkdirSync(dir, { recursive: true });
	const outputFile = join(dir, `run-${process.pid}-${++runId}.log`);
	const fd = fs.openSync(outputFile, "w");
	const started = Date.now();
	const { shell, args, commandTransport: mode } = resolveShell(cwd);
	const spawnArgs = mode === "stdin" || mode === "env" ? args : [...args, cmd];
	const env = mode === "env" ? { ...baseEnv, [SHELL_COMMAND_ENV_VAR]: cmd } : baseEnv;
	const child = spawn(shell, spawnArgs, { cwd, detached: !WIN, windowsHide: true, stdio: [mode === "stdin" ? "pipe" : "ignore", fd, fd], env });
	fs.closeSync(fd);
	if (mode === "stdin") child.stdin?.on("error", () => {}).end(cmd);

	let exited = false;
	let timedOut = false;
	let aborted = false;
	const done = new Promise<{ code: number | null; sig: NodeJS.Signals | null }>((resolve, reject) => {
		child.once("error", reject);
		child.once("exit", (code, sig) => {
			exited = true;
			resolve({ code, sig });
		});
	});
	const pgid = child.pid as number;
	const timer = setTimeout(() => {
		timedOut = true;
		if (WIN) killTree(pgid);
		else void stopForeground(pgid, () => exited);
	}, timeoutS * 1000);
	const onAbort = () => {
		aborted = true;
		if (WIN) killTree(pgid);
		else sendSig(-pgid, "SIGKILL");
	};
	abort?.addEventListener("abort", onAbort, { once: true });

	let lastSize = 0;
	const poll = onProgress
		? setInterval(() => {
				if (exited) return;
				try {
					const size = fs.statSync(outputFile).size;
					if (size === lastSize) return;
					lastSize = size;
					onProgress(collapseCarriageReturns(readSnapshot(outputFile, STREAM_TAIL_BYTES)));
				} catch {}
			}, STREAM_POLL_MS)
		: undefined;

	try {
		const { code, sig } = await done;
		return { exitCode: code, signal: sig, timedOut, aborted, seconds: (Date.now() - started) / 1000, output: readSnapshot(outputFile), outputFile };
	} finally {
		clearTimeout(timer);
		if (poll) clearInterval(poll);
		abort?.removeEventListener("abort", onAbort);
	}
}

const fmtSeconds = (s: number) => (s < 60 ? `${s.toFixed(1)}s` : `${Math.floor(s / 60)}m${String(Math.round(s % 60)).padStart(2, "0")}s`);

function createOppiBashTool(cwd: string) {
	const base = createBashToolDefinition(cwd);
	const baseParams = base.parameters as unknown as { type: string; required?: string[]; properties: Record<string, Record<string, unknown>> };
	const parameters = {
		...baseParams,
		properties: { ...baseParams.properties, timeout: { ...baseParams.properties.timeout, description: `Timeout in seconds (default ${defaultTimeout()})` } },
	} as unknown as typeof base.parameters;

	return {
		...base,
		parameters,
		description: `Execute a bash command in the current working directory and return combined stdout and stderr. Stopped after ${defaultTimeout()}s unless timeout is set; most background jobs (cmd > log 2>&1 &) keep running. Output over ${maxChars()} chars keeps its start and end, with full output saved to a file.`,
		prepareArguments: (args: unknown) => {
			const out = aliasArgs(args, BASH_ALIASES);
			if (isRecord(out) && typeof out.timeout === "string" && /^\d+(\.\d+)?$/.test(out.timeout)) out.timeout = Number(out.timeout);
			return requireArgs("bash", out, { command: "string", timeout: "seconds" }, ["command"]) as Parameters<typeof base.execute>[1];
		},
		async execute(_id, params, signal, onUpdate, ctx) {
			const fallback = defaultTimeout();
			const limit = maxChars();
			if (params.timeout !== undefined && (!Number.isFinite(params.timeout) || params.timeout <= 0)) {
				throw new Error(`Invalid timeout ${params.timeout}: give a positive number of seconds (default ${fallback}, max ${MAX_TIMEOUT_S}).`);
			}
			const timeoutS = Math.min(params.timeout ?? fallback, MAX_TIMEOUT_S);
			const runCwd = ctx?.cwd || cwd;
			if (!fs.existsSync(runCwd)) throw new Error(`Working directory does not exist: ${runCwd}`);
			if (onUpdate) onUpdate({ content: [], details: undefined });

			const run = await runShell(
				params.command,
				runCwd,
				timeoutS,
				signal,
				sessionEnv(ctx),
				onUpdate ? (text) => onUpdate({ content: [{ type: "text", text }], details: undefined }) : undefined,
			);

			let fullPath: string | undefined;
			const collapsed = collapseCarriageReturns(run.output);
			if (collapsed.length > limit && run.outputFile) {
				fullPath = run.outputFile.replace(/\.log$/, ".full.log");
				fs.writeFileSync(fullPath, collapsed);
			}
			if (run.outputFile) {
				try {
					fs.unlinkSync(run.outputFile);
				} catch {}
			}

			const { text: cut, truncated } = truncateMiddle(collapsed, limit, fullPath);
			const notes: string[] = [];
			if (run.aborted) notes.push("[command aborted]");
			else if (run.timedOut) {
				notes.push(
					`[timed out after ${fmtSeconds(timeoutS)}: the command was stopped; ${WIN ? "so were background jobs it started" : "background jobs it started may have stopped too, so check any you need"}. If it needs longer, run it again with a larger timeout (seconds), or in the background (nohup CMD > /tmp/NAME.log 2>&1 &) and check the log.]`,
				);
			} else if (run.exitCode !== 0) {
				notes.push(run.exitCode === null ? `[killed by ${run.signal}]` : `[exit code ${run.exitCode}]`);
			}
			if (!run.timedOut && run.seconds >= 30) notes.push(`[took ${fmtSeconds(run.seconds)}]`);

			const body = cut.trim() === "" ? "(no output)" : cut.replace(/\n+$/, "");
			const text = notes.length ? `${body}\n${notes.join(" ")}` : body;
			const details: BashToolDetails | undefined = fullPath ? { fullOutputPath: fullPath } : undefined;
			const exitCode = run.exitCode ?? (run.signal ? 128 + (osConstants.signals[run.signal] ?? 0) : 1);
			return {
				content: [{ type: "text" as const, text }],
				details,
				structuredContent: {
					output: collapsed.length > STRUCTURED_MAX_BYTES ? collapsed.slice(0, STRUCTURED_MAX_BYTES) : collapsed,
					truncated,
					...(fullPath ? { full_output_path: fullPath } : {}),
					exit_code: exitCode,
					wall_time_seconds: Math.round(run.seconds * 10) / 10,
				},
				isError: run.aborted || run.timedOut || run.exitCode !== 0,
			};
		},
	} satisfies typeof base;
}

function createOppiReadTool(cwd: string) {
	const base = createReadToolDefinition(cwd);
	return {
		...base,
		prepareArguments: (args: unknown) =>
			requireArgs("read", aliasArgs(args, READ_ALIASES), { path: "string", offset: "first line, 1-based", limit: "number of lines" }, ["path"]) as Parameters<
				typeof base.execute
			>[1],
	};
}

function aliasEdits(edits: unknown): unknown {
	if (Array.isArray(edits)) return edits.map((item) => aliasArgs(item, EDIT_ALIASES));
	return isRecord(edits) ? aliasArgs(edits, EDIT_ALIASES) : edits;
}

function createOppiEditTool(cwd: string) {
	const base = createEditToolDefinition(cwd);
	return {
		...base,
		description: `${base.description} The result shows the changed lines.`,
		prepareArguments: (args: unknown) => {
			let out = aliasArgs(aliasArgs(args, PATH_ALIASES), EDIT_ALIASES);
			if (isRecord(out) && "edits" in out) out = { ...out, edits: aliasEdits(out.edits) };
			const prep = base.prepareArguments ? base.prepareArguments(out) : out;
			const norm = isRecord(prep) && "edits" in prep ? { ...prep, edits: aliasEdits(prep.edits) } : prep;
			return requireArgs("edit", norm, { path: "string", edits: "list of {oldText, newText}" }, ["path", "edits"]) as Parameters<typeof base.execute>[1];
		},
		async execute(id, params, signal, onUpdate, ctx) {
			const result = await base.execute(id, params, signal, onUpdate, ctx);
			const diff = result.details?.diff ?? "";
			const snippet = diff.length > EDIT_SNIPPET_CHARS ? `${diff.slice(0, EDIT_SNIPPET_CHARS)}\n[... diff cut; read the file to see the rest]` : diff;
			const n = params.edits.length;
			const head = `Edited ${params.path} (${n} replacement${n === 1 ? "" : "s"}).`;
			return { ...result, content: [{ type: "text" as const, text: snippet ? `${head} Changed lines (- old, + new):\n${snippet}` : head }] };
		},
	} satisfies typeof base;
}

function createOppiWriteTool(cwd: string) {
	const base = createWriteToolDefinition(cwd);
	return {
		...base,
		prepareArguments: (args: unknown) =>
			requireArgs("write", aliasArgs(args, WRITE_ALIASES), { path: "string", content: "string" }, ["path", "content"]) as Parameters<typeof base.execute>[1],
		async execute(id, params, signal, onUpdate, ctx) {
			const result = await base.execute(id, params, signal, onUpdate, ctx);
			const lines = countLines(params.content);
			const text = `Wrote ${params.path} (${lines} line${lines === 1 ? "" : "s"}, ${Buffer.byteLength(params.content)} bytes).`;
			return { ...result, content: [{ type: "text" as const, text }] };
		},
	} satisfies typeof base;
}

export default function oppiPlugin(pi: ExtensionAPI) {
	const cwd = process.cwd();
	pi.registerTool(createOppiBashTool(cwd));
	pi.registerTool(createOppiReadTool(cwd));
	pi.registerTool(createOppiEditTool(cwd));
	pi.registerTool(createOppiWriteTool(cwd));
}
