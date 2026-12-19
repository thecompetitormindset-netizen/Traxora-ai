export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Temporary preview-only probe: how fresh CBOE's option files are after hours, and Nasdaq's chain shape.
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

async function get(url: string, referer: string) {
  const res = await fetch(url, { cache: "no-store", headers: { "User-Agent": UA, Referer: referer, Accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
  return { status: res.status, lastModified: res.headers.get("last-modified"), body: await res.text() };
}

export async function GET(req: Request) {
  if (process.env.VERCEL_ENV === "production") return new Response("Not found", { status: 404 });
  const u = new URL(req.url);
  const mode = u.searchParams.get("mode") ?? "cboe";
  if (mode === "nasdaq") {
    const s = (u.searchParams.get("symbol") ?? "CSCO").toUpperCase().replace(/[^A-Z.]/g, "");
    const from = u.searchParams.get("from") ?? "2027-01-15", to = u.searchParams.get("to") ?? from;
    const r = await get(`https://api.nasdaq.com/api/quote/${s}/option-chain?assetclass=stocks&fromdate=${from}&todate=${to}&excode=oprac&callput=callput&money=all&type=all&limit=500`, "https://www.nasdaq.com/");
    return new Response(r.body.slice(0, 20000), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  }
  const syms = (u.searchParams.get("symbols") ?? "CSCO,AAPL,BABA,FTNT,META,SPY,NVDA,TSLA").toUpperCase().split(",").slice(0, 20);
  const out = [];
  for (const s of syms) {
    try {
      const r = await get(`https://cdn-api.cboe.com/api/global/delayed_quotes/options/${s}.json`, "https://www.cboe.com/");
      let j: any = null; try { j = JSON.parse(r.body); } catch { /* */ }
      out.push({ s, status: r.status, lastModified: r.lastModified, timestamp: j?.timestamp ?? null, price: j?.data?.current_price ?? null, last_trade_time: j?.data?.last_trade_time ?? null });
    } catch (e) { out.push({ s, error: String(e) }); }
    await new Promise(r => setTimeout(r, 400));
  }
  return Response.json(out, { headers: { "Cache-Control": "no-store" } });
}
