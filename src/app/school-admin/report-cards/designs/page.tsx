"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Badge, Button, Card, toast } from "@/components/ui";

/**
 * Report card design assignment.
 *
 * One decision, in one place: a section (an academic level such as "Early Years")
 * chooses a design, and its classes inherit it. A class may override the section.
 * Everything unassigned keeps the legacy behaviour, so this screen is additive.
 */

type FormatChoice = "" | "academic" | "developmental";
type PolicyFormat = "academic" | "developmental";

/** Sentinel for "use the SchoolAid default" — the server adopts it for the school. */
const DEFAULT_DESIGN = "__schoolaid_default__";

type AcademicDesign = { id: string; name: string; status: string };
type DevelopmentalDesign = { id: string; name: string };
type SectionClass = { id: string; name: string; grade_level: string | null };
type Section = { id: string; name: string; classes: SectionClass[] };

type PolicyRow = {
  id: string;
  scope: "school" | "section" | "class";
  academic_level_id: string | null;
  class_id: string | null;
  format: PolicyFormat;
  academic_template_id: string | null;
  developmental_template_id: string | null;
};

type ResolvedRow = {
  classId: string;
  academicLevelId: string | null;
  format: PolicyFormat;
  academicTemplateId: string | null;
  developmentalTemplateId: string | null;
  source: string;
  className: string;
  academicLevelName: string | null;
  gradeLevel: string | null;
};

type ApiData = {
  tableReady: boolean;
  sections: Section[];
  unassignedClasses: SectionClass[];
  academicDesigns: AcademicDesign[];
  developmentalDesigns: DevelopmentalDesign[];
  schoolPolicy: PolicyRow | null;
  sectionPolicies: PolicyRow[];
  classPolicies: PolicyRow[];
  resolved: ResolvedRow[];
};

type DesignSection = {
  section_key: string;
  label: string;
  display_order: number;
  is_enabled: boolean;
};

type SectionEdit = { enabled: boolean; label: string };

/** What a design looks like before any school override. */
function defaultsFrom(sections: DesignSection[]): Record<string, SectionEdit> {
  const edits: Record<string, SectionEdit> = {};
  for (const section of sections) {
    edits[section.section_key] = { enabled: section.is_enabled, label: section.label };
  }
  return edits;
}

const designIdFor = (policy: PolicyRow | null | undefined): string => {
  if (!policy) return "";
  return policy.format === "academic"
    ? policy.academic_template_id ?? ""
    : policy.developmental_template_id ?? "";
};

function sourceLabel(row: ResolvedRow): string {
  switch (row.source) {
    case "class":
      return "class override";
    case "section":
      return row.academicLevelName ? `${row.academicLevelName} (section)` : "section default";
    case "school":
      return "school default";
    case "legacy_developmental":
      return "class assignment (legacy)";
    case "legacy_academic":
      return row.gradeLevel ? `${row.gradeLevel} (grade level)` : "grade level default";
    default:
      return "built-in academic card";
  }
}

