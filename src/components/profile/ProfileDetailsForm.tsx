"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button, Card, Input } from "@/components/ui";
import { PROFILE_GATE_PERCENT } from "@/lib/auth/profile-completion";
import { ProfileProgress } from "./ProfileProgress";

type CompletionRole = "teacher" | "student" | "school_admin";

export interface ProfileDetails {
  full_name?: string;
  phone?: string;
  contact_email?: string;
  gender?: string;
  date_of_birth?: string;
  emergency_contact?: string;
  parent_location?: string;
  allergies?: string;
  blood_group?: string;
  health_notes?: string;
  nationality?: string;
  parent_occupation?: string;
  religion?: string;
  percent: number;
  complete: boolean;
  /** The role's dashboard gate, when the server has told us. */
  gate?: number;
}

/**
 * Religion and blood group were free-text boxes, so the same answer arrived
 * spelled several ways and could not be reported on. A fixed list, plus
 * "Other", keeps the values comparable without closing the question.
 */
const RELIGION_OPTIONS = ["Muslim", "Christian", "Traditional worshipper", "Other"];
const BLOOD_GROUP_OPTIONS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];

/**
 * The details a STUDENT may add about themselves beyond the contact pair.
 *
 * Every one is optional and every one is scored, which is why the form offers
 * them: a results gate at 60 that a student cannot reach from this page would
 * be a wall. Name and gender are absent — they belong to the school register.
 */
const STUDENT_EXTRAS: {
  key: keyof ProfileDetails;
  label: string;
  hint?: string;
  type?: string;
  /** Present when the field is a dropdown rather than a free-text box. */
  options?: readonly string[];
}[] = [
  // Date of birth is NOT here: the profile screen above already has it, and two
  // inputs writing the same column is a trap — whichever was changed last wins.
  {
    key: "emergency_contact",
    label: "Emergency contact",
    hint: "A second number the school can call if we cannot reach the first.",
    type: "tel",
  },
  { key: "parent_location", label: "Home address" },
  { key: "nationality", label: "Nationality" },
  { key: "parent_occupation", label: "Parent's occupation" },
  { key: "religion", label: "Religion", options: RELIGION_OPTIONS },
  { key: "blood_group", label: "Blood group", options: BLOOD_GROUP_OPTIONS },
  { key: "allergies", label: "Allergies" },
  { key: "health_notes", label: "Health notes" },
];

interface ProfileDetailsFormProps {
  role: CompletionRole;
  initial: ProfileDetails;
  /** A student's name belongs to the school; teachers and admins may correct their own. */
  nameEditable?: boolean;
  /** Students cannot change their gender; the school records it. */
  genderEditable?: boolean;
  /**
   * School admins sign in with their email, so it is changed through the
   * password-checked account flow rather than typed here as a second address.
   */
  contactEmailEditable?: boolean;
  /** The section above may already carry the heading. */
  showHeading?: boolean;
  phoneLabel?: string;
  phoneHint?: string;
  /** Take the user to their dashboard as soon as the completion gate is reached. */
  redirectWhenComplete?: boolean;
  title?: string;
  description?: string;
  /**
   * Hide the bar here when the page prints it at the top instead. The score is
   * the same number either way: it still comes back from the server.
   */
  showProgress?: boolean;
  /** Rendered inside the form, above the fields — the student's identity block. */
  leading?: ReactNode;
  /**
   * Persist role-specific fields (a student's photo and date of birth) before the
   * scored ones. Return an error message to stop the save.
   */
  beforeSave?: () => Promise<string | null>;
  /** Told the new score, so a progress bar rendered elsewhere stays in step. */
  onSaved?: (result: { percent: number; complete: boolean }) => void;
}

const GENDER_OPTIONS = [
  { value: "", label: "Select gender" },
  { value: "male", label: "Male" },
  { value: "female", label: "Female" },
];

/**
 * These two were free-text boxes, so the same answer arrived spelled five ways
 * and could not be filtered or reported on. A fixed list, plus "Other", keeps
 * the values comparable while still allowing an answer outside it.
 */

/**
 * A stored value that is not on the list (entered before the list existed, or a
 * spelling such as "O positive") is kept as its own option, so opening the form
 * never silently blanks a field the student already answered.
 */
