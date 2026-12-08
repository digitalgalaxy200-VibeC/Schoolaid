import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * School-level FINANCE entitlement — "may this school see fees at all?"
 *
 * Same question, same table, same posture as CBT and the Website Engine
 * (`src/lib/cbt/entitlement.ts`, `src/lib/site/entitlement.ts`). `school_features`
 * is the platform's one answer to "is feature X on for school Y"; a second
 * mechanism would be two places to look and two ways to be wrong.
 *
 * DEFAULT IS DENY. No row means off. A school that has not been given finance
 * does not see fee statistics on its dashboard and does not get the Finance
 * section in its menu.
 *
 * FAILS CLOSED: a read that errors is not permission. The error is reported so
 * the cause stays visible instead of looking like an ordinary "switched off".
 */

/** The `school_features.feature_key` that unlocks finance for a school. */
export const FINANCE_FEATURE_KEY = "finance";

export type FinanceEntitlement = {
  enabled: boolean;
  /** Set when the check itself could not be performed. */
  error: string | null;
};

export async function readFinanceEntitlement(
  supabase: SupabaseClient,
  schoolId: string,
): Promise<FinanceEntitlement> {
  const { data, error } = await supabase
    .from("school_features")
    .select("is_enabled")
    .eq("school_id", schoolId)
    .eq("feature_key", FINANCE_FEATURE_KEY)
    .maybeSingle();

  if (error) {
    return {
      enabled: false,
      error: `Could not read the school's finance entitlement: ${error.message}`,
    };
  }

  return { enabled: data?.is_enabled === true, error: null };
}
