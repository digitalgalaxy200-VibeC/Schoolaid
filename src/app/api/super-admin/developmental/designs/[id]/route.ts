import { NextResponse } from "next/server";
import { verifySuperAdmin } from "@/lib/api-auth";
import { getServiceClient } from "@/lib/supabase/service";
import {
  updatePlatformTemplate,
  deletePlatformTemplate,
} from "@/lib/developmental/service";

/**
 * PATCH  /api/super-admin/developmental/designs/{id} — edit name, description
 *        and rating columns.
 * DELETE /api/super-admin/developmental/designs/{id} — soft delete (60 days).
 *
 * Categories and statements are deliberately not editable here: they belong to
 * each school's own copy, not to the shared shelf.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { authorized } = await verifySuperAdmin(request);
  if (!authorized) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const body = (await request.json().catch(() => null)) as {
    name?: unknown;
    description?: unknown;
    ratings?: unknown;
    theme?: unknown;
  } | null;

  const name = typeof body?.name === "string" ? body.name : "";
  const description = typeof body?.description === "string" ? body.description : null;
  const ratings = Array.isArray(body?.ratings)
    ? body.ratings.filter((r): r is string => typeof r === "string")
    : undefined;
  const theme = typeof body?.theme === "string" ? body.theme : undefined;

  const result = await updatePlatformTemplate(getServiceClient(), id, {
    name,
    description,
    ratings,
    theme,
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });

  return NextResponse.json({ id: result.value.id });
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { authorized } = await verifySuperAdmin(request);
  if (!authorized) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const result = await deletePlatformTemplate(getServiceClient(), id);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });

  return NextResponse.json({ success: true, deleted_at: result.value.deleted_at });
}
