/**
 * School overrides for one academic report card design.
 *
 * A design ships with sections (heading, order, default on/off). A school may
 * hide one of them or retype its heading. We store ONLY the rows that differ
 * from the design default, so clearing an override is the same as never having
 * made one, and a later change to the design's defaults still reaches schools
 * that never touched that section.
 *
 * Kept pure and separate from the route so the diff rules can be tested.
 */

export type DesignSection = {
  section_key: string;
  label: string;
  is_enabled: boolean;
};

export type IncomingSection = {
  section_key?: unknown;
  is_enabled?: unknown;
  custom_label?: unknown;
};

export type SectionOverride = {
  section_key: string;
  is_enabled: boolean;
  custom_label: string | null;
};

export function sectionOverrides(
  sections: DesignSection[],
  incoming: IncomingSection[],
): SectionOverride[] {
  const byKey = new Map(sections.map((section) => [section.section_key, section]));
  const overrides: SectionOverride[] = [];

  for (const raw of incoming) {
    if (!raw || typeof raw !== "object") continue;

    const key = typeof raw.section_key === "string" ? raw.section_key : "";
    const section = byKey.get(key);
    // A stale tab cannot invent sections the design no longer has.
    if (!section) continue;

    const enabled =
      raw.is_enabled === undefined ? section.is_enabled : Boolean(raw.is_enabled);

    const typed = typeof raw.custom_label === "string" ? raw.custom_label.trim() : "";
    const customLabel = typed && typed !== section.label ? typed : null;

    if (enabled === section.is_enabled && customLabel === null) continue;

    overrides.push({ section_key: key, is_enabled: enabled, custom_label: customLabel });
  }

  return overrides;
}
