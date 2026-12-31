import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import oppiPlugin, { aliasArgs, collapseCarriageReturns, countLines, requireArgs, truncateMiddle } from "../extensions/oppi/index.ts";
import { createMockPi } from "./helpers.ts";

const ENV_KEYS = [
	"OPPI_BASH_TIMEOUT", "OPPI_MAX_OUTPUT_CHARS", "OPPI_OUTPUT_DIR",
	"PI_SESSION_ID", "PI_SESSION_FILE", "PI_PROVIDER", "PI_MODEL", "PI_REASONING_LEVEL", "OPPI_TEST_UNRELATED",
] as const;

const textOf = (res: { content: Array<{ type: string; text?: string }> }) =>
	res.content.filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n");

function isAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

describe("oppi helpers", () => {
	it("aliases argument keys without overwriting canonical keys and preserves non-objects", () => {
		expect(aliasArgs({ file_path: "a.ts", extra: 1 }, { file_path: "path" })).toEqual({ path: "a.ts", extra: 1 });
		expect(aliasArgs({ file_path: "a.ts", path: "b.ts" }, { file_path: "path" })).toEqual({ path: "b.ts" });
		expect(aliasArgs(null, { a: "b" })).toBeNull();
		expect(aliasArgs(["x"], { a: "b" })).toEqual(["x"]);
	});

	it("reports missing required args, unknown args, and all expected parameters", () => {
		expect(requireArgs("read", { path: "a.ts" }, { path: "string", offset: "number" }, ["path"])).toEqual({ path: "a.ts" });
		expect(() => requireArgs("read", { bogus: 1 }, { path: "string", offset: "first line, 1-based" }, ["path"])).toThrowError(
			'read: missing required argument "path". Unknown argument "bogus". read takes: path (string, required), offset (first line, 1-based, optional).',
		);
		expect(() => requireArgs("write", { path: "a.ts" }, { path: "string", content: "string" }, ["path", "content"])).toThrowError(
			'write: missing required argument "content". write takes: path (string, required), content (string, required).',
		);
		expect(requireArgs("read", "raw", { path: "string" }, ["path"])).toBe("raw");
	});

	it("collapses carriage-return progress bars while normalizing CRLF", () => {
		expect(collapseCarriageReturns("plain\ntext")).toBe("plain\ntext");
		expect(collapseCarriageReturns("step 1\rstep 2\rstep 3\ndone\r\n")).toBe("step 3\ndone\n");
		expect(collapseCarriageReturns("keep\r\n\r\r")).toBe("keep\n");
	});

	it("counts lines accurately", () => {
		expect(countLines("")).toBe(0);
		expect(countLines("a")).toBe(1);
		expect(countLines("a\n")).toBe(1);
		expect(countLines("a\nb\n")).toBe(2);
		expect(countLines("a\nb")).toBe(2);
	});

	it("truncates middle with 1/3 head, 2/3 tail, line counts, and grep/sed hints", () => {
		expect(truncateMiddle("short", 100)).toEqual({ text: "short", truncated: false });
		const full = `${Array.from({ length: 100 }, (_, i) => `line-${String(i + 1).padStart(3, "0")}`).join("\n")}\n`;
		const cut = truncateMiddle(full, 300, "/tmp/out.full.log");
		expect(cut.truncated).toBe(true);
		expect(cut.text).toContain("line-001");
		expect(cut.text).toContain("line-100");
		expect(cut.text).toContain("Full output (100 lines): /tmp/out.full.log");
		expect(cut.text).toContain("grep -n PATTERN /tmp/out.full.log");
		expect(cut.text).toContain("sed -n 'START,ENDp' /tmp/out.full.log");

		const cutOneLine = truncateMiddle("x".repeat(500), 120);
		expect(cutOneLine.truncated).toBe(true);
		expect(cutOneLine.text).toContain("chars omitted");
		expect(cutOneLine.text).not.toContain("grep -n");

		const edge = `${"a".repeat(33)}\n${"b".repeat(67)}`;
		expect(truncateMiddle(edge, 100)).toEqual({ text: edge, truncated: false });
	});
});

