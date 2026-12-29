import { visibleWidth } from "@earendil-works/pi-tui";
import { afterEach, describe, expect, it, vi } from "vitest";
import richPlugin from "../extensions/rich/index.ts";
import { createMockContext, createMockPi } from "./helpers.ts";

describe("rich extension", () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it("installs 24K gold header in tui mode and respects terminal width", () => {
		const pi = createMockPi();
		richPlugin(pi.api);

		const tuiMock = createMockContext({ mode: "tui" });
		pi.emit("session_start", {}, tuiMock.ctx);
		const header = tuiMock.getHeader();
		expect(header).toBeDefined();

		const wide = header!.render(80);
		expect(wide.length).toBeGreaterThan(10);
		expect(wide.join("\n")).toContain("G O L D  E D I T I O N");
		for (const line of wide) expect(visibleWidth(line)).toBeLessThanOrEqual(80);

		const narrow = header!.render(40);
		expect(narrow).toHaveLength(3);
		expect(narrow[1]).toContain("R I C H");
		for (const line of narrow) expect(visibleWidth(line)).toBeLessThanOrEqual(40);
	});

	it("skips header in non-tui mode and warns on /rich", async () => {
		const pi = createMockPi();
		richPlugin(pi.api);

		const printMock = createMockContext({ mode: "print" });
		pi.emit("session_start", {}, printMock.ctx);
		expect(printMock.getHeader()).toBeUndefined();

		await pi.commands.get("rich")!.handler("", printMock.ctx);
		expect(printMock.notifications).toHaveLength(1);
		expect(printMock.notifications[0]?.level).toBe("warning");
		expect(printMock.ui.custom).not.toHaveBeenCalled();
	});

	it("runs falling-gold overlay, steps frames, handles resize, and exits on Escape", async () => {
		vi.useFakeTimers();
		const pi = createMockPi();
		richPlugin(pi.api);

		const mock = createMockContext({ mode: "tui" });
		await pi.commands.get("rich")!.handler("", mock.ctx);

		const overlay = mock.getOverlay();
		expect(overlay).toBeDefined();

		const frame1 = overlay.component.render(76);
		expect(frame1.length).toBeGreaterThan(10);
		for (const line of frame1) expect(visibleWidth(line)).toBeLessThanOrEqual(76);

		vi.advanceTimersByTime(650);
		expect(overlay.tui.requestRender).toHaveBeenCalled();

		const compactFrame = overlay.component.render(32);
		for (const line of compactFrame) expect(visibleWidth(line)).toBeLessThanOrEqual(32);

		overlay.component.handleInput("\x1b");
		expect(overlay.isDone()).toBe(true);
	});

	it("auto-closes overlay when duration argument is provided", async () => {
		vi.useFakeTimers();
		const pi = createMockPi();
		richPlugin(pi.api);

		const mock = createMockContext({ mode: "tui" });
		await pi.commands.get("rich")!.handler("2", mock.ctx);

		const overlay = mock.getOverlay();
		vi.advanceTimersByTime(1900);
		expect(overlay.isDone()).toBe(false);

		vi.advanceTimersByTime(200);
		expect(overlay.isDone()).toBe(true);
	});
});
