"use client";
import { useEffect, useRef, useState } from "react";
import { Button, Card, Input } from "@/components/ui";
import { ProfileDetailsForm, type ProfileDetails } from "@/components/profile/ProfileDetailsForm";
import { ProfileProgress } from "@/components/profile/ProfileProgress";
import { prepareImageForUpload } from "@/lib/images/downscale";

export default function StudentProfilePage() {
  const [loading, setLoading] = useState(true);
  const [username, setUsername] = useState("");
  const [fullName, setFullName] = useState("");
  const [className, setClassName] = useState("");
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [dob, setDob] = useState("");
  const [details, setDetails] = useState<ProfileDetails | null>(null);
  const [uploading, setUploading] = useState(false);
  const [msg, setMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // The photo/date of birth live on `students`; the completion fields live on
    // `profiles` and are scored by the server. Two reads, one page.
    Promise.all([
      fetch("/api/student/profile").then((r) => (r.ok ? r.json() : null)),
      fetch("/api/auth/me").then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([profile, me]) => {
        if (profile) {
          setUsername(profile.username || "");
          setFullName(profile.full_name || "");
          setClassName(profile.class_name || "");
          setPhotoUrl(profile.photo_url || null);
          setDob(profile.date_of_birth || "");
        }
        if (me) {
          setDetails({
            full_name: me.profile_full_name ?? me.full_name ?? profile?.full_name ?? "",
            phone: me.phone ?? "",
            contact_email: me.contact_email ?? "",
            gender: me.gender ?? profile?.gender ?? "",
            percent: me.profile_percent ?? 0,
            complete: me.profile_complete === true,
            gate: me.profile_gate,
          });
        }
      })
      .finally(() => setLoading(false));
  }, []);

  const showMsg = (type: "success" | "error", text: string) => {
    setMsg({ type, text });
    setTimeout(() => setMsg(null), 3000);
  };

  const handlePhotoPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      // Re-encoded in the browser first: a phone photo is larger than the
      // platform's request body limit, which surfaces only as "Failed to fetch".
      const upload = await prepareImageForUpload(file);
      const formData = new FormData();
      formData.append("file", upload);
      const res = await fetch("/api/student/upload-avatar", { method: "POST", body: formData });
      const d = await res.json();
      if (!res.ok) { showMsg("error", d.error || "Upload failed"); return; }
      setPhotoUrl(d.url);
    } catch (err) {
      showMsg("error", err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  /**
   * The photo and date of birth are the student's own columns, so they are
   * saved by the form's single Save button before the scored fields.
   */
  const persistStudentFields = async (): Promise<string | null> => {
    try {
      const res = await fetch("/api/student/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ photo_url: photoUrl, date_of_birth: dob || null }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        return d.error || "Could not save your photo and date of birth.";
      }
      return null;
    } catch {
      return "Could not save your photo and date of birth.";
    }
  };

  if (loading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <div className="animate-spin h-6 w-6 border-2 border-success border-t-transparent rounded-full" />
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-fade-in max-w-md tablet:max-w-2xl">
      <div>
        <h1 className="text-h1 font-bold">My Profile</h1>
        <p className="text-small text-text-muted mt-1">
          Your progress first, then everything the school holds about you — in one place, with one
          save.
        </p>
      </div>

      {msg && (
        <div
          className={`rounded-sm px-4 py-2 border ${
            msg.type === "error" ? "bg-error-bg border-error" : "bg-success-bg border-success"
          }`}
        >
          <p className={`text-small font-medium ${msg.type === "error" ? "text-error" : "text-success"}`}>
            {msg.text}
          </p>
        </div>
      )}

      {/* Completion first: it is the reason the student opened this page. */}
      {details ? (
        <Card variant="default" className="shadow-sm">
          <div className="p-5 space-y-3">
            <ProfileProgress
              percent={details.percent}
              complete={details.complete}
              gate={details.gate}
            />
            {/* A student who lands here after signing in should not have to work
                out where to begin: one obvious button, at the top, that takes
                them straight to the fields. */}
            <Button
              fullWidth
              onClick={() =>
                document
                  .getElementById("profile-details")
                  ?.scrollIntoView({ behavior: "smooth", block: "start" })
              }
            >
              {details.complete ? "Update my details" : "Start profile completion"}
            </Button>
          </div>
        </Card>
      ) : null}

      {/* One form, one save. Splitting these across two cards meant a student
          could fill in the top half and never notice the second Save. */}
      {details ? (
        <div id="profile-details" className="scroll-mt-4">
        <ProfileDetailsForm
          role="student"
          initial={details}
          nameEditable={false}
          genderEditable={false}
          phoneLabel="Phone (parent or guardian)"
          phoneHint="A number the school can use to reach you or your family."
          showProgress={false}
          redirectWhenComplete
          beforeSave={persistStudentFields}
          onSaved={({ percent, complete }) =>
            setDetails((prev) => (prev ? { ...prev, percent, complete } : prev))
          }
          leading={
            <div className="space-y-4 border-b border-border pb-4">
              <div className="flex items-center gap-4">
                {photoUrl ? (
                  <img
                    src={photoUrl}
                    alt=""
                    className="w-20 h-20 rounded-full object-cover border border-border"
                  />
                ) : (
                  <div className="w-20 h-20 rounded-full bg-bg border border-border flex items-center justify-center text-h2 text-text-muted">
                    {fullName.charAt(0) || "?"}
                  </div>
                )}
                <div>
                  <input
                    ref={fileInput}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handlePhotoPick}
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    type="button"
                    loading={uploading}
                    onClick={() => fileInput.current?.click()}
                  >
                    Change Photo
                  </Button>
                  <p className="text-caption text-text-muted mt-1.5">
                    Saved when you press Save details.
                  </p>
                </div>
              </div>

              <div>
                <p className="text-small font-semibold text-text-secondary mb-1">Full Name</p>
                <p className="text-body text-text-primary">{fullName}</p>
              </div>
              <div>
                <p className="text-small font-semibold text-text-secondary mb-1">Class</p>
                <p className="text-body text-text-primary">{className || "—"}</p>
              </div>
              <Input label="Username" value={username} disabled hint="Your username cannot be changed." />
              <Input
                label="Date of Birth"
                type="date"
                value={dob}
                onChange={(e) => setDob(e.target.value)}
              />
            </div>
          }
        />
        </div>
      ) : null}

      {/* Account Actions */}
      <Card variant="default" className="shadow-sm">
        <div className="p-5 space-y-3">
          <h3 className="text-small font-bold text-text-muted uppercase tracking-wider">Account Actions</h3>
          <Button variant="secondary" fullWidth onClick={() => window.dispatchEvent(new Event("open-change-password"))}>
            Change Password
          </Button>
          <Button variant="danger" fullWidth onClick={() => window.dispatchEvent(new Event("sign-out"))}>
            Sign Out
          </Button>
        </div>
      </Card>
    </div>
  );
}
