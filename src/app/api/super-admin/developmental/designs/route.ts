import { NextResponse } from "next/server";
import { verifySuperAdmin } from "@/lib/api-auth";
import { getServiceClient } from "@/lib/supabase/service";
import {
  listPlatformTemplates,
  createPlatformTemplate,
} from "@/lib/developmental/service";

/**
 * GET  /api/super-admin/developmental/designs — the platform shelf of
 *      developmental designs (the "Early Years" starter and any added later).
 * POST /api/super-admin/developmental/designs — add a design to that shelf.
 *
 * Platform designs carry a name and rating columns only. Categories and
 * statements belong to whichever school adopts the design, so one school's
 * curriculum never appears in another school's report.
 */
export async function GET(request: Request) {
  const { authorized } = await verifySuperAdmin(request);
  if (!authorized) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const designs = await listPlatformTemplates(getServiceClient());
  return NextResponse.json({ designs });
}

export async function POST(request: Request) {
  const { authorized, userId } = await verifySuperAdmin(request);
  if (!authorized) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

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

  const result = await createPlatformTemplate(getServiceClient(), userId ?? null, {
    name,
    description,
    ratings,
    theme,
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });

  return NextResponse.json({ id: result.value.id }, { status: 201 });
}
