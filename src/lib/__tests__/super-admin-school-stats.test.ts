import { describe, it, expect, vi, beforeEach } from "vitest";
import { fakeSupabase, fakeOk, type QuerySpec } from "../ai/__tests__/fake-supabase";

/**
 * The four tiles on a school's super-admin page.
 *
 * The defect this file exists for: every count included archived records, so a
 * school that had retired a cohort still advertised them. A head teacher reading
 * the number expects the roster they are actually running, not every row ever
 * written.
 */

const { verifySuperAdminMock, getServiceClientMock } = vi.hoisted(() => ({
  verifySuperAdminMock: vi.fn(),
  getServiceClientMock: vi.fn(),
}));

vi.mock("@/lib/api-auth", () => ({ verifySuperAdmin: verifySuperAdminMock }));
vi.mock("@/lib/supabase/service", () => ({ getServiceClient: getServiceClientMock }));

import { GET } from "../../app/api/super-admin/schools/[id]/stats/route";

const SCHOOL = "11111111-1111-1111-1111-111111111111";

function wire() {
  verifySuperAdminMock.mockResolvedValue({ authorized: true });
  const fake = fakeSupabase({
    select: (spec: QuerySpec) => {
      if (spec.table === "students") {
        return fakeOk([{ id: "s1" }, { id: "s2" }, { id: "s3" }]);
      }
      if (spec.table === "teachers") return fakeOk([{ id: "t1" }, { id: "t2" }]);
      if (spec.table === "classes") {
        return fakeOk([{ id: "c1" }, { id: "c2" }, { id: "c3" }, { id: "c4" }]);
      }
      if (spec.table === "subjects") return fakeOk([{ id: "sub1" }]);
      return fakeOk([]);
    },
  });
  getServiceClientMock.mockReturnValue(fake.client);
  return fake;
}

async function call() {
  const res = await GET(new Request(`http://test/api/super-admin/schools/${SCHOOL}/stats`), {
    params: Promise.resolve({ id: SCHOOL }),
  });
  return { res, body: await res.json() };
}

beforeEach(() => {
  verifySuperAdminMock.mockReset();
  getServiceClientMock.mockReset();
});

describe("GET /api/super-admin/schools/[id]/stats", () => {
  it("returns the four counts", async () => {
    wire();
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(body).toEqual({ teachers: 2, students: 3, classes: 4, subjects: 1 });
  });

  it("counts only active, non-graduated students", async () => {
    const fake = wire();
    await call();

    const students = fake.selects.find((spec) => spec.table === "students")!;
    expect(students.columns).toContain("profiles!inner(is_active)");
    expect(students.filters).toEqual([
      ["school_id", SCHOOL],
      ["is_active", true],
      ["profiles.is_active", true],
    ]);
    expect(students.notFilters).toEqual([["status", "graduated"]]);
    expect(students.head).toBe(true);
  });

  it("counts only staff whose profile is still on", async () => {
    const fake = wire();
    await call();

    const teachers = fake.selects.find((spec) => spec.table === "teachers")!;
    expect(teachers.columns).toContain("profiles!inner(is_active)");
    expect(teachers.filters).toEqual([
      ["school_id", SCHOOL],
      ["profiles.is_active", true],
    ]);
  });

  it("counts only subjects that are enabled", async () => {
    const fake = wire();
    await call();

    const subjects = fake.selects.find((spec) => spec.table === "subjects")!;
    expect(subjects.filters).toEqual([
      ["school_id", SCHOOL],
      ["is_active", true],
    ]);
  });

  it("counts every class — classes have no archive flag", async () => {
    const fake = wire();
    await call();

    const classes = fake.selects.find((spec) => spec.table === "classes")!;
    expect(classes.filters).toEqual([["school_id", SCHOOL]]);
  });

  it("refuses an unauthenticated caller without touching the database", async () => {
    verifySuperAdminMock.mockResolvedValue({ authorized: false });
    const fake = fakeSupabase();
    getServiceClientMock.mockReturnValue(fake.client);

    const { res } = await call();
    expect(res.status).toBe(401);
    expect(fake.selects).toHaveLength(0);
  });
});
