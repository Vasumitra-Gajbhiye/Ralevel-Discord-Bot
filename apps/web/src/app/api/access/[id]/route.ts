import { NextResponse } from "next/server";
import { z } from "zod";
import { currentUser } from "@clerk/nextjs/server";
import { requireAllowlistedAuth } from "@/lib/auth";
import {
  deleteAccessEntryById,
  findAccessEntryById,
  findAnswerReviewer,
  findReportReviewer,
  isPermanentAdmin,
  normalizeEmail,
  SEED_EMAIL,
  setAccessPermissions,
  upsertAccessLabel,
} from "@/lib/access";

export const dynamic = "force-dynamic";

const updateEntrySchema = z
  .object({
    name: z.string().trim().max(120).optional(),
    canReviewReports: z.boolean().optional(),
    canReviewAnswers: z.boolean().optional(),
    // Empty takes it off again
    discordUserId: z
      .string()
      .trim()
      .regex(/^(?:\d{17,20})?$/, "A Discord ID is 17 to 20 digits")
      .optional(),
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

    const { name, ...permissions } = parsed.data;
    const { canReviewReports, canReviewAnswers, discordUserId } = permissions;
    if (canReviewReports !== undefined) {
      // Otherwise anyone on the allowlist could give it to themselves.
      if (!(await findReportReviewer(authResult.email))) {
        return NextResponse.json(
          { error: "Only someone with report access can change it" },
          { status: 403 },
        );
      }
      if (!canReviewReports && isPermanentAdmin(entry.email)) {
        return NextResponse.json(
          { error: "This admin always has report access" },
          { status: 400 },
        );
      }
    }
    if (canReviewAnswers !== undefined || discordUserId !== undefined) {
      if (!(await findAnswerReviewer(authResult.email))) {
        return NextResponse.json(
          { error: "Only someone with answer access can change it" },
          { status: 403 },
        );
      }
      if (canReviewAnswers === false && isPermanentAdmin(entry.email)) {
        return NextResponse.json(
          { error: "This admin always has answer access" },
          { status: 400 },
        );
      }
      // It shows which suggestions are theirs, so they can't approve those.
      if (
        discordUserId !== undefined &&
        normalizeEmail(entry.email) === normalizeEmail(authResult.email)
      ) {
        return NextResponse.json(
          { error: "Someone else with answer access has to set your Discord ID" },
          { status: 403 },
        );
      }
    }
    if (Object.keys(permissions).length) {
      try {
        await setAccessPermissions(id, permissions);
      } catch (err) {
        if ((err as { code?: number }).code !== 11000) throw err;
        return NextResponse.json(
          { error: "Someone else on this list already has that Discord ID" },
          { status: 409 },
        );
      }
    }
    if (name !== undefined) await upsertAccessLabel(entry.email, name);

    return NextResponse.json({
      entry: {
        ...entry,
        ...permissions,
        name: name ?? entry.name,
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