export default function ReportCardDesignsPage() {
  const [data, setData] = useState<ApiData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  const [schoolFormat, setSchoolFormat] = useState<FormatChoice>("");
  const [schoolDesign, setSchoolDesign] = useState("");
  const [sectionFormat, setSectionFormat] = useState<Record<string, FormatChoice>>({});
  const [sectionDesign, setSectionDesign] = useState<Record<string, string>>({});

  const [appearanceDesignId, setAppearanceDesignId] = useState("");
  const [appearanceSections, setAppearanceSections] = useState<DesignSection[]>([]);
  const [appearanceEdits, setAppearanceEdits] = useState<Record<string, SectionEdit>>({});
  const [appearanceLoading, setAppearanceLoading] = useState(false);
  const [appearanceSaving, setAppearanceSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/school-admin/report-card-policies");
      const body = (await res.json().catch(() => ({}))) as Partial<ApiData> & { error?: string };
      if (!res.ok) {
        toast.error(body.error || "Could not load report card designs");
        setData(null);
        return;
      }
      const next: ApiData = {
        tableReady: body.tableReady !== false,
        sections: body.sections ?? [],
        unassignedClasses: body.unassignedClasses ?? [],
        academicDesigns: body.academicDesigns ?? [],
        developmentalDesigns: body.developmentalDesigns ?? [],
        schoolPolicy: body.schoolPolicy ?? null,
        sectionPolicies: body.sectionPolicies ?? [],
        classPolicies: body.classPolicies ?? [],
        resolved: body.resolved ?? [],
      };
      setData(next);

      if (next.schoolPolicy) {
        setSchoolFormat(next.schoolPolicy.format);
        setSchoolDesign(designIdFor(next.schoolPolicy));
      } else {
        setSchoolFormat("");
        setSchoolDesign("");
      }

      const formats: Record<string, FormatChoice> = {};
      const designs: Record<string, string> = {};
      for (const section of next.sections) {
        const policy = next.sectionPolicies.find((p) => p.academic_level_id === section.id) ?? null;
        formats[section.id] = policy ? policy.format : "";
        designs[section.id] = designIdFor(policy);
      }
      setSectionFormat(formats);
      setSectionDesign(designs);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const submit = useCallback(
    async (key: string, payload: Record<string, unknown>) => {
      setBusy(key);
      try {
        const res = await fetch("/api/school-admin/report-card-policies", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          toast.error(body.error || "Could not save the design policy");
          return false;
        }
        toast.success("Design policy saved");
        await load();
        return true;
      } finally {
        setBusy(null);
      }
    },
    [load],
  );

  const saveSchool = () => {
    if (schoolFormat === "" || schoolDesign === "") return;
    void submit("school", {
      scope: "school",
      format: schoolFormat,
      academic_template_id: schoolFormat === "academic" ? schoolDesign : null,
      developmental_template_id:
        schoolFormat === "developmental" && schoolDesign !== DEFAULT_DESIGN
          ? schoolDesign
          : null,
    });
  };

  const clearSchool = () => void submit("school-clear", { action: "clear", scope: "school" });

  const saveSection = (sectionId: string) => {
    const format = sectionFormat[sectionId];
    const design = sectionDesign[sectionId];
    if (!format || !design) return;
    void submit(`section:${sectionId}`, {
      scope: "section",
      academic_level_id: sectionId,
      format,
      academic_template_id: format === "academic" ? design : null,
      developmental_template_id:
        format === "developmental" && design !== DEFAULT_DESIGN ? design : null,
    });
  };

  const clearSection = (sectionId: string) =>
    void submit(`section-clear:${sectionId}`, {
      action: "clear",
      scope: "section",
      academic_level_id: sectionId,
    });

  const saveClass = (classId: string, value: string) => {
    if (value === "") {
      void submit(`class:${classId}`, { action: "clear", scope: "class", class_id: classId });
      return;
    }
    const [format, designId] = value.split("::");
    if ((format !== "academic" && format !== "developmental") || !designId) return;
    void submit(`class:${classId}`, {
      scope: "class",
      class_id: classId,
      format,
      academic_template_id: format === "academic" ? designId : null,
      developmental_template_id:
        format === "developmental" && designId !== DEFAULT_DESIGN ? designId : null,
    });
  };

  const loadAppearance = useCallback(async (designId: string) => {
    setAppearanceDesignId(designId);
    setAppearanceSections([]);
    setAppearanceEdits({});
    if (!designId) return;

    setAppearanceLoading(true);
    try {
      const res = await fetch(
        `/api/school-admin/report-card-sections?template_id=${encodeURIComponent(designId)}`,
      );
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        sections?: DesignSection[];
        configs?: { section_key: string; is_enabled: boolean; custom_label: string | null }[];
      };
      if (!res.ok) {
        toast.error(body.error || "Could not load the card sections");
        return;
      }

      const sections = body.sections ?? [];
      const saved = body.configs ?? [];
      const edits: Record<string, SectionEdit> = {};
      for (const section of sections) {
        const override = saved.find((row) => row.section_key === section.section_key);
        edits[section.section_key] = {
          enabled: override ? override.is_enabled : section.is_enabled,
          label: override?.custom_label || section.label,
        };
      }
      setAppearanceSections(sections);
      setAppearanceEdits(edits);
    } finally {
      setAppearanceLoading(false);
    }
  }, []);

  const saveAppearance = async (overrides?: Record<string, SectionEdit>) => {
    if (!appearanceDesignId) return;
    const edits = overrides ?? appearanceEdits;
    const configs = appearanceSections.map((section) => ({
      section_key: section.section_key,
      is_enabled: edits[section.section_key]?.enabled ?? section.is_enabled,
      custom_label: edits[section.section_key]?.label ?? section.label,
    }));

    setAppearanceSaving(true);
    try {
      const res = await fetch("/api/school-admin/report-card-sections", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ template_id: appearanceDesignId, configs }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(body.error || "Could not save the card sections");
        return;
      }
      toast.success("Card sections saved");
      await loadAppearance(appearanceDesignId);
    } finally {
      setAppearanceSaving(false);
    }
  };

  const resetAppearance = () => {
    if (!appearanceDesignId) return;
    const defaults = defaultsFrom(appearanceSections);
    setAppearanceEdits(defaults);
    void saveAppearance(defaults);
  };

  const designName = useMemo(() => {
    const map = new Map<string, string>();
    for (const design of data?.academicDesigns ?? []) map.set(design.id, design.name);
    for (const design of data?.developmentalDesigns ?? []) map.set(design.id, design.name);
    return map;
  }, [data]);

  const resolvedByClass = useMemo(() => {
    const map = new Map<string, ResolvedRow>();
    for (const row of data?.resolved ?? []) map.set(row.classId, row);
    return map;
  }, [data]);

  const sections = data?.sections ?? [];
  const academicDesigns = data?.academicDesigns ?? [];
  const developmentalDesigns = data?.developmentalDesigns ?? [];

  const designOptions = (format: FormatChoice) => {
    if (format === "academic") {
      return academicDesigns.map((design) => ({ id: design.id, name: design.name }));
    }
    if (format === "developmental") {
      return [
        { id: DEFAULT_DESIGN, name: "SchoolAid default (recommended)" },
        ...developmentalDesigns.map((design) => ({ id: design.id, name: design.name })),
      ];
    }
    return [];
  };

  const renderClassRow = (cls: SectionClass) => {
    const classPolicy = data?.classPolicies.find((p) => p.class_id === cls.id) ?? null;
    const overrideValue = classPolicy
      ? `${classPolicy.format}::${designIdFor(classPolicy)}`
      : "";
    const resolved = resolvedByClass.get(cls.id);
    const currentDesignId = resolved
      ? resolved.format === "academic"
        ? resolved.academicTemplateId
        : resolved.developmentalTemplateId
      : null;

    return (
      <li key={cls.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
        <div className="min-w-0">
          <p className="text-body text-text-primary">{cls.name}</p>
          {resolved && (
            <p className="text-caption text-text-muted">
              Using: {sourceLabel(resolved)}
              {currentDesignId ? ` · ${designName.get(currentDesignId) ?? "design"}` : ""}
            </p>
          )}
        </div>
        <select
          value={overrideValue}
          onChange={(e) => saveClass(cls.id, e.target.value)}
          disabled={busy === `class:${cls.id}`}
          className="px-3 h-11 border border-border rounded-lg bg-surface text-small"
        >
          <option value="">Same as the section</option>
          {academicDesigns.length > 0 && (
            <optgroup label="Standard academic">
              {academicDesigns.map((design) => (
                <option key={design.id} value={`academic::${design.id}`}>
                  {design.name}
                </option>
              ))}
            </optgroup>
          )}
          {developmentalDesigns.length > 0 && (
            <optgroup label="Early Years (developmental)">
              <option value={`developmental::${DEFAULT_DESIGN}`}>SchoolAid default</option>
              {developmentalDesigns.map((design) => (
                <option key={design.id} value={`developmental::${design.id}`}>
                  {design.name}
                </option>
              ))}
            </optgroup>
          )}
          {developmentalDesigns.length === 0 && (
            <option value={`developmental::${DEFAULT_DESIGN}`}>SchoolAid default</option>
          )}
        </select>
      </li>
    );
  };

  if (loading && !data) {
    return <p className="p-4 tablet:p-8 text-small text-text-muted">Loading…</p>;
  }

  return (
    <div className="p-4 tablet:p-8 space-y-6">
      <div>
        <Link
          href="/school-admin/report-cards"
          className="text-caption text-primary hover:underline"
        >
          ← Report cards
        </Link>
        <h1 className="text-h1 font-bold text-text-primary mt-1">Report card designs</h1>
        <p className="text-body text-text-secondary mt-1">
          Choose the report card each group of classes uses. Early Years classes use the
          developmental card; every other class uses the standard academic card.
        </p>
      </div>

      <Card variant="default" className="space-y-2">
        <p className="text-small font-semibold text-text-primary">How it works</p>
        <p className="text-small text-text-secondary">
          Early Years classes use the developmental card — the teacher ticks Always,
          Sometimes, Never or Not Observed. All other classes use the standard academic card
          with subjects and marks.
        </p>
        <p className="text-small text-text-secondary">
          Choose a section to set the card for all its classes. Use a class override only when
          one class is different.
        </p>
      </Card>

      {data && !data.tableReady && (
        <Card variant="default" className="border-warning bg-warning-bg">
          <p className="text-small font-semibold text-warning">
            Section-level assignment is not enabled yet. Apply migration 092.
          </p>
        </Card>
      )}

      <Card variant="default" className="space-y-4">
        <div>
          <h2 className="text-h3 font-semibold">School default</h2>
          <p className="text-caption text-text-muted">
            The card used by any class that has no choice of its own.
          </p>
        </div>
        <div className="grid grid-cols-1 tablet:grid-cols-2 gap-3">
          <label className="text-small font-medium text-text-secondary">
            Format
            <select
              value={schoolFormat}
              onChange={(e) => {
                const next = e.target.value as FormatChoice;
                setSchoolFormat(next);
                setSchoolDesign(next === "developmental" ? DEFAULT_DESIGN : "");
              }}
              className="mt-1 w-full px-3 h-11 border border-border rounded-lg bg-surface text-small"
            >
              <option value="">No school default</option>
              <option value="academic">Standard academic</option>
              <option value="developmental">Early Years (developmental)</option>
            </select>
          </label>
          {schoolFormat !== "" && (
            <label className="text-small font-medium text-text-secondary">
              Design
              <select
                value={schoolDesign}
                onChange={(e) => setSchoolDesign(e.target.value)}
                className="mt-1 w-full px-3 h-11 border border-border rounded-lg bg-surface text-small"
              >
                <option value="">Select a design</option>
                {designOptions(schoolFormat).map((design) => (
                  <option key={design.id} value={design.id}>
                    {design.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <div className="flex gap-2 justify-end">
          <Button variant="ghost" onClick={clearSchool} loading={busy === "school-clear"}>
            Clear
          </Button>
          <Button
            onClick={saveSchool}
            loading={busy === "school"}
            disabled={schoolFormat === "" || schoolDesign === ""}
          >
            Save
          </Button>
        </div>
      </Card>

      {sections.map((section) => {
        const format = sectionFormat[section.id] ?? "";
        return (
          <Card variant="default" className="space-y-4" key={section.id}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-h3 font-semibold">{section.name}</h2>
                <p className="text-caption text-text-muted">
                  {section.classes.length} class{section.classes.length === 1 ? "" : "es"}
                </p>
              </div>
              <Badge variant="default">Section</Badge>
            </div>

            <div className="grid grid-cols-1 tablet:grid-cols-2 gap-3">
              <label className="text-small font-medium text-text-secondary">
                Format
                <select
                  value={format}
                  onChange={(e) => {
                    const next = e.target.value as FormatChoice;
                    setSectionFormat((prev) => ({
                      ...prev,
                      [section.id]: next,
                    }));
                    setSectionDesign((prev) => ({
                      ...prev,
                      [section.id]: next === "developmental" ? DEFAULT_DESIGN : "",
                    }));
                  }}
                  className="mt-1 w-full px-3 h-11 border border-border rounded-lg bg-surface text-small"
                >
                  <option value="">Same as school default</option>
                  <option value="academic">Standard academic</option>
                  <option value="developmental">Early Years (developmental)</option>
                </select>
              </label>
              {format !== "" && (
                <label className="text-small font-medium text-text-secondary">
                  Design
                  <select
                    value={sectionDesign[section.id] ?? ""}
                    onChange={(e) =>
                      setSectionDesign((prev) => ({ ...prev, [section.id]: e.target.value }))
                    }
                    className="mt-1 w-full px-3 h-11 border border-border rounded-lg bg-surface text-small"
                  >
                    <option value="">Select a design</option>
                    {designOptions(format).map((design) => (
                      <option key={design.id} value={design.id}>
                        {design.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            <div className="flex gap-2 justify-end">
              <Button
                variant="ghost"
                onClick={() => clearSection(section.id)}
                loading={busy === `section-clear:${section.id}`}
              >
                Clear
              </Button>
              <Button
                onClick={() => saveSection(section.id)}
                loading={busy === `section:${section.id}`}
                disabled={format === "" || !(sectionDesign[section.id] ?? "")}
              >
                Save
              </Button>
            </div>

            <div className="space-y-2">
              <p className="text-small font-semibold text-text-primary">Classes</p>
              <ul className="divide-y divide-border">
                {section.classes.map(renderClassRow)}
              </ul>
            </div>
          </Card>
        );
      })}

      {sections.length === 0 && (data?.unassignedClasses.length ?? 0) === 0 && (
        <Card variant="default" className="text-center py-8">
          <p className="text-small text-text-muted">
            No sections yet. Create one under Academic Levels.
          </p>
        </Card>
      )}

      {(data?.unassignedClasses.length ?? 0) > 0 && (
        <Card variant="default" className="space-y-3">
          <div>
            <h2 className="text-h3 font-semibold">Classes with no section</h2>
            <p className="text-caption text-text-muted">
              These classes follow the school default unless you override them here.
            </p>
          </div>
          <ul className="divide-y divide-border">
            {(data?.unassignedClasses ?? []).map(renderClassRow)}
          </ul>
        </Card>
      )}

      {academicDesigns.length > 0 && (
        <Card variant="default" className="space-y-4">
          <div>
            <h2 className="text-h3 font-semibold">Sections on the academic card</h2>
            <p className="text-caption text-text-muted">
              Pick an academic design to hide a section or rename its heading. Only classes
              using that design see the change. Other designs keep their own.
            </p>
          </div>

          <label className="block text-small font-medium text-text-secondary">
            Design
            <select
              value={appearanceDesignId}
              onChange={(e) => void loadAppearance(e.target.value)}
              className="mt-1 w-full px-3 h-11 border border-border rounded-lg bg-surface text-small"
            >
              <option value="">Select a design</option>
              {academicDesigns.map((design) => (
                <option key={design.id} value={design.id}>
                  {design.name}
                </option>
              ))}
            </select>
          </label>

          {appearanceLoading && (
            <p className="text-small text-text-muted">Loading sections…</p>
          )}

          {!appearanceLoading && appearanceDesignId && appearanceSections.length === 0 && (
            <p className="text-small text-text-muted">
              This design has no sections defined yet.
            </p>
          )}

          {!appearanceLoading && appearanceSections.length > 0 && (
            <>
              <ul className="divide-y divide-border">
                {appearanceSections.map((section) => {
                  const edit = appearanceEdits[section.section_key] ?? {
                    enabled: section.is_enabled,
                    label: section.label,
                  };
                  return (
                    <li
                      key={section.section_key}
                      className="flex flex-wrap items-center gap-3 py-3"
                    >
                      <label className="flex items-center gap-2 text-small min-w-50">
                        <input
                          type="checkbox"
                          checked={edit.enabled}
                          onChange={(e) =>
                            setAppearanceEdits((prev) => ({
                              ...prev,
                              [section.section_key]: { ...edit, enabled: e.target.checked },
                            }))
                          }
                          className="w-4 h-4"
                        />
                        <span>{section.label}</span>
                      </label>
                      <input
                        value={edit.label}
                        onChange={(e) =>
                          setAppearanceEdits((prev) => ({
                            ...prev,
                            [section.section_key]: { ...edit, label: e.target.value },
                          }))
                        }
                        disabled={!edit.enabled}
                        placeholder={section.label}
                        aria-label={`Heading for ${section.label}`}
                        className="flex-1 min-w-45 px-3 h-11 border border-border rounded-lg bg-surface text-small disabled:opacity-50"
                      />
                    </li>
                  );
                })}
              </ul>
              <div className="flex flex-wrap gap-2 justify-end">
                <Button variant="ghost" onClick={resetAppearance} disabled={appearanceSaving}>
                  Use design defaults
                </Button>
                <Button onClick={() => void saveAppearance()} loading={appearanceSaving}>
                  Save sections
                </Button>
              </div>
            </>
          )}
        </Card>
      )}
    </div>
  );
}
