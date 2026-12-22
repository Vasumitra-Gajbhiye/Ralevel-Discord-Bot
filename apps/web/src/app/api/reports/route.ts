import { NextResponse } from "next/server";
import { z } from "zod";
import { listReportCases } from "@ralevel/db";
import { requireReportAccess } from "@/lib/auth";
import { ensureDb } from "@/lib/db";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 20;

const querySchema = z.object({
  view: z.enum(["active", "closed"]).default("active"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

/** Report cases for staff. Works whether or not members can send new reports. */
export async function GET(request: Request) {
  try {
    const authResult = await requireReportAccess();
    if (!authResult.authorized) {
      return NextResponse.json(
        { error: authResult.status === 401 ? "Unauthorized" : "Forbidden" },
        { status: authResult.status },
      );
    }
    const guildId = process.env.GUILD_ID;
    if (!guildId) {
      return NextResponse.json({ error: "GUILD_ID is not set" }, { status: 500 });
    }

    const parsed = querySchema.safeParse(
      Object.fromEntries(new URL(request.url).searchParams),
    );
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid page or view" }, { status: 400 });
    }

    await ensureDb();
    const { items, total } = await listReportCases({
      guildId,
      ...parsed.data,
      pageSize: PAGE_SIZE,
    });
    return NextResponse.json({
      items,
      total,
      pageSize: PAGE_SIZE,
      viewerId: authResult.userId,
    });
  } catch (err) {
    console.error("[GET /api/reports]", err);
    return NextResponse.json({ error: "Couldn't load the reports" }, { status: 500 });
  }
}
