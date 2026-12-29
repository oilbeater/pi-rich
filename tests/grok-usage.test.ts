import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchUsage, formatPercent, formatResetShort, formatUsage } from "../extensions/grok/usage.ts";
import { createMockContext } from "./helpers.ts";

describe("grok usage", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});

	it("formats percentages, reset times, and usage summary", () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2026-12-29T10:00:00Z"));

		expect(formatPercent(-5)).toBe("0%");
		expect(formatPercent(42)).toBe("42%");
		expect(formatPercent(42.34)).toBe("42.3%");
		expect(formatPercent(150)).toBe("100%");

		expect(formatResetShort(undefined)).toBe("");
		expect(formatResetShort("invalid")).toBe("invalid");
		expect(formatResetShort("2026-12-29T10:45:00Z")).toContain("(45m)");
		expect(formatResetShort("2026-12-29T13:15:00Z")).toContain("(3h 15m)");
		expect(formatResetShort("2026-12-31T12:00:00Z")).toContain("(2d 2h)");

		const text = formatUsage({
			fetchedAt: Date.now(),
			plan: "SuperGrok",
			period: "Weekly",
			usedPercent: 25,
			periodEnd: "2026-12-30T10:00:00Z",
			breakdown: [{ product: "cli", percent: 25 }],
			prepaidCents: 1250,
		});
		expect(text).toContain("SuperGrok (Weekly)");
		expect(text).toContain("[███░░░░░░░░░] 25% used · 75% left");
		expect(text).toContain("cli 25% · prepaid $12.50");
	});

	it("fetches weekly billing + settings and falls back to monthly cents ratio", async () => {
		const fetchMock = vi.fn(async (url: string): Promise<any> => {
			if (url.includes("/billing")) {
				return {
					ok: true,
					status: 200,
					json: async () => ({
						config: {
							creditUsagePercent: 37.5,
							currentPeriod: { type: "WEEKLY", end: "2026-12-31T00:00:00Z" },
							productUsage: [{ product: "grok-cli", usagePercent: 37.5 }],
							prepaidBalance: { val: 500 },
						},
					}),
				};
			}
			return {
				ok: true,
				status: 200,
				json: async () => ({ subscription_tier_display: "SuperGrok Heavy" }),
			};
		});
		vi.stubGlobal("fetch", fetchMock);

		const model = { provider: "xai", id: "grok-4.7", api: "openai-responses" };
		const { ctx } = createMockContext({ model, apiKeys: { "grok-4.7": "tok_123" } });
		const snap = await fetchUsage(ctx);
		expect(snap.plan).toBe("SuperGrok Heavy");
		expect(snap.period).toBe("Weekly");
		expect(snap.usedPercent).toBe(37.5);
		expect(snap.prepaidCents).toBe(500);
		expect(snap.breakdown).toEqual([{ product: "grok-cli", percent: 37.5 }]);

		fetchMock.mockImplementationOnce(async () => ({
			ok: true,
			status: 200,
			json: async () => ({
				used: 200,
				monthlyLimit: 1000,
				billingPeriodEnd: "2027-01-01T00:00:00Z",
			}),
		}));
		const monthly = await fetchUsage(ctx, "CachedPlan", false);
		expect(monthly.plan).toBe("CachedPlan");
		expect(monthly.period).toBe("Monthly");
		expect(monthly.usedPercent).toBe(20);
		expect(monthly.periodEnd).toBe("2027-01-01T00:00:00Z");
	});

	it("throws when OAuth token is missing or billing endpoint fails", async () => {
		const { ctx: noAuthCtx } = createMockContext({
			model: { provider: "xai", id: "grok-4.7", api: "openai-responses" },
		});
		await expect(fetchUsage(noAuthCtx)).rejects.toThrow("xAI OAuth login required");

		vi.stubGlobal(
			"fetch",
			vi.fn(async () => ({ ok: false, status: 401 })),
		);
		const { ctx: authCtx } = createMockContext({
			model: { provider: "xai", id: "grok-4.7", api: "openai-responses" },
			apiKeys: { "grok-4.7": "bad_tok" },
		});
		await expect(fetchUsage(authCtx)).rejects.toThrow("HTTP 401");
	});
});
