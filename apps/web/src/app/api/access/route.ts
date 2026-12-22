import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAllowlistedAuth } from "@/lib/auth";
import {
  addAccessEntry,
  ensureSeedAllowlist,
  findAnswerReviewer,
  findReportReviewer,
  listAccessEntries,
  normalizeEmail,
} from "@/lib/access";

export const dynamic = "force-dynamic";

export async function GET() {
  const authResult = await requireAllowlistedAuth();
  if (!authResult.authorized) {
    return NextResponse.json(
      {
        error: authResult.status === 401 ? "Unauthorized" : "Forbidden",
      },
      { status: authResult.status },
    );
  }

  try {
    await ensureSeedAllowlist();
    const [entries, reportReviewer, answerReviewer] = await Promise.all([
      listAccessEntries(),
      findReportReviewer(authResult.email),
      findAnswerReviewer(authResult.email),
    ]);
    return NextResponse.json({
      entries,
      canGrantReports: reportReviewer !== null,
      canGrantAnswers: answerReviewer !== null,
    });
  } catch (err) {
    console.error("[GET /api/access]", err);
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Failed to load access list",
      },
      { status: 500 },
    );
  }
}

const addAccessSchema = z.object({
  email: z.string().trim().email(),
  name: z.string().trim().max(120).optional(),
});

export async function POST(request: Request) {
  const authResult = await requireAllowlistedAuth();
  if (!authResult.authorized) {
    return NextResponse.json(
      {
        error: authResult.status === 401 ? "Unauthorized" : "Forbidden",
      },
      { status: authResult.status },
    );
  }

  try {
    const body = await request.json();
    const parsed = addAccessSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid input" },
        { status: 400 },
      );
    }

    const email = normalizeEmail(parsed.data.email);
    const name = parsed.data.name?.trim() ?? "";
    const existing = await listAccessEntries();
    if (existing.some((entry) => normalizeEmail(entry.email) === email)) {
      return NextResponse.json(
        { error: "Email is already on the allowlist" },
        { status: 409 },
      );
    }

    const entry = await addAccessEntry(email, name);
    return NextResponse.json({ entry });
  } catch (err) {
    console.error("[POST /api/access]", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to add email" },
      { status: 500 },
    );
  }
}
