import { describe, it, expect } from "vitest";
import { fakeSupabase, fakeError, fakeOk } from "@/lib/ai/__tests__/fake-supabase";
import { ATTENDANCE_FEATURE_KEY, readAttendanceEntitlement } from "../entitlement";

/**
 * Attendance is the ONE feature whose default is ON.
 *
 * Every other feature switch (CBT, website, AI, finance) defaults to NO, because
 * shipping the code must not hand it to every school. Attendance is the opposite:
 * the register is a daily teaching workflow every school already uses, so hiding
 * it the day this shipped would break the product for all of them.
 *
 * These tests pin that posture:
 *   - no row means YES
 *   - an explicit false means no
 *   - a truthy-but-not-true value is still no
 *   - an unreadable flag is a NO (fail closed), and says why
 */

const SCHOOL_ID = "11111111-1111-1111-1111-111111111111";

const answering = (row: unknown) =>
  fakeSupabase({ select: () => fakeOk(row === null ? [] : [row]) });

describe("readAttendanceEntitlement", () => {
  it("allows when the school has no row at all — default is YES", async () => {
    const { client } = answering(null);
    await expect(readAttendanceEntitlement(client, SCHOOL_ID)).resolves.toEqual({
      enabled: true,
      error: null,
    });
  });

  it("denies only when the row exists and is switched off", async () => {
    const { client } = answering({ is_enabled: false });
    expect((await readAttendanceEntitlement(client, SCHOOL_ID)).enabled).toBe(false);
  });

  it("allows on an explicit true", async () => {
    const { client } = answering({ is_enabled: true });
    expect(await readAttendanceEntitlement(client, SCHOOL_ID)).toEqual({
      enabled: true,
      error: null,
    });
  });

  it("does not treat a null column as permission", async () => {
    const { client } = answering({ is_enabled: null });
    expect((await readAttendanceEntitlement(client, SCHOOL_ID)).enabled).toBe(false);
  });

  it("fails CLOSED when the read errors, and reports why", async () => {
    const { client } = fakeSupabase({ select: () => fakeError("connection reset") });

    const result = await readAttendanceEntitlement(client, SCHOOL_ID);

    expect(result.enabled).toBe(false);
    expect(result.error).toContain("connection reset");
  });

  it("asks school_features for this school's attendance flag and nothing else", async () => {
    const { client, selects } = answering({ is_enabled: true });

    await readAttendanceEntitlement(client, SCHOOL_ID);

    expect(selects).toHaveLength(1);
    expect(selects[0].table).toBe("school_features");
    expect(selects[0].columns).toBe("is_enabled");
    expect(selects[0].filters).toEqual([
      ["school_id", SCHOOL_ID],
      ["feature_key", ATTENDANCE_FEATURE_KEY],
    ]);
  });

  it("keys on 'attendance'", () => {
    expect(ATTENDANCE_FEATURE_KEY).toBe("attendance");
  });
});
