import { NextResponse } from "next/server";
import { z } from "zod";
import { applyReportAction } from "@ralevel/db";
import { requireReportAccess } from "@/lib/auth";
import { ensureDb } from "@/lib/db";

export const dynamic = "force-dynamic";

const actionSchema = z.object({
  action: z.string(),
  // The version of the case the moderator was looking at
  revision: z.number().int(),
  reason: z.string(),
});

/**
 * Claim, release, escalate, dismiss or resolve a case. Answers 409 with the
 * current case when it has changed since the moderator loaded it.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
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

    const parsed = actionSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid action" }, { status: 400 });
    }

    const { id } = await context.params;
    await ensureDb();
    const { userId, email, name } = authResult;
    const result = await applyReportAction({
      guildId,
      caseId: id,
      ...parsed.data,
      actor: { id: userId, email, name },
    });
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error, item: result.reportCase },
        { status: result.status },
      );
    }
    return NextResponse.json({ item: result.reportCase });
  } catch (err) {
    console.error("[POST /api/reports/[id]]", err);
    return NextResponse.json({ error: "Couldn't save. Please try again." }, { status: 500 });
  }
}
