/**
 * The publish / republish / retract decision, as a pure table.
 *
 * Every publication is immutable. "Publishing again" is not an edit: it issues a
 * NEW publication version, keeps the previous one, and marks it superseded.
 * Retraction keeps the snapshot too — it only removes it from parent access.
 *
 * THE APPROVAL GATE
 *   A first issue (or a reissue after retraction) requires the class to be
 *   `approved`. The teacher submits, the School Admin approves or returns, and
 *   only then can the card be published. This is the same chain the academic
 *   report card uses.
 *
 *   A correction to an already-published card stays a deliberate administrative
 *   action: reason + confirmation, new version, previous one kept.
 */

export type PublicationAction = "publish" | "retract";
export type SubmissionStatus =
  | "draft"
  | "returned"
  | "pending_approval"
  | "approved"
  | "published"
  | "retracted";

export const MIN_REASON_LENGTH = 3;

export type PublicationDecision =
  | {
      ok: true;
      mode: "issue" | "republish" | "reissue" | "retract";
      nextVersion: number;
    }
  | { ok: false; status: 400 | 409; code: string; error: string };

const APPROVAL_REQUIRED = "APPROVAL_REQUIRED";

export function decidePublication(input: {
  status: SubmissionStatus | null;
  publicationVersion: number;
  action: PublicationAction;
  reason?: string | null;
  confirm?: boolean;
}): PublicationDecision {
  const status = input.status;
  const reason = (input.reason ?? "").trim();
  const version = Number.isFinite(input.publicationVersion)
    ? Math.max(0, Math.trunc(input.publicationVersion))
    : 0;

  if (input.action === "retract") {
    if (status !== "published") {
      return {
        ok: false,
        status: 400,
        code: "NOTHING_TO_RETRACT",
        error: "There is no active publication to withdraw for this class and term.",
      };
    }
    if (reason.length < MIN_REASON_LENGTH) {
      return {
        ok: false,
        status: 400,
        code: "REASON_REQUIRED",
        error: `A reason is required to withdraw a report card (at least ${MIN_REASON_LENGTH} characters).`,
      };
    }
    if (input.confirm !== true) {
      return {
        ok: false,
        status: 409,
        code: "CONFIRMATION_REQUIRED",
        error: "Confirm that the report card should be withdrawn from parents.",
      };
    }
    return { ok: true, mode: "retract", nextVersion: version };
  }

  // The approval chain, before any publication exists for this issue.
  if (status === null || status === "draft" || status === "returned") {
    return {
      ok: false,
      status: 409,
      code: APPROVAL_REQUIRED,
      error: "The class teacher must submit the report card before it can be published.",
    };
  }
  if (status === "pending_approval") {
    return {
      ok: false,
      status: 409,
      code: APPROVAL_REQUIRED,
      error: "This submission is waiting for approval. Approve it before publishing.",
    };
  }
  if (status === "retracted") {
    return {
      ok: false,
      status: 409,
      code: APPROVAL_REQUIRED,
      error: "The teacher must resubmit and the class be approved before reissuing the card.",
    };
  }

  if (status === "approved") {
    return {
      ok: true,
      mode: version > 0 ? "reissue" : "issue",
      nextVersion: version + 1,
    };
  }

  // status === "published": an administrative correction to an active card.
  if (reason.length < MIN_REASON_LENGTH) {
    return {
      ok: false,
      status: 400,
      code: "REASON_REQUIRED",
      error: `A correction reason is required to publish a new version (at least ${MIN_REASON_LENGTH} characters).`,
    };
  }
  if (input.confirm !== true) {
    return {
      ok: false,
      status: 409,
      code: "CONFIRMATION_REQUIRED",
      error: "Confirm that a new version will replace the active report card for parents.",
    };
  }

  return { ok: true, mode: "republish", nextVersion: version + 1 };
}
