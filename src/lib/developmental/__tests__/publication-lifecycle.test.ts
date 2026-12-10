import { describe, expect, it } from "vitest";
import { decidePublication } from "@/lib/developmental/publication-lifecycle";
import type { SubmissionStatus } from "@/lib/developmental/publication-lifecycle";

const base = {
  status: null as SubmissionStatus | null,
  publicationVersion: 0,
  action: "publish" as const,
  reason: null as string | null,
  confirm: false,
};

describe("decidePublication — approval gate", () => {
  it("refuses to publish before the teacher submits", () => {
    for (const status of [null, "draft", "returned"] as const) {
      expect(decidePublication({ ...base, status })).toMatchObject({
        ok: false,
        status: 409,
        code: "APPROVAL_REQUIRED",
      });
    }
  });

  it("refuses to publish while the submission is pending approval", () => {
    expect(decidePublication({ ...base, status: "pending_approval" })).toMatchObject({
      ok: false,
      code: "APPROVAL_REQUIRED",
    });
  });

  it("publishes version 1 once approved", () => {
    expect(decidePublication({ ...base, status: "approved" })).toEqual({
      ok: true,
      mode: "issue",
      nextVersion: 1,
    });
  });

  it("reissues as the next version when an earlier card exists", () => {
    expect(
      decidePublication({ ...base, status: "approved", publicationVersion: 3 }),
    ).toEqual({ ok: true, mode: "reissue", nextVersion: 4 });
  });

  it("refuses to reissue a retracted card without a fresh approval", () => {
    expect(
      decidePublication({ ...base, status: "retracted", publicationVersion: 3 }),
    ).toMatchObject({ ok: false, code: "APPROVAL_REQUIRED" });
  });
});

describe("decidePublication — corrections", () => {
  it("refuses a correction without a reason", () => {
    expect(
      decidePublication({ ...base, status: "published", publicationVersion: 2 }),
    ).toMatchObject({ ok: false, status: 400, code: "REASON_REQUIRED" });
  });

  it("refuses a correction without confirmation", () => {
    expect(
      decidePublication({
        ...base,
        status: "published",
        publicationVersion: 2,
        reason: "Fixed a tick",
      }),
    ).toMatchObject({ ok: false, status: 409, code: "CONFIRMATION_REQUIRED" });
  });

  it("republishes to the next version with reason and confirmation", () => {
    expect(
      decidePublication({
        ...base,
        status: "published",
        publicationVersion: 2,
        reason: "Fixed a tick",
        confirm: true,
      }),
    ).toEqual({ ok: true, mode: "republish", nextVersion: 3 });
  });

  it("treats a whitespace reason as missing", () => {
    expect(
      decidePublication({
        ...base,
        status: "published",
        publicationVersion: 1,
        reason: "    ",
        confirm: true,
      }),
    ).toMatchObject({ ok: false, code: "REASON_REQUIRED" });
  });
});

describe("decidePublication — retraction", () => {
  it("refuses to retract when nothing is published", () => {
    for (const status of ["draft", "pending_approval", "approved", "retracted", null] as const) {
      expect(decidePublication({ ...base, status, action: "retract" })).toMatchObject({
        ok: false,
        status: 400,
        code: "NOTHING_TO_RETRACT",
      });
    }
  });

  it("requires a reason to retract", () => {
    expect(
      decidePublication({
        ...base,
        status: "published",
        publicationVersion: 1,
        action: "retract",
        confirm: true,
      }),
    ).toMatchObject({ ok: false, code: "REASON_REQUIRED" });
  });

  it("requires confirmation to retract", () => {
    expect(
      decidePublication({
        ...base,
        status: "published",
        publicationVersion: 1,
        action: "retract",
        reason: "Issued to the wrong class",
      }),
    ).toMatchObject({ ok: false, code: "CONFIRMATION_REQUIRED" });
  });

  it("retracts with reason and confirmation, keeping the version", () => {
    expect(
      decidePublication({
        ...base,
        status: "published",
        publicationVersion: 4,
        action: "retract",
        reason: "Issued to the wrong class",
        confirm: true,
      }),
    ).toEqual({ ok: true, mode: "retract", nextVersion: 4 });
  });
});
