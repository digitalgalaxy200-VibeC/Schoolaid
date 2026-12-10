"use client";
import { useEffect, useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import { Button, Card } from "@/components/ui";
import { APP_VERSION } from "@/lib/version";
import { PasswordInput } from "@/components/ui/PasswordInput";

type NavItem = { label: string; href: string; icon: string; classTeacherOnly?: boolean; cbtOnly?: boolean; attendanceOnly?: boolean; short?: string };
type NavGroup = { group: string; items: NavItem[] };

const NAV_GROUPS: NavGroup[] = [
  {
    group: "OVERVIEW",
    items: [
      { label: "Home", href: "/teacher/dashboard", icon: "M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-4 0a1 1 0 01-1-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 01-1 1" },
      { label: "My Profile", href: "/teacher/profile", icon: "M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" },
    ]
  },
  {
    group: "MY ACADEMICS",
    items: [
      { label: "Students", href: "/teacher/students", icon: "M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z" },
      { label: "Attendance", href: "/teacher/attendance", classTeacherOnly: true, attendanceOnly: true, icon: "M8 7V3m8 4V3m-9 8h10m-6 4l2 2 4-4M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" },
    ]
  },
  {
    group: "ASSESSMENTS & REPORTS",
    items: [
      { label: "CBT Assessments", short: "CBT", href: "/teacher/cbt/assessments", cbtOnly: true, icon: "M9 12h6m-3-3v6m-6 4h12a2 2 0 002-2V7a2 2 0 00-2-2H6a2 2 0 00-2 2v10a2 2 0 002 2z" },
      // The Question Bank is a TAB inside CBT Assessments, not a menu entry of
      // its own: the two are two halves of the same job, and a separate menu
      // item made the sidebar longer than the work it described.
      { label: "Marks", href: "/teacher/scores", icon: "M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" },
      // Only meaningful for a class teacher whose class uses a developmental
      // card; the page itself says so, rather than hiding a destination that a
      // teacher may have been told to use.
      { label: "Developmental", short: "Dev", href: "/teacher/developmental", icon: "M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" },
      { label: "Report Card", href: "/teacher/report-card", icon: "M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z", classTeacherOnly: true },
    ]
  }
];

// Flat list for bottom nav bar (mobile)
const ALL_NAV: NavItem[] = NAV_GROUPS.flatMap(g => g.items);

function NavIcon({ d, active }: { d: string; active: boolean }) {
  return (
    <svg className={`w-5 h-5 ${active ? "text-primary" : "text-text-muted"}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d={d} />
    </svg>
  );
}

export default function TeacherLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<{ email?: string; full_name?: string }>({});
  const [schoolName, setSchoolName] = useState("");
  const [schoolLogo, setSchoolLogo] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [isClassTeacher, setIsClassTeacher] = useState(false);
  // Whether this school has CBT. Advisory only: it hides menu entries. The
  // /teacher/cbt screens and every CBT API enforce the flag themselves.
  const [cbtEnabled, setCbtEnabled] = useState(false);
  // Attendance is ON unless the school's feature row says otherwise, so it starts
  // true and is only switched off by an explicit answer from the server.
  const [attendanceEnabled, setAttendanceEnabled] = useState(true);

  const [showPw, setShowPw] = useState(false);
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  // The API verifies this for every change after the first one. Without it the
  // dialog always failed with "Current password is required".
  const [currentPw, setCurrentPw] = useState("");
  const [pwErr, setPwErr] = useState("");
  const [pwChanging, setPwChanging] = useState(false);
  const [pwMsg, setPwMsg] = useState("");
  const [collapsed, setCollapsed] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set(NAV_GROUPS.map(g => g.group)));
  const [impersonated, setImpersonated] = useState(false);
  const [exiting, setExiting] = useState(false);
  // True when the profile is below the 50% gate at the last read.
  const [profileGate, setProfileGate] = useState(false);

  useEffect(() => {
    fetch("/api/auth/me").then((r) => (r.ok ? r.json() : null)).then((d) => {
      if (d) {
        setUser(d);
        if (d.impersonated) setImpersonated(true);
        // The 50% gate. An impersonation session is exempt: the Super Admin is
        // inspecting the account, not filling in somebody else's details.
        if (!d.impersonated && d.profile_complete === false) setProfileGate(true);
      }
    }).catch(() => {});
    fetch("/api/teacher/dashboard").then((r) => r.json()).then((d) => {
      if (d.school?.name) setSchoolName(d.school.name);
      if (d.school?.logo_url) setSchoolLogo(d.school.logo_url);
      if (Array.isArray(d.classes)) setIsClassTeacher(d.classes.some((c: { role?: string | null }) => c.role));
    }).catch(() => {});
  }, []);

  // Re-checked on every navigation so a deep link or a bookmark cannot skip the
  // gate. The profile page itself is exempt, or this would loop.
  useEffect(() => {
    if (profileGate && pathname !== "/teacher/profile") {
      router.replace("/teacher/profile");
    }
  }, [profileGate, pathname, router]);

  // Saving a profile that reaches the gate clears the flag here, so the
  // redirect to the dashboard is not immediately undone.
  useEffect(() => {
    const onCompleted = () => setProfileGate(false);
    window.addEventListener("profile-completed", onCompleted);
    return () => window.removeEventListener("profile-completed", onCompleted);
  }, []);

  useEffect(() => {
    fetch("/api/teacher/cbt/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setCbtEnabled(d?.enabled === true))
      .catch(() => {});

    fetch("/api/teacher/attendance/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setAttendanceEnabled(d?.enabled !== false))
      .catch(() => {});
  }, []);

  const signOut = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    document.cookie.split(";").forEach((c) => {
      const eq = c.indexOf("=");
      const name = eq > -1 ? c.slice(0, eq).trim() : c.trim();
      document.cookie = `${name}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/`;
    });
    router.push("/login");
  };

  const handleExitImpersonation = async () => {
    setExiting(true);
    const res = await fetch("/api/auth/exit-impersonation", { method: "POST" });
    if (res.ok) {
      const d = await res.json();
      window.location.href = d.redirect || "/super-admin/dashboard";
    }
    setExiting(false);
  };

  const handleChangePw = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwErr(""); setPwMsg("");
    if (newPw.length < 4) { setPwErr("Password must be at least 4 characters"); return; }
    if (newPw !== confirmPw) { setPwErr("Passwords do not match"); return; }
    setPwChanging(true);
    try {
      const r = await fetch("/api/auth/change-password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ currentPassword: currentPw, newPassword: newPw }) });
      const d = await r.json();
      if (!r.ok) { setPwErr(d.error || "Failed"); return; }
      setPwMsg("Password changed"); setNewPw(""); setConfirmPw(""); setCurrentPw("");
      setTimeout(() => { setShowPw(false); setPwMsg(""); }, 1500);
    } catch { setPwErr("Something went wrong"); }
    finally { setPwChanging(false); }
  };

  const displayName = user.full_name || user.email || "Teacher";

  /**
   * The phone bar names its destinations BY HREF, never by index. Adding the
   * daily register must not push a different page under the teacher's thumb,
   * and a teacher who is not a form teacher simply has no Attendance entry.
   *
   * CBT sits here rather than Attendance because a teacher opens an assessment
   * far more often than the register, and Attendance is one tap away in the
   * Menu drawer along with everything else.
   */
  const bottomNavItems = [
    "/teacher/dashboard",
    "/teacher/students",
    // The third slot is the one that changes hands. A school with CBT gets the
    // CBT entry; a school without it gets Report Card there instead, so the
    // bottom bar keeps four destinations rather than three plus a gap. Report
    // Card is still class-teacher-only, exactly as it is in the sidebar.
    cbtEnabled ? "/teacher/cbt/assessments" : "/teacher/report-card",
    "/teacher/scores",
  ]
    .map((href) => ALL_NAV.find((item) => item.href === href))
    .filter((item): item is NavItem => Boolean(item))
    .filter((item) => (!item.classTeacherOnly || isClassTeacher) && (!item.cbtOnly || cbtEnabled) && (!item.attendanceOnly || attendanceEnabled));

  return (
    <div className="min-h-screen bg-bg flex flex-col tablet:flex-row">
      {/* ── Impersonation Banner ── */}
      {impersonated && (
        <div className="fixed top-0 left-0 right-0 z-50 bg-warning-bg border-b border-warning px-4 py-2 flex items-center justify-between">
          <p className="text-small text-warning font-semibold">
            ⚠️ You are viewing all classes as a teacher. All actions are logged.
          </p>
          <Button variant="warning" size="sm" onClick={handleExitImpersonation} loading={exiting}>
            Exit Impersonation
          </Button>
        </div>
      )}
      {/* ── Desktop Sidebar ── */}
      <aside className={`hidden tablet:flex bg-surface border-r border-border flex-col shrink-0 transition-all duration-200 ${collapsed ? "w-16" : "w-60"} ${impersonated ? "mt-10" : ""}`}>
        <div className={`p-5 border-b border-border flex items-center ${collapsed ? "justify-center" : "gap-3"}`}>
          {schoolLogo && !collapsed && <img src={schoolLogo} alt="" className="w-8 h-8 rounded object-contain bg-white border border-border" />}
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <h2 className="text-h3 font-bold text-primary break-words leading-tight">{schoolName || "SchoolAid"}</h2>
              <p className="text-caption text-text-muted mt-0.5">Teacher Portal</p>
            </div>
          )}
          <button onClick={() => setCollapsed(!collapsed)} className="text-text-muted hover:text-text-primary p-1 shrink-0" title={collapsed ? "Expand" : "Collapse"}>
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              {collapsed 
                ? <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 5l7 7-7 7M5 5l7 7-7 7" />
                : <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 19l-7-7 7-7m8 14l-7-7 7-7" />
              }
            </svg>
          </button>
        </div>
        <nav className="flex-1 p-3 space-y-1 overflow-auto">
          {!collapsed && NAV_GROUPS.map(group => {
            const visibleItems = group.items.filter(item => (!item.classTeacherOnly || isClassTeacher) && (!item.cbtOnly || cbtEnabled) && (!item.attendanceOnly || attendanceEnabled));
            if (visibleItems.length === 0) return null;
            const isExpanded = expandedGroups.has(group.group);
            const hasActiveChild = visibleItems.some(item => pathname === item.href || pathname.startsWith(item.href + "/"));
            return (
              <div key={group.group}>
                <button
                  onClick={() => {
                    setExpandedGroups(prev => {
                      const next = new Set(prev);
                      if (next.has(group.group)) next.delete(group.group);
                      else next.add(group.group);
                      return next;
                    });
                  }}
                  className={`w-full text-left px-3 py-1.5 rounded-sm flex items-center justify-between transition-colors ${hasActiveChild ? "text-primary" : "text-text-muted hover:text-text-primary"}`}
                >
                  <span className="text-[10px] font-bold tracking-widest uppercase">{group.group}</span>
                  <svg className={`w-3 h-3 transition-transform ${isExpanded ? "rotate-0" : "-rotate-90"}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                  </svg>
                </button>
                {isExpanded && (
                  <div className="space-y-0.5 mt-0.5 ml-1">
                    {visibleItems.map(item => {
                      const active = pathname === item.href || pathname.startsWith(item.href + "/");
                      return (
                        <button key={item.href} onClick={() => router.push(item.href)}
                          className={`w-full text-left px-3 py-2 rounded-sm text-small font-medium transition-colors flex items-center gap-3 ${active ? "bg-primary-light text-primary" : "text-text-secondary hover:bg-bg hover:text-text-primary"}`}>
                          <NavIcon d={item.icon} active={active} />
                          {item.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
          {/* Collapsed mode: just icons */}
          {collapsed && NAV_GROUPS.flatMap(g => g.items).filter(item => (!item.classTeacherOnly || isClassTeacher) && (!item.cbtOnly || cbtEnabled) && (!item.attendanceOnly || attendanceEnabled)).map(item => {
            const active = pathname === item.href || pathname.startsWith(item.href + "/");
            return (
              <button key={item.href} onClick={() => router.push(item.href)} title={item.label}
                className={`w-full flex justify-center py-2 rounded-sm transition-colors ${active ? "bg-accent/10 text-accent" : "text-text-secondary hover:bg-bg hover:text-text-primary"}`}>
                <NavIcon d={item.icon} active={active} />
              </button>
            );
          })}
        </nav>
        <div className={`p-4 border-t border-border ${collapsed ? "text-center" : "space-y-2"}`}>
          {!collapsed && <p className="text-caption text-text-muted truncate">{displayName}</p>}
          {!collapsed && <p className="text-caption text-text-muted font-mono mt-0.5">SchoolAid {APP_VERSION}</p>}
          {!collapsed && <button onClick={() => setShowPw(!showPw)} className="text-caption text-primary hover:underline">Change Password</button>}
          <Button variant="ghost" size="sm" onClick={signOut} className={collapsed ? "w-full" : "w-full"}>Sign Out</Button>
        </div>
      </aside>

      {/* ── Mobile Top Bar ── */}
      <div className={`tablet:hidden fixed left-0 right-0 z-40 bg-surface border-b border-border px-4 py-3 flex items-center justify-between ${impersonated ? "top-10" : "top-0"}`}>
        <span className="font-bold text-primary text-h3 break-words leading-tight min-w-0">{schoolName || "SchoolAid"}</span>
      </div>

      {/* ── Mobile Drawer (every destination + account actions) ── */}
      {menuOpen && (
        <div className="tablet:hidden fixed inset-0 z-50">
          <div className="absolute inset-0 bg-black/40" onClick={() => setMenuOpen(false)} />
          <div className="relative z-10 h-full w-[280px] max-w-[80vw] bg-surface border-r border-border flex flex-col">
            <div className="p-4 border-b border-border flex justify-between items-center">
              <div>
                <h2 className="text-h3 font-bold text-primary">Teacher Portal</h2>
                <p className="text-caption text-text-muted">{displayName}</p>
              </div>
              <button onClick={() => setMenuOpen(false)} className="p-2 -mr-2 text-text-muted" aria-label="Close menu">✕</button>
            </div>
            {/* Every page the sidebar offers, so nothing is unreachable on a
                phone. The bottom bar holds four of them; this holds all of them,
                including the daily register it no longer shows. */}
            <div className="flex-1 overflow-auto p-2 space-y-3">
              {NAV_GROUPS.map((group) => {
                const visibleItems = group.items.filter(
                  (item) => (!item.classTeacherOnly || isClassTeacher) && (!item.cbtOnly || cbtEnabled) && (!item.attendanceOnly || attendanceEnabled),
                );
                if (visibleItems.length === 0) return null;
                return (
                  <div key={group.group} className="space-y-0.5">
                    <p className="px-3 py-1 text-[10px] font-bold tracking-widest uppercase text-text-muted">
                      {group.group}
                    </p>
                    {visibleItems.map((item) => {
                      const active = pathname === item.href || pathname.startsWith(item.href + "/");
                      return (
                        <button
                          key={item.href}
                          onClick={() => { router.push(item.href); setMenuOpen(false); }}
                          className={`w-full text-left px-3 py-2.5 min-h-[44px] rounded-sm text-small font-medium transition-colors flex items-center gap-3 ${active ? "bg-primary-light text-primary" : "text-text-secondary hover:bg-bg hover:text-text-primary"}`}
                        >
                          <NavIcon d={item.icon} active={active} />
                          <span className="truncate">{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
            <div className="p-4 border-t border-border space-y-2">
              <button onClick={() => { setShowPw(true); setMenuOpen(false); }} className="w-full text-left px-4 py-3 min-h-[44px] bg-bg rounded-lg text-small font-semibold text-primary">
                Change Password
              </button>
              <Button variant="danger" size="md" onClick={signOut} fullWidth>Sign Out</Button>
            </div>
          </div>
        </div>
      )}

      {/* ── Main Content ── */}
      <main className={`flex-1 overflow-auto mb-14 tablet:mb-0 ${impersonated ? "tablet:mt-10 mt-20" : "tablet:mt-0 mt-12"}`}>
        <div className="max-w-5xl mx-auto px-4 tablet:px-8 py-6 tablet:py-8">
          {showPw && (
            <div className="mb-6">
              <Card variant="default" className="shadow-md max-w-md">
                <form onSubmit={handleChangePw} className="p-5 space-y-4">
                  <h3 className="text-h3 font-bold">Change Password</h3>
                  <PasswordInput label="Current Password" value={currentPw} onChange={(e) => setCurrentPw(e.target.value)} placeholder="Your current password" autoComplete="current-password" required />
                  <PasswordInput label="New Password" value={newPw} onChange={(e) => setNewPw(e.target.value)} placeholder="At least 4 characters" required />
                  <PasswordInput label="Confirm Password" value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} placeholder="Re-enter password" required />
                  {pwErr && <div className="bg-error-bg border border-error rounded-sm px-4 py-2"><p className="text-small text-error font-medium">{pwErr}</p></div>}
                  {pwMsg && <div className="bg-success-bg border border-success rounded-sm px-4 py-2"><p className="text-small text-success font-medium">{pwMsg}</p></div>}
                  <div className="flex gap-3">
                    <Button type="submit" loading={pwChanging}>Save</Button>
                    <Button variant="ghost" onClick={() => { setShowPw(false); setPwErr(""); setPwMsg(""); }}>Cancel</Button>
                  </div>
                </form>
              </Card>
            </div>
          )}
          {children}
        </div>
      </main>

      {/* ── Mobile Bottom Navigation Bar ── */}
      <nav className="tablet:hidden fixed bottom-0 left-0 right-0 z-40 bg-surface border-t border-border safe-area-bottom">
        <div className="flex items-center justify-around h-14">
          {bottomNavItems.map((item) => {
            const active = pathname === item.href || pathname.startsWith(item.href + "/");
            return (
              <button key={item.href} onClick={() => router.push(item.href)}
                className={`flex flex-col items-center justify-center gap-0.5 h-full px-3 min-w-0 flex-1 transition-colors ${active ? "text-primary" : "text-text-muted"}`}>
                <NavIcon d={item.icon} active={active} />
                <span className={`text-[10px] font-medium leading-none truncate max-w-full ${active ? "text-primary" : ""}`}>{item.short ?? item.label}</span>
                {active && <span className="w-1 h-1 rounded-full bg-primary mt-0.5" />}
              </button>
            );
          })}
          {/* Menu Toggle */}
          <button onClick={() => setMenuOpen(true)} className="flex flex-col items-center justify-center gap-0.5 h-full px-3 min-w-0 flex-1 transition-colors text-text-muted">
            <svg className="w-5 h-5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
               <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 6h16M4 12h16M4 18h16" />
            </svg>
            <span className="text-[10px] font-medium leading-none">Menu</span>
          </button>
        </div>
      </nav>
    </div>
  );
}