function optionsWithValue(options: readonly string[], value: string): string[] {
  if (!value) return [...options];
  return options.includes(value) ? [...options] : [...options, value];
}

/**
 * "christian" becomes "Christian", so the dropdown shows the answer instead of
 * appearing blank because the stored spelling differs only in case.
 */
function normalizeChoice(options: readonly string[], value: string): string {
  if (!value) return "";
  return options.find((option) => option.toLowerCase() === value.trim().toLowerCase()) ?? value;
}

/**
 * The completion fields, shared by every role so the wording and the rules
 * cannot drift:
 *
 *   * the CONTACT email is not the sign-in address and is not verified — no
 *     delivery service is configured, so nothing is ever "sent" to it;
 *   * the school admin form has no gender: that account represents the
 *     institution;
 *   * the score is returned by the server after the save, never computed here.
 */
export function ProfileDetailsForm({
  role,
  initial,
  nameEditable = true,
  genderEditable = true,
  contactEmailEditable = true,
  showHeading = true,
  phoneLabel = "Phone number",
  phoneHint,
  redirectWhenComplete = false,
  title = "Your details",
  description,
  showProgress = true,
  leading,
  beforeSave,
  onSaved,
}: ProfileDetailsFormProps) {
  const router = useRouter();
  const [fullName, setFullName] = useState(initial.full_name ?? "");
  const [phone, setPhone] = useState(initial.phone ?? "");
  const [contactEmail, setContactEmail] = useState(initial.contact_email ?? "");
  const [gender, setGender] = useState(initial.gender ?? "");
  const [extras, setExtras] = useState<Record<string, string>>(() => {
    const start: Record<string, string> = {};
    for (const field of STUDENT_EXTRAS) {
      const raw = (initial[field.key] as string | undefined) ?? "";
      start[field.key] = field.options ? normalizeChoice(field.options, raw) : raw;
    }
    return start;
  });
  const [percent, setPercent] = useState(initial.percent);
  const [complete, setComplete] = useState(initial.complete);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const showsGender = role !== "school_admin";

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setMsg(null);
    // Crossed the gate on THIS save? Then move on. A later edit to an already
    // complete profile stays on the page instead of throwing the user out.
    const wasComplete = complete;

    try {
      // Role-specific fields first (a student's photo and date of birth). If they
      // fail, stop: saving half a profile and reporting success is worse than one
      // clear error.
      if (beforeSave) {
        const problem = await beforeSave();
        if (problem) {
          setMsg({ type: "error", text: problem });
          return;
        }
      }

      const res = await fetch("/api/auth/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(nameEditable ? { full_name: fullName } : {}),
          phone,
          ...(contactEmailEditable ? { contact_email: contactEmail } : {}),
          ...(showsGender && genderEditable ? { gender } : {}),
          ...(role === "student" ? extras : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save your profile.");

      setPercent(data.profile_percent ?? percent);
      setComplete(data.profile_complete === true);
      setMsg({ type: "success", text: "Profile saved." });
      onSaved?.({
        percent: data.profile_percent ?? percent,
        complete: data.profile_complete === true,
      });

      // Tell the layout the gate is open. Without this its cached
      // "incomplete" flag would send the user straight back here after the
      // redirect below.
      if (data.profile_complete === true) {
        window.dispatchEvent(new Event("profile-completed"));
      }

      if (redirectWhenComplete && !wasComplete && data.profile_complete === true) {
        router.replace(`/${role}/dashboard`);
      }
    } catch (err) {
      setMsg({
        type: "error",
        text: err instanceof Error ? err.message : "Could not save your profile.",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card variant="default" className="shadow-sm">
      <form onSubmit={save} className="p-5 space-y-4">
        <div>
          {showHeading && title ? (
            <h2 className="text-h3 font-bold text-text-primary">{title}</h2>
          ) : null}
          {description ? (
            <p className={`${showHeading && title ? "mt-1 " : ""}text-small text-text-muted`}>
              {description}
            </p>
          ) : showHeading ? (
            <p className="mt-1 text-small text-text-muted">
              These details are used for school communications. Your alternative email is the one we
              would use to help you recover your account — email recovery is not switched on yet, so
              keep your sign-in details safe.
            </p>
          ) : null}
        </div>

        {leading}

        {showProgress ? (
          <ProfileProgress
            percent={percent}
            complete={complete}
            gate={initial.gate ?? (role === "student" ? PROFILE_GATE_PERCENT : 50)}
          />
        ) : null}

        <Input
          label="Full name"
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          disabled={!nameEditable}
          hint={nameEditable ? undefined : "Ask your school to correct your name."}
          autoComplete="name"
        />

        {showsGender && genderEditable ? (
          <div className="space-y-1">
            <label
              className="text-caption font-medium text-text-primary"
              htmlFor={`${role}-gender`}
            >
              Gender
            </label>
            <select
              id={`${role}-gender`}
              className="w-full rounded-lg border border-border bg-surface px-3.5 h-[42px] text-body text-text-primary focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
              value={gender}
              onChange={(e) => setGender(e.target.value)}
            >
              {GENDER_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        ) : showsGender ? (
          // Read-only for students: the school records gender, and a student
          // changing it would silently disagree with the register.
          <div>
            <p className="text-caption font-medium text-text-primary">Gender</p>
            <p className="mt-1 text-body text-text-primary">
              {gender ? gender.charAt(0).toUpperCase() + gender.slice(1) : "Not recorded"}
            </p>
            <p className="mt-1 text-caption text-text-muted">Your school records this.</p>
          </div>
        ) : null}

        <Input
          label={phoneLabel}
          type="tel"
          inputMode="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="0803 123 4567"
          hint={phoneHint ?? "Used to reach you about school matters."}
          autoComplete="tel"
        />

        {contactEmailEditable ? (
          <Input
            label="Alternative email"
            type="email"
            value={contactEmail}
            onChange={(e) => setContactEmail(e.target.value)}
            placeholder="you@example.com"
            hint="Used to recover your password and to receive important information. This is not the address you sign in with."
            autoComplete="email"
          />
        ) : null}

        {msg ? (
          <div
            className={`rounded-sm border px-4 py-2 ${
              msg.type === "error" ? "border-error bg-error-bg" : "border-success bg-success-bg"
            }`}
          >
            <p
              className={`text-small font-medium ${
                msg.type === "error" ? "text-error" : "text-success"
              }`}
            >
              {msg.text}
            </p>
          </div>
        ) : null}

        {role === "student" ? (
          <div className="space-y-4 border-t border-border pt-4">
            <div>
              <p className="text-small font-semibold text-text-primary">More about you</p>
              <p className="text-caption text-text-muted mt-0.5">
                Optional, but each one helps the school reach you and keeps your record complete.
              </p>
            </div>
            {/* Two columns from tablet up: the same questions, half the scroll,
                and a single column on a phone where it reads naturally. */}
            <div className="grid grid-cols-1 tablet:grid-cols-2 gap-4">
              {STUDENT_EXTRAS.map((field) => {
                const value = extras[field.key] ?? "";

                if (field.options) {
                  return (
                    <div key={field.key} className="space-y-1">
                      <label
                        className="text-caption font-medium text-text-primary"
                        htmlFor={`${role}-${field.key}`}
                      >
                        {field.label}
                      </label>
                      <select
                        id={`${role}-${field.key}`}
                        className="w-full rounded-lg border border-border bg-surface px-3.5 h-[42px] text-body text-text-primary focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                        value={value}
                        onChange={(e) =>
                          setExtras((prev) => ({ ...prev, [field.key]: e.target.value }))
                        }
                      >
                        <option value="">Select {field.label.toLowerCase()}</option>
                        {optionsWithValue(field.options, value).map((option) => (
                          <option key={option} value={option}>
                            {option}
                          </option>
                        ))}
                      </select>
                      {field.hint ? (
                        <p className="text-caption text-text-muted">{field.hint}</p>
                      ) : null}
                    </div>
                  );
                }

                return (
                  <Input
                    key={field.key}
                    label={field.label}
                    type={field.type ?? "text"}
                    value={value}
                    onChange={(e) => setExtras((prev) => ({ ...prev, [field.key]: e.target.value }))}
                    hint={field.hint}
                  />
                );
              })}
            </div>
          </div>
        ) : null}

        <Button type="submit" loading={saving} fullWidth>
          Save details
        </Button>
      </form>
    </Card>
  );
}
