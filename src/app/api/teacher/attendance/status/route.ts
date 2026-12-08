import { NextResponse } from "next/server";
import { verifyTeacher } from "@/lib/school-auth";
import { readAttendanceEntitlement } from "@/lib/attendance/entitlement";
import { getServiceClient } from "@/lib/supabase/service";

/**
 * GET /api/teacher/attendance/status → `{ enabled }`
 *
 * The one thing the teacher navigation needs to decide whether the Attendance
 * entry under "Students" should appear. Absent feature row means ON (see
 * `readAttendanceEntitlement`); an explicit off switches it off.
 *
 * FAILS CLOSED on a read error: a database problem hides the entry rather than
 * showing a screen that cannot save.
 */
export async function GET() {
  const { authorized, school_id } = await verifyTeacher();
  if (!authorized || !school_id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const entitlement = await readAttendanceEntitlement(getServiceClient(), school_id);

  return NextResponse.json({ enabled: entitlement.enabled });
}
