import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * School-level ATTENDANCE entitlement — "should this school see the register?"
 *
 * Stored in `school_features` like every other feature switch, so a platform
 * administrator can turn it on or off per school from one screen.
 *
 * DEFAULT IS ON, AND THAT IS DELIBERATE
 * -------------------------------------
 * Finance, CBT, Website and AI default to OFF because they are opt-in modules.
 * Attendance is the opposite: it is a daily teaching workflow, and every school
 * already uses it. Defaulting it to OFF would hide the register from every
 * school the moment this shipped, and each one would have to be switched back
 * on. So an ABSENT row means "on"; only an explicit `is_enabled = false` turns
 * it off.
 *
 * A READ ERROR still fails closed (off): a database problem must not silently
 * show a screen that cannot save anything.
 */

/** The `school_features.feature_key` that controls attendance for a school. */
export const ATTENDANCE_FEATURE_KEY = "attendance";

export type AttendanceEntitlement = {
  enabled: boolean;
  /** Set when the check itself could not be performed. */
  error: string | null;
};

export async function readAttendanceEntitlement(
  supabase: SupabaseClient,
  schoolId: string,
): Promise<AttendanceEntitlement> {
  const { data, error } = await supabase
    .from("school_features")
    .select("is_enabled")
    .eq("school_id", schoolId)
    .eq("feature_key", ATTENDANCE_FEATURE_KEY)
    .maybeSingle();

  if (error) {
    return {
      enabled: false,
      error: `Could not read the school's attendance entitlement: ${error.message}`,
    };
  }

  return { enabled: data ? data.is_enabled === true : true, error: null };
}
