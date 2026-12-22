import { NextResponse } from "next/server";
import { z } from "zod";
import { applyAnswerAction, normalizeAnswerUrl } from "@ralevel/db";
import type { AnswerContent } from "@ralevel/db/answerConfig";
import { mentionsUnreleasedPaper } from "@ralevel/shared/cambridgePapers";
import { isKnownScope } from "@ralevel/shared/studyTopics";
import { getAnswerPageProblem } from "@/lib/answerPage";
import { requireAnswerAccess } from "@/lib/auth";
import { ensureDb } from "@/lib/db";

export const dynamic = "force-dynamic";

const contentSchema = z.object({
  title: z.string(),
  explanation: z.string(),
  misconception: z.string(),
  source: z.string(),
  topicId: z.string(),
  years: z.string(),
  reviewBy: z.string(),
});
const actionSchema = z.object({
  action: z.string(),
  // The version of the answer the reviewer was looking at
  revision: z.number().int(),
  reason: z.string(),
  // For "publish": the page, and that they compared it with the approved text
  url: z.string().optional(),
  confirmed: z.boolean().optional(),
  // For "edit"
  content: contentSchema.optional(),
});

function getContentProblem(content: AnswerContent | undefined): string | null {
  if (!content) return "Invalid change";
  if (!isKnownScope(content)) return "Choose a topic and exam years from the lists.";
  const { title, explanation, misconception, source } = content;
  return mentionsUnreleasedPaper([title, explanation, misconception, source].join("\n"))
    ? "That exam series isn't over, so its papers can't be used."
    : null;
}

async function getPublishProblem(url?: string, confirmed?: boolean): Promise<string | null> {
  if (confirmed !== true) return "Confirm that the page matches the approved text.";
  const page = normalizeAnswerUrl(url);
  if (!page) return "Use the full address of a page on https://ralevel.com.";
  return getAnswerPageProblem(page);
}

/**
 * Approve, request changes, reject, edit, confirm the published page or withdraw.
 * Who may do what is decided in applyAnswerAction. Answers 409 with the current
 * entry when it has changed since the reviewer loaded it.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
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

    const parsed = actionSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid action" }, { status: 400 });
    }
    const { confirmed, ...action } = parsed.data;
    const problem =
      action.action === "edit"
        ? getContentProblem(action.content)
        : action.action === "publish"
          ? await getPublishProblem(action.url, confirmed)
          : null;
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });

    const { id } = await context.params;
    await ensureDb();
    const { userId, email, name, discordUserId } = authResult;
    const result = await applyAnswerAction({
      guildId,
      answerId: id,
      ...action,
      actor: { id: userId, email, name, discordUserId },
    });
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error, item: result.answer },
        { status: result.status },
      );
    }
    return NextResponse.json({ item: result.answer });
  } catch (err) {
    // Not the message: a validation error repeats the text.
    const kind = err instanceof Error ? `${err.name} ${(err as { code?: unknown }).code ?? ""}` : "unknown error";
    console.error("[POST /api/answers/[id]]", kind);
    return NextResponse.json({ error: "Couldn't save. Please try again." }, { status: 500 });
  }
}