describe("oppi extension tools", () => {
	let workDir: string;
	let outDir: string;
	let savedEnv: Record<string, string | undefined>;
	let tools: ReturnType<typeof createMockPi>["tools"];

	beforeEach(() => {
		savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
		workDir = fs.mkdtempSync(join(tmpdir(), "pi-rich-oppi-work-"));
		outDir = fs.mkdtempSync(join(tmpdir(), "pi-rich-oppi-out-"));
		process.env.OPPI_OUTPUT_DIR = outDir;
		delete process.env.OPPI_BASH_TIMEOUT;
		delete process.env.OPPI_MAX_OUTPUT_CHARS;
		const pi = createMockPi();
		oppiPlugin(pi.api);
		tools = pi.tools;
	});

	afterEach(() => {
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
		fs.rmSync(workDir, { recursive: true, force: true });
		fs.rmSync(outDir, { recursive: true, force: true });
	});

	it("registers bash, read, edit, and write tools without touching system prompt hooks", () => {
		const pi = createMockPi();
		oppiPlugin(pi.api);
		expect([...pi.tools.keys()].sort()).toEqual(["bash", "edit", "read", "write"]);
		expect(pi.hooks.size).toBe(0);
		expect(pi.tools.get("bash")!.description).toContain("300s");
		expect(pi.tools.get("edit")!.description).toContain("changed lines");
	});

	it("prepares aliases and validates required args for bash, read, edit, and write", () => {
		const bash = tools.get("bash")!;
		expect(bash.prepareArguments!({ cmd: "echo hi", timeoutSeconds: "12" })).toEqual({ command: "echo hi", timeout: 12 });
		expect(bash.prepareArguments!({ script: "pwd", timeout_sec: 5 })).toEqual({ command: "pwd", timeout: 5 });
		expect(() => bash.prepareArguments!({ bogus: "x" })).toThrow(/missing required argument "command"/);

		const read = tools.get("read")!;
		expect(read.prepareArguments!({ file_path: "a.txt", start_line: 2, max_lines: 10 })).toEqual({ path: "a.txt", offset: 2, limit: 10 });
		expect(() => read.prepareArguments!({})).toThrow(/missing required argument "path"/);

		const edit = tools.get("edit")!;
		expect(edit.prepareArguments!({ file_path: "a.txt", old_string: "a", new_string: "b" })).toEqual({
			path: "a.txt",
			edits: [{ oldText: "a", newText: "b" }],
		});
		expect(edit.prepareArguments!({ filename: "a.txt", edits: [{ old_str: "a", new_str: "b" }] })).toEqual({
			path: "a.txt",
			edits: [{ oldText: "a", newText: "b" }],
		});
		expect(edit.prepareArguments!({ filePath: "a.txt", edits: JSON.stringify([{ old: "a", new: "b" }]) })).toEqual({
			path: "a.txt",
			edits: [{ oldText: "a", newText: "b" }],
		});
		expect(edit.prepareArguments!({ file: "a.txt", edits: { old_string: "x", new_string: "y" } })).toEqual({
			path: "a.txt",
			edits: [{ oldText: "x", newText: "y" }],
		});
		expect(() => edit.prepareArguments!({ path: "a.txt" })).toThrow(/missing required argument "edits"/);

		const write = tools.get("write")!;
		expect(write.prepareArguments!({ absolute_path: "/tmp/a.txt", contents: "hello" })).toEqual({ path: "/tmp/a.txt", content: "hello" });
		expect(() => write.prepareArguments!({ path: "a.txt" })).toThrow(/missing required argument "content"/);
	});

	it("runs bash commands, handles exit codes, invalid timeouts, missing cwd, and streaming updates", async () => {
		const bash = tools.get("bash")!;
		const ctx = { cwd: workDir } as any;

		const ok = await bash.execute("1", { command: "echo hello; echo err >&2" }, undefined, undefined, ctx);
		expect(ok.isError).toBe(false);
		expect(textOf(ok)).toContain("hello");
		expect(textOf(ok)).toContain("err");
		expect(ok.structuredContent).toMatchObject({ exit_code: 0, truncated: false });

		const empty = await bash.execute("2", { command: "true" }, undefined, undefined, ctx);
		expect(empty.isError).toBe(false);
		expect(textOf(empty)).toBe("(no output)");

		const fail = await bash.execute("3", { command: "echo boom; exit 7" }, undefined, undefined, ctx);
		expect(fail.isError).toBe(true);
		expect(textOf(fail)).toBe("boom\n[exit code 7]");
		expect(fail.structuredContent).toMatchObject({ exit_code: 7 });

		await expect(bash.execute("4", { command: "true", timeout: 0 }, undefined, undefined, ctx)).rejects.toThrow(/Invalid timeout/);
		await expect(bash.execute("5", { command: "true" }, undefined, undefined, { cwd: join(workDir, "missing") } as any)).rejects.toThrow(
			/Working directory does not exist/,
		);

		const updates: string[] = [];
		const streamed = await bash.execute("6", { command: "echo first; sleep 0.25; echo second" }, undefined, (u: any) => updates.push(textOf(u)), ctx);
		expect(streamed.isError).toBe(false);
		expect(updates.length).toBeGreaterThanOrEqual(2);
		expect(updates.some((u) => u.includes("first"))).toBe(true);
	});

	it("propagates current PI_* session variables and drops inherited parent session variables", async () => {
		const bash = tools.get("bash")!;
		process.env.PI_SESSION_ID = "parent-id";
		process.env.PI_SESSION_FILE = "/tmp/parent.jsonl";
		process.env.PI_PROVIDER = "parent-provider";
		process.env.PI_MODEL = "parent-model";
		process.env.PI_REASONING_LEVEL = "high";
		process.env.OPPI_TEST_UNRELATED = "keep-me";

		const script = `console.log(JSON.stringify(['PI_SESSION_ID','PI_SESSION_FILE','PI_PROVIDER','PI_MODEL','PI_REASONING_LEVEL','OPPI_TEST_UNRELATED'].map((k)=>[k,process.env[k]??null])))`;
		const command = `'${process.execPath}' -e "${script}"`;

		const res1 = await bash.execute("1", { command }, undefined, undefined, {
			cwd: workDir,
			sessionManager: { getSessionId: () => "child-1", getSessionFile: () => "/tmp/child-1.jsonl" },
			model: { provider: "xai", id: "grok-4.7" },
			thinkingLevel: "medium",
		} as any);
		expect(res1.isError).toBe(false);
		expect(Object.fromEntries(JSON.parse(textOf(res1)))).toEqual({
			PI_SESSION_ID: "child-1", PI_SESSION_FILE: "/tmp/child-1.jsonl",
			PI_PROVIDER: "xai", PI_MODEL: "grok-4.7", PI_REASONING_LEVEL: "medium", OPPI_TEST_UNRELATED: "keep-me",
		});

		const res2 = await bash.execute("2", { command }, undefined, undefined, {
			cwd: workDir,
			sessionManager: { getSessionId: () => "child-2", getSessionFile: () => undefined },
		} as any);
		expect(Object.fromEntries(JSON.parse(textOf(res2)))).toEqual({
			PI_SESSION_ID: "child-2", PI_SESSION_FILE: null,
			PI_PROVIDER: null, PI_MODEL: null, PI_REASONING_LEVEL: null, OPPI_TEST_UNRELATED: "keep-me",
		});
	});

	it("collapses progress bars and truncates long bash output with full-output snapshot", async () => {
		const bash = tools.get("bash")!;
		const ctx = { cwd: workDir } as any;

		const bar = await bash.execute("1", { command: "for i in 10 50 100; do printf '\\rprogress %d%%' $i; done; printf '\\ndone\\n'" }, undefined, undefined, ctx);
		expect(textOf(bar)).toBe("progress 100%\ndone");

		process.env.OPPI_MAX_OUTPUT_CHARS = "400";
		const big = await bash.execute("2", { command: "echo FIRST_MARKER; for i in $(seq 1 80); do echo line_$i; done; echo LAST_MARKER" }, undefined, undefined, ctx);
		expect(big.isError).toBe(false);
		const body = textOf(big);
		expect(body).toContain("FIRST_MARKER");
		expect(body).toContain("LAST_MARKER");
		expect(body).toContain("grep -n PATTERN");
		expect(body).toContain("sed -n 'START,ENDp'");
		expect(big.details?.fullOutputPath).toBeTruthy();
		expect(fs.existsSync(big.details!.fullOutputPath!)).toBe(true);
		expect(fs.readFileSync(big.details!.fullOutputPath!, "utf8")).toContain("line_40");
		expect(big.structuredContent).toMatchObject({ truncated: true, full_output_path: big.details!.fullOutputPath });
	});

	it("enforces default timeout, aborts cleanly, and preserves background jobs across exit and timeout", async () => {
		const bash = tools.get("bash")!;
		const ctx = { cwd: workDir } as any;

		const preAborted = new AbortController();
		preAborted.abort();
		const rPre = await bash.execute("1", { command: "echo nope" }, preAborted.signal, undefined, ctx);
		expect(rPre.isError).toBe(true);
		expect(textOf(rPre)).toContain("[command aborted]");

		const midAbort = new AbortController();
		const midPromise = bash.execute("2", { command: "sleep 30" }, midAbort.signal, undefined, ctx);
		setTimeout(() => midAbort.abort(), 150);
		const rMid = await midPromise;
		expect(rMid.isError).toBe(true);
		expect(textOf(rMid)).toContain("[command aborted]");

		process.env.OPPI_BASH_TIMEOUT = "1";
		const pidFile = join(workDir, "bg.pid");
		let bgPid = 0;
		try {
			const timed = await bash.execute("3", { command: `sleep 60 &\necho $! > '${pidFile}'\nsleep 30` }, undefined, undefined, ctx);
			expect(timed.isError).toBe(true);
			expect(textOf(timed)).toContain("[timed out after 1.0s:");
			bgPid = Number(fs.readFileSync(pidFile, "utf8").trim());
			expect(bgPid).toBeGreaterThan(0);
			expect(isAlive(bgPid)).toBe(true);
		} finally {
			if (bgPid > 0) {
				try {
					process.kill(bgPid, "SIGKILL");
				} catch {}
			}
		}
	});

	it("executes write, read, and edit tools with enriched model-facing results", async () => {
		const write = tools.get("write")!;
		const read = tools.get("read")!;
		const edit = tools.get("edit")!;
		const ctx = { cwd: workDir } as any;

		const singlePath = join(workDir, "one.txt");
		expect(textOf(await write.execute("1", { path: singlePath, content: "only one line\n" }, undefined, undefined, ctx))).toBe(
			`Wrote ${singlePath} (1 line, 14 bytes).`,
		);

		const filePath = join(workDir, "sample.py");
		const initial = "def add(a, b):\n    return a - b\n\ndef mul(a, b):\n    return a + b\n";
		expect(textOf(await write.execute("2", { path: filePath, content: initial }, undefined, undefined, ctx))).toBe(
			`Wrote ${filePath} (5 lines, ${Buffer.byteLength(initial)} bytes).`,
		);

		const r1 = await read.execute("3", read.prepareArguments!({ file_path: filePath, start_line: 1, max_lines: 2 }), undefined, undefined, ctx);
		expect(textOf(r1)).toContain("def add(a, b):");

		const editArgs = edit.prepareArguments!({
			file_path: filePath,
			edits: [
				{ old_string: "    return a - b", new_string: "    return a + b" },
				{ old_str: "    return a + b\n", new_str: "    return a * b\n" },
			],
		});
		const e1 = await edit.execute("4", editArgs, undefined, undefined, ctx);
		expect(textOf(e1)).toContain(`Edited ${filePath} (2 replacements). Changed lines (- old, + new):`);
		expect(textOf(e1)).toContain("-2");
		expect(textOf(e1)).toContain("+2");
		expect(e1.details?.diff).toBeTruthy();

		const bigFile = join(workDir, "big.txt");
		const beforeBig = Array.from({ length: 200 }, (_, i) => `old-line-${i}-${"a".repeat(20)}`).join("\n");
		const afterBig = Array.from({ length: 200 }, (_, i) => `new-line-${i}-${"b".repeat(20)}`).join("\n");
		fs.writeFileSync(bigFile, beforeBig);
		const eBig = await edit.execute("5", { path: bigFile, edits: [{ oldText: beforeBig, newText: afterBig }] }, undefined, undefined, ctx);
		expect(textOf(eBig)).toContain("[... diff cut; read the file to see the rest]");
	});
});
