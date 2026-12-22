import { NextResponse } from "next/server";
import { z } from "zod";
import { currentUser } from "@clerk/nextjs/server";
import { requireAllowlistedAuth } from "@/lib/auth";
import {
  deleteAccessEntryById,
  findAccessEntryById,
  findReportReviewer,
  isPermanentReportReviewer,
  normalizeEmail,
  SEED_EMAIL,
  setReportAccess,
  upsertAccessLabel,
} from "@/lib/access";

export const dynamic = "force-dynamic";

const updateEntrySchema = z
  .object({
    name: z.string().trim().max(120).optional(),
    canReviewReports: z.boolean().optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: "Nothing to change",
  });

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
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
    const { id } = await params;
    const entry = await findAccessEntryById(id);
    if (!entry) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const body = await request.json();
    const parsed = updateEntrySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid change" },
        { status: 400 },
      );
    }

    const { name, canReviewReports } = parsed.data;
    if (canReviewReports !== undefined) {
      // Otherwise anyone on the allowlist could give it to themselves.
      if (!(await findReportReviewer(authResult.email))) {
        return NextResponse.json(
          { error: "Only someone with report access can change it" },
          { status: 403 },
        );
      }
      if (!canReviewReports && isPermanentReportReviewer(entry.email)) {
        return NextResponse.json(
          { error: "This admin always has report access" },
          { status: 400 },
        );
      }
      await setReportAccess(id, canReviewReports);
    }
    if (name !== undefined) await upsertAccessLabel(entry.email, name);

    return NextResponse.json({
      entry: {
        ...entry,
        name: name ?? entry.name,
        canReviewReports: canReviewReports ?? entry.canReviewReports,
      },
    });
  } catch (err) {
    console.error("[PATCH /api/access/[id]]", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update entry" },
      { status: 500 },
    );
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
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
    const { id } = await params;
    const entry = await findAccessEntryById(id);
    if (!entry) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    if (normalizeEmail(entry.email) === SEED_EMAIL) {
      return NextResponse.json(
        { error: "The default admin email cannot be removed from the allowlist" },
        { status: 400 },
      );
    }

    const user = await currentUser();
    const currentEmail =
      user?.emailAddresses.find(
        (address) => address.id === user.primaryEmailAddressId,
      )?.emailAddress?.toLowerCase() ??
      user?.emailAddresses[0]?.emailAddress?.toLowerCase() ??
      null;

    if (currentEmail && normalizeEmail(entry.email) === currentEmail) {
      return NextResponse.json(
        { error: "You cannot remove your own email from the allowlist" },
        { status: 400 },
      );
    }

    await deleteAccessEntryById(id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[DELETE /api/access/[id]]", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to remove email" },
      { status: 500 },
    );
  }
}
