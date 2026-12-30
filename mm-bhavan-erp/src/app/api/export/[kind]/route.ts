// Downloads: MIS reports as Excel or printable PDF page, accounting exports, tenant backup.
import { NextRequest, NextResponse } from "next/server";
import { db, COOKIE } from "@/server/boot";
import { loadSession, AppError } from "@/server/core";
import { runReport, toXlsx, toPrintHtml } from "@/server/svc/reports";
import { exportAccounts } from "@/server/svc/finance";
import { exportTenant, brand } from "@/server/svc/admin";
export async function GET(req: NextRequest, ctx: { params: Promise<{ kind: string }> }) {
  const { kind } = await ctx.params;
  const q = Object.fromEntries(req.nextUrl.searchParams);
  try {
    const d = await db();
    const s = await loadSession(d, req.cookies.get(COOKIE)?.value);
    if (!s) return new NextResponse("Please sign in again", { status: 401 });
    if (kind === "report") {
      const r = await runReport(d, s, q.report, q);
      if (q.format === "xlsx") return new NextResponse(new Uint8Array(await toXlsx(r.title, r.columns, r.rows, r.total)), { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${r.key}-${r.from}-${r.to}.xlsx"` } });
      const b = await brand(d, s.tenantId);
      return new NextResponse(toPrintHtml(r.title, `${r.from} to ${r.to}`, r.columns, r.rows, r.total, b?.app_name ?? ""), { headers: { "Content-Type": "text/html; charset=utf-8" } });
    }
    if (kind === "accounts") { const x = await exportAccounts(d, s, q as any); return new NextResponse(x.body, { headers: { "Content-Type": x.mime, "Content-Disposition": `attachment; filename="${x.filename}"` } }); }
    if (kind === "backup") { const x = await exportTenant(d, s); return new NextResponse(JSON.stringify(x), { headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="backup-${new Date().toISOString().slice(0, 10)}.json"` } }); }
    return new NextResponse("Unknown export", { status: 404 });
  } catch (e: any) {
    if (e instanceof AppError) return new NextResponse(e.message, { status: e.status });
    console.error("[export]", e); return new NextResponse("Export failed", { status: 500 });
  }
}
