import { describe, it, expect } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  allowanceAfterReversal,
  isMissingGrantsTable,
  loadAttemptGrants,
  netGranted,
  remainingGrant,
  resolveAllowance,
  reverseableAttempts,
  validateGrantAmount,
  type AttemptGrant,
} from "../grants";

const grant = (over: Partial<AttemptGrant> = {}): AttemptGrant => ({
  id: "grant-1",
  school_id: "school-1",
  assessment_id: "asm-1",
  student_id: "stu-1",
  additional_attempts: 2,
  reversed_attempts: 0,
  reason: null,
  granted_by: "profile-1",
  created_at: "2026-11-10T09:00:00.000Z",
  reversed_at: null,
  reversed_by: null,
  reversal_reason: null,
  ...over,
});

/**
 * A chainable, thenable stand-in for a PostgREST query builder.
 *
 * `loadAttemptGrants` only needs `from().select().eq().eq().order()[.in()]`, and
 * the real builder is awaited at the end. Implementing `then` here makes the
 * fake resolve exactly where the real one does, with no timing assumptions.
 */
function fakeClient(result: { data?: unknown[] | null; error?: unknown }): SupabaseClient {
  const builder: Record<string, unknown> = {};
  const chain = () => builder;
  builder.select = chain;
  builder.eq = chain;
  builder.in = chain;
  builder.order = chain;
  builder.then = (resolve: unknown, reject: unknown) =>
    Promise.resolve(result).then(resolve as never, reject as never);
  return { from: chain } as unknown as SupabaseClient;
}

describe("resolveAllowance", () => {
  it("is just max_attempts when there are no grants", () => {
    expect(resolveAllowance(1, [])).toBe(1);
  });

  it("adds every grant's unused attempts to the base limit", () => {
    expect(resolveAllowance(1, [grant({ additional_attempts: 2 })])).toBe(3);
    expect(
      resolveAllowance(1, [
        grant({ id: "g1", additional_attempts: 2 }),
        grant({ id: "g2", additional_attempts: 1 }),
      ]),
    ).toBe(4);
  });

  it("subtracts reversed attempts without ever going negative", () => {
    expect(resolveAllowance(1, [grant({ additional_attempts: 2, reversed_attempts: 1 })])).toBe(2);
    // Defensive: drifted data must not produce a negative allowance.
    expect(resolveAllowance(1, [grant({ additional_attempts: 2, reversed_attempts: 5 })])).toBe(1);
  });

  it("treats a non-finite base as zero", () => {
    expect(resolveAllowance(Number.NaN, [grant({ additional_attempts: 2 })])).toBe(2);
  });
});

describe("netGranted / remainingGrant", () => {
  it("sums only the unused part of each grant", () => {
    expect(remainingGrant(grant({ additional_attempts: 3, reversed_attempts: 1 }))).toBe(2);
    expect(
      netGranted([
        grant({ id: "g1", additional_attempts: 2, reversed_attempts: 2 }),
        grant({ id: "g2", additional_attempts: 3, reversed_attempts: 1 }),
      ]),
    ).toBe(2);
  });

  it("counts nothing for a fully reversed grant", () => {
    expect(remainingGrant(grant({ additional_attempts: 2, reversed_attempts: 2 }))).toBe(0);
    expect(reverseableAttempts(grant({ additional_attempts: 2, reversed_attempts: 2 }))).toBe(0);
  });
});

describe("allowanceAfterReversal", () => {
  it("reduces the allowance by exactly the reversed amount", () => {
    expect(
      allowanceAfterReversal({
        maxAttempts: 1,
        studentGrants: [grant({ id: "g1", additional_attempts: 3 })],
        grantId: "g1",
        reverseAttempts: 2,
      }),
    ).toBe(2);
  });

  it("leaves other grants untouched", () => {
    expect(
      allowanceAfterReversal({
        maxAttempts: 1,
        studentGrants: [
          grant({ id: "g1", additional_attempts: 2 }),
          grant({ id: "g2", additional_attempts: 2 }),
        ],
        grantId: "g1",
        reverseAttempts: 1,
      }),
    ).toBe(4);
  });

  it("shows when a reversal would fall below attempts already used", () => {
    // Base 1 + two granted = 3 allowance, the student sat 3, reverse 1 → 2.
    const after = allowanceAfterReversal({
      maxAttempts: 1,
      studentGrants: [grant({ id: "g1", additional_attempts: 2 })],
      grantId: "g1",
      reverseAttempts: 1,
    });
    expect(after).toBe(2);
    expect(after < 3).toBe(true);
  });
});

describe("validateGrantAmount", () => {
  it("accepts 1 to 50", () => {
    expect(validateGrantAmount(1)).toEqual({ ok: true });
    expect(validateGrantAmount(50)).toEqual({ ok: true });
  });

  it("rejects zero, negatives, fractions and more than 50", () => {
    expect("error" in validateGrantAmount(0)).toBe(true);
    expect("error" in validateGrantAmount(-1)).toBe(true);
    expect("error" in validateGrantAmount(1.5)).toBe(true);
    expect("error" in validateGrantAmount(51)).toBe(true);
  });
});

describe("isMissingGrantsTable", () => {
  it("recognises a missing table from Postgres and PostgREST", () => {
    expect(isMissingGrantsTable({ code: "42P01" })).toBe(true);
    expect(isMissingGrantsTable({ code: "PGRST205" })).toBe(true);
    expect(isMissingGrantsTable({ message: 'relation "cbt_attempt_grants" does not exist' })).toBe(
      true,
    );
    expect(isMissingGrantsTable({ message: "Could not find the table in the schema cache" })).toBe(
      true,
    );
  });

  it("does not mistake another failure for a missing table", () => {
    expect(isMissingGrantsTable({ code: "42501", message: "permission denied" })).toBe(false);
    expect(isMissingGrantsTable(null)).toBe(false);
  });
});

describe("loadAttemptGrants", () => {
  it("degrades to no grants when the table does not exist yet", async () => {
    const client = fakeClient({
      data: null,
      error: { code: "42P01", message: 'relation "cbt_attempt_grants" does not exist' },
    });

    await expect(
      loadAttemptGrants(client, { schoolId: "school-1", assessmentId: "asm-1" }),
    ).resolves.toEqual([]);
  });

  it("degrades to no grants on any other read failure", async () => {
    const client = fakeClient({ data: null, error: { code: "42501", message: "permission denied" } });
    await expect(
      loadAttemptGrants(client, { schoolId: "school-1", assessmentId: "asm-1" }),
    ).resolves.toEqual([]);
  });

  it("maps database rows to numbers", async () => {
    const client = fakeClient({
      data: [
        {
          ...grant(),
          additional_attempts: "2",
          reversed_attempts: "0",
        },
      ],
      error: null,
    });

    const [row] = await loadAttemptGrants(client, {
      schoolId: "school-1",
      assessmentId: "asm-1",
      studentIds: ["stu-1"],
    });

    expect(row.additional_attempts).toBe(2);
    expect(row.reversed_attempts).toBe(0);
    expect(row.student_id).toBe("stu-1");
  });
});
