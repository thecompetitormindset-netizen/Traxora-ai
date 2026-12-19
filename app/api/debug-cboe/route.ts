export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Temporary preview-only probe: which CBOE address returns current data after hours.
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

export async function GET(req: Request) {
  if (process.env.VERCEL_ENV === "production") return new Response("Not found", { status: 404 });
  const symbol = (new URL(req.url).searchParams.get("symbol") ?? "CSCO").toUpperCase().replace(/[^A-Z.]/g, "");
  const urls = [
    `https://cdn-api.cboe.com/api/global/delayed_quotes/options/${symbol}.json`,
    `https://cdn.cboe.com/api/global/delayed_quotes/options/${symbol}.json`,
    `https://cdn-api.cboe.com/api/global/delayed_quotes/options/${symbol}.json?_=${Date.now()}`,
    `https://cdn.cboe.com/api/global/delayed_quotes/quotes/${symbol}.json`,
    `https://api.nasdaq.com/api/quote/${symbol}/option-chain?assetclass=stocks&limit=5`,
  ];
  const out = await Promise.all(urls.map(async url => {
    try {
      const res = await fetch(url, { cache: "no-store", redirect: "follow", headers: { "User-Agent": UA, Referer: url.includes("nasdaq") ? "https://www.nasdaq.com/" : "https://www.cboe.com/", Accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
      const hdr: Record<string, string> = {};
      for (const k of ["age", "cache-control", "last-modified", "date", "cf-cache-status", "x-cache", "etag", "expires"]) { const v = res.headers.get(k); if (v) hdr[k] = v; }
      const text = await res.text();
      let j: any = null; try { j = JSON.parse(text); } catch { /* not json */ }
      const d = j?.data ?? {};
      return { url, status: res.status, final: res.url, hdr, timestamp: j?.timestamp ?? null, current_price: d.current_price ?? null,
        prev_close: d.prev_day_close ?? d.close ?? null, last_trade_time: d.last_trade_time ?? null, n_options: Array.isArray(d.options) ? d.options.length : null,
        sample: Array.isArray(d.options) ? d.options.slice(0, 1) : (url.includes("nasdaq") ? text.slice(0, 600) : null) };
    } catch (e) { return { url, error: String(e) }; }
  }));
  return Response.json(out, { headers: { "Cache-Control": "no-store" } });
}
