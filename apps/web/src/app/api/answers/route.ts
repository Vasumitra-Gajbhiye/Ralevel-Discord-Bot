import { NextResponse } from "next/server";
import { z } from "zod";
import { listAnswers } from "@ralevel/db";
import { requireAnswerAccess } from "@/lib/auth";
import { ensureDb } from "@/lib/db";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 10;

const querySchema = z.object({
  view: z.enum(["review", "publish", "live", "update", "closed"]).default("review"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

/** Community answers for reviewers. Works whether or not the feature is on. */
export async function GET(request: Request) {
  try {
    const authResult = await requireAnswerAccess();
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
    const { userId, email, name, discordUserId } = authResult;
    const result = await listAnswers({
      guildId,
      ...parsed.data,
      pageSize: PAGE_SIZE,
      viewer: { id: userId, email, name, discordUserId },
    });
    return NextResponse.json({
      ...result,
      pageSize: PAGE_SIZE,
      isIdentified: discordUserId !== "",
    });
  } catch (err) {
    console.error("[GET /api/answers]", describeError(err));
    return NextResponse.json({ error: "Couldn't load the answers" }, { status: 500 });
  }
}

/** Not the message: it can repeat what someone wrote. */
const describeError = (err: unknown) =>
  err instanceof Error ? `${err.name} ${(err as { code?: unknown }).code ?? ""}` : "unknown error";
