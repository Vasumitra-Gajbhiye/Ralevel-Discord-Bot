import { NextResponse } from "next/server";
import { isValidObjectId } from "mongoose";
import { normalizeDefinitionExtras } from "@ralevel/db";
import { RESOURCES } from "@ralevel/shared/resourceCatalogue";
import { ensureDb } from "@/lib/db";
import { requireAllowlistedAuth } from "@/lib/auth";

type Context = { params: Promise<{ id: string }> };

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

/**
 * Save the reviewed example, confused term and link of a definition. `revision`
 * is the version the reviewer read: if the text has changed since, nothing is
 * saved.
 */
export async function PUT(request: Request, context: Context) {
  const authResult = await requireAllowlistedAuth();
  if (!authResult.authorized) {
    return fail(authResult.status === 401 ? "Unauthorized" : "Forbidden", authResult.status);
  }

  try {
    const { id } = await context.params;
    if (!isValidObjectId(id)) return fail("Not found", 404);

    const body = await request.json().catch(() => null);
    const result = normalizeDefinitionExtras(body);
    if (!result.ok) return fail(result.errors.join(" "), 400);
    const { extras } = result;
    // Past papers are withheld for more reasons than one link can explain.
    if (extras.resourceId && !RESOURCES.some((r) => r.id === extras.resourceId && !r.paper)) {
      return fail("Pick a link from the list.", 400);
    }
    const revision = body?.revision;
    if (!Number.isInteger(revision) || revision < 1) {
      return fail("Reload the page and try again.", 400);
    }

    const { Definition } = await ensureDb();
    const updated = await Definition.findOneAndUpdate(
      // The oldest records have no revision and count as 1.
      { _id: id, revision: revision === 1 ? { $in: [1, null] } : revision },
      {
        $set: {
          extras: {
            ...extras,
            forRevision: revision,
            reviewedBy: authResult.email,
            reviewedAt: new Date(),
          },
        },
      },
      { new: true, runValidators: true },
    );
    if (!updated) {
      return fail(
        "This definition was changed or deleted while you were editing. Reload the page and check the new text.",
        409,
      );
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[PUT /api/definitions/extras]", err);
    return fail("Couldn't save. Please try again.", 500);
  }
}

/** Withdraw everything a reviewer added. The definition itself stays. */
export async function DELETE(_request: Request, context: Context) {
  const authResult = await requireAllowlistedAuth();
  if (!authResult.authorized) {
    return fail(authResult.status === 401 ? "Unauthorized" : "Forbidden", authResult.status);
  }

  try {
    const { id } = await context.params;
    if (!isValidObjectId(id)) return fail("Not found", 404);
    const { Definition } = await ensureDb();
    const updated = await Definition.findByIdAndUpdate(id, { $unset: { extras: 1 } });
    if (!updated) return fail("Not found", 404);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[DELETE /api/definitions/extras]", err);
    return fail("Couldn't withdraw it. Please try again.", 500);
  }
}
