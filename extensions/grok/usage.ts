import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

const BILLING_URL = "https://cli-chat-proxy.grok.com/v1/billing?format=credits";
const SETTINGS_URL = "https://cli-chat-proxy.grok.com/v1/settings";
const TOKEN_AUTH_HEADER = "xai-grok-cli";
const TIMEOUT_MS = 10_000;
export const USAGE_REFRESH_MS = 60_000;

export interface UsageSnapshot {
	fetchedAt: number;
	plan?: string;
	period: "Weekly" | "Monthly";
	usedPercent: number;
	periodEnd?: string;
	breakdown: Array<{ product: string; percent: number }>;
	prepaidCents?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value);
}

function readCents(value: unknown): number | undefined {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (isRecord(value) && typeof value.val === "number" && Number.isFinite(value.val)) return value.val;
	return undefined;
}

export function formatPercent(value: number): string {
	const v = Math.max(0, Math.min(100, value));
	return Number.isInteger(v) ? `${v}%` : `${v.toFixed(1)}%`;
}

export function formatResetShort(iso: string | undefined): string {
	if (!iso) return "";
	const ms = Date.parse(iso);
	if (!Number.isFinite(ms)) return iso;
	const d = new Date(ms);
	const pad = (n: number) => String(n).padStart(2, "0");
	const date = `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
	const diffMin = Math.max(0, Math.floor((ms - Date.now()) / 60_000));
	const days = Math.floor(diffMin / 1440);
	const hours = Math.floor((diffMin % 1440) / 60);
	const mins = diffMin % 60;
	const left = days > 0 ? `${days}d ${hours}h` : hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
	return `${date} (${left})`;
}

export function formatUsage(u: UsageSnapshot): string {
	const width = 12;
	const filled = Math.round((Math.max(0, Math.min(100, u.usedPercent)) / 100) * width);
	const bar = `${"█".repeat(filled)}${"░".repeat(Math.max(0, width - filled))}`;
	const rem = Math.max(0, 100 - u.usedPercent);
	const reset = u.periodEnd ? ` · resets ${formatResetShort(u.periodEnd)}` : "";
	const lines = [
		`${u.plan || "xAI"} (${u.period})`,
		`[${bar}] ${formatPercent(u.usedPercent)} used · ${formatPercent(rem)} left${reset}`,
	];
	const extras: string[] = [];
	if (u.breakdown.length > 0) {
		extras.push(u.breakdown.map((b) => `${b.product} ${formatPercent(b.percent)}`).join(", "));
	}
	if (u.prepaidCents !== undefined) {
		extras.push(`prepaid $${(u.prepaidCents / 100).toFixed(2)}`);
	}
	if (extras.length > 0) lines.push(extras.join(" · "));
	return lines.join("\n");
}

async function resolveXaiToken(ctx: ExtensionContext): Promise<string> {
	const candidates = [
		ctx.model?.provider === "xai" ? ctx.model : undefined,
		ctx.modelRegistry.find("xai", "grok-4.7"),
		...ctx.modelRegistry.getAll().filter((m) => m.provider === "xai"),
	];
	const seen = new Set<string>();
	for (const model of candidates) {
		if (!model || seen.has(model.id)) continue;
		seen.add(model.id);
		try {
			const auth = await ctx.modelRegistry.getApiKeyAndHeaders(model);
			if (auth.ok && auth.apiKey) return auth.apiKey;
		} catch {}
	}
	throw new Error("xAI OAuth login required (/login)");
}

export async function fetchUsage(ctx: ExtensionContext, cachedPlan?: string, fetchPlan = false): Promise<UsageSnapshot> {
	const token = await resolveXaiToken(ctx);
	const headers = {
		Authorization: `Bearer ${token}`,
		"x-xai-token-auth": TOKEN_AUTH_HEADER,
		Accept: "application/json",
	};

	const [billingRes, settingsRes] = await Promise.all([
		fetch(BILLING_URL, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) }),
		fetchPlan || !cachedPlan
			? fetch(SETTINGS_URL, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => undefined)
			: Promise.resolve(undefined),
	]);

	if (!billingRes.ok) {
		throw new Error(`HTTP ${billingRes.status} (requires xAI subscription OAuth)`);
	}

	const raw = (await billingRes.json()) as unknown;
	const root = isRecord(raw) ? raw : {};
	const cfg = isRecord(root.config) ? root.config : root;
	const periodObj = isRecord(cfg.currentPeriod) ? cfg.currentPeriod : undefined;

	let plan = cachedPlan;
	if (settingsRes?.ok) {
		try {
			const s = (await settingsRes.json()) as unknown;
			if (isRecord(s) && typeof s.subscription_tier_display === "string") plan = s.subscription_tier_display;
		} catch {}
	}

	const usedCents = readCents(cfg.used);
	const limitCents = readCents(cfg.monthlyLimit);
	const hasCreditPct = typeof cfg.creditUsagePercent === "number" && Number.isFinite(cfg.creditUsagePercent);
	const usedPercent = hasCreditPct
		? (cfg.creditUsagePercent as number)
		: usedCents !== undefined && limitCents && limitCents > 0
			? (usedCents / limitCents) * 100
			: 0;

	const rawPeriod = typeof periodObj?.type === "string" ? periodObj.type : "";
	const period: "Weekly" | "Monthly" = rawPeriod.includes("MONTHLY") || !hasCreditPct ? "Monthly" : "Weekly";
	const periodEnd =
		(typeof periodObj?.end === "string" && periodObj.end) ||
		(typeof cfg.billingPeriodEnd === "string" && cfg.billingPeriodEnd) ||
		undefined;

	const breakdown: Array<{ product: string; percent: number }> = [];
	if (Array.isArray(cfg.productUsage)) {
		for (const item of cfg.productUsage) {
			if (isRecord(item) && typeof item.product === "string" && typeof item.usagePercent === "number") {
				breakdown.push({ product: item.product, percent: item.usagePercent });
			}
		}
	}

	return {
		fetchedAt: Date.now(),
		plan,
		period,
		usedPercent,
		periodEnd,
		breakdown,
		prepaidCents: readCents(cfg.prepaidBalance),
	};
}
