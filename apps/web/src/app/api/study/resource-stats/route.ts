import { NextResponse } from "next/server";
import { ensureDb } from "@/lib/db";
import { requireAllowlistedAuth } from "@/lib/auth";

export const dynamic = "force-dynamic";

const MONTHS = 12;

/** Monthly /resource totals per course, newest first. */
export async function GET() {
  const authResult = await requireAllowlistedAuth();
  if (!authResult.authorized) {
    return NextResponse.json(
      { error: authResult.status === 401 ? "Unauthorized" : "Forbidden" },
      { status: authResult.status },
    );
  }

  try {
    const guildId = process.env.GUILD_ID;
    if (!guildId) {
      return NextResponse.json({ error: "GUILD_ID is not set" }, { status: 500 });
    }
    const { ResourceStat } = await ensureDb();
    const now = new Date();
    const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - MONTHS + 1, 1));
    const items = await ResourceStat.find({
      guildId,
      month: { $gte: since.toISOString().slice(0, 7) },
    })
      .sort({ month: -1, course: 1 })
      .lean();
    return NextResponse.json({ items });
  } catch (err) {
    console.error("[GET /api/study/resource-stats]", err);
    return NextResponse.json({ error: "Failed to load totals" }, { status: 500 });
  }
}
