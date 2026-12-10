"use client";

import React from "react";
import type { CardRow, DevelopmentalCardTheme } from "@/lib/developmental/types";
import { categoryAccent, type CategoryAccent } from "@/lib/developmental/category-style";

/**
 * The developmental report card — one A4 page, always.
 *
 * It is deliberately a SIBLING of `ReportCardUI`, not a branch inside it: the
 * academic card is frozen and must not move when this one changes. It mirrors the
 * academic card's header, student block, attendance/vacation/resumption row and
 * remarks so a school that prints both sees one identity. What it does NOT show
 * is the marks totals block — a developmental card has no marks.
 *
 * The table holds at most 25 statements (enforced in the API and the database), so
 * the card never needs a second page. Heading rows are compact bands, statements
 * are numbered continuously, and the chosen rating prints as a tick.
 *
 * TWO DESIGNS, ONE COMPONENT
 * --------------------------
 * `theme="classic"` (the default) is the original card and is deliberately left
 * unchanged. `theme="colourful"` is the "Colourful Early Years" design: each
 * heading gets its category's icon and colour on a light tint, and the number
 * column carries a subtle matching accent. The accent is resolved from the heading
 * text at render time, so renamed and school-specific categories still work and a
 * published snapshot is never rewritten.
 */

const A4 = { width: "210mm", height: "296mm", padding: "6mm 8mm" };

/** Emoji are rasterised by the browser (html2canvas), so name the emoji fonts. */
const EMOJI_FONT =
  "'Segoe UI Emoji', 'Apple Color Emoji', 'Noto Color Emoji', 'Twemoji Mozilla', 'EmojiOne Color', sans-serif";
const COLOURFUL_FONT =
  "'Inter', 'Sora', 'Segoe UI Emoji', 'Apple Color Emoji', 'Noto Color Emoji', sans-serif";

/**
 * True when a category heading already starts with an emoji.
 *
 * A school may name a category "🔢 Numeracy". The colourful design would then
 * draw its own icon in front of that name and print two icons. When the heading
 * already carries one, the heading keeps it and the card only applies the colour.
 */
function hasLeadingEmoji(text: string): boolean {
  const first = Array.from(text.trim())[0];
  if (!first) return false;
  const cp = first.codePointAt(0) ?? 0;
  return (
    (cp >= 0x1f000 && cp <= 0x1faff) ||
    (cp >= 0x2600 && cp <= 0x27bf) ||
    (cp >= 0x2b00 && cp <= 0x2bff)
  );
}

/**
 * Rating-column separators. Flip this to false to revert to the borderless
 * columns. Kept as a single switch so the design can be tried and undone without
 * touching the table again.
 */
const SHOW_RATING_LINES = true;

const C = {
  primary: "#2748A9",
  accent: "#E78C20",
  ink: "#1A1A1A",
  rule: "#E1E4EA",
  band: "#F6F7F9",
  green: "#2E7D32",
  amber: "#F9A825",
  red: "#D32F2F",
  white: "#FFFFFF",
};

const labelStyle: React.CSSProperties = {
  color: C.primary,
  fontSize: "7.5px",
  textTransform: "uppercase",
  fontWeight: 800,
  display: "block",
};

const valueStyle: React.CSSProperties = {
  fontSize: "12px",
  color: C.ink,
  fontWeight: 800,
  marginTop: "2px",
  display: "block",
};

export type DevelopmentalCardData = {
  school: {
    name: string;
    logo_url?: string | null;
    motto?: string | null;
    address?: string | null;
    phone?: string | null;
    email?: string | null;
  };
  student: {
    name: string;
    class_name: string;
    term: string;
    session: string;
    photo_url?: string | null;
    admission_no?: string | null;
    gender?: string | null;
  };
  attendance: { daysOpened: number | null; daysPresent: number | null; daysAbsent: number | null };
  vacation: string | null;
  resumption: string | null;
  teacherRemark: string | null;
  principalRemark: string | null;
  templateName: string;
  ratings: string[];
  rows: CardRow[];
  /** Omitted means the original classic card. */
  theme?: DevelopmentalCardTheme;
};

export function DevelopmentalCard({ data }: { data: DevelopmentalCardData }) {
  const colourful = data.theme === "colourful";
  const statements = data.rows.filter((r) => r.kind === "statement").length;
  // Row height shrinks as the table fills, so twenty-five statements still fit one page.
  const dense = statements > 19;
  const rowHeight =
    statements > 22
      ? "21px"
      : statements > 19
        ? "22px"
        : statements > 16
          ? "24px"
          : statements > 13
            ? "26px"
            : statements > 10
              ? "28px"
              : statements > 8
                ? "31px"
                : statements > 6
                  ? "34px"
                  : "38px";

  const absent =
    data.attendance.daysAbsent ??
    (data.attendance.daysOpened != null && data.attendance.daysPresent != null
      ? data.attendance.daysOpened - data.attendance.daysPresent
      : null);

  // Resolve one accent per category heading and carry it onto that category's
  // statement rows. Only the colourful design reads these.
  const accents: Array<CategoryAccent | null> = [];
  let currentAccent: CategoryAccent | null = null;
  let categoryIndex = -1;
  for (const row of data.rows) {
    if (row.kind === "category") {
      categoryIndex += 1;
      currentAccent = categoryAccent(row.heading ?? "", categoryIndex);
    }
    accents.push(currentAccent);
  }

  return (
    <div
      className="dev-card"
      style={{
        ...A4,
        boxSizing: "border-box",
        background: C.white,
        color: C.ink,
        fontFamily: colourful ? COLOURFUL_FONT : "'Inter', 'Sora', sans-serif",
        // Keeps the category tints when the colourful card is sent to a printer.
        ...(colourful
          ? { WebkitPrintColorAdjust: "exact" as const, printColorAdjust: "exact" as const }
          : {}),
        position: "relative",
        overflow: "hidden",
        margin: "0 auto",
      }}
    >
      <div
        style={{
          position: "absolute",
          inset: "4mm",
          border: `1px solid ${C.rule}`,
          pointerEvents: "none",
        }}
      />

      <div
        style={{
          position: "relative",
          zIndex: 10,
          display: "flex",
          flexDirection: "column",
          height: "100%",
          gap: "6px",
        }}
      >
        {/* ── Header ─────────────────────────────────────────────── */}
        <div style={{ display: "flex", alignItems: "center", gap: "12px", flexShrink: 0 }}>
          <div
            style={{
              width: "65px",
              height: "65px",
              borderRadius: "50%",
              border: `2px solid ${C.green}`,
              padding: "2px",
              flexShrink: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              overflow: "hidden",
            }}
          >
            {data.school.logo_url ? (
              // A background image, not <img object-fit>: html2canvas (which
              // renders the PDF) ignores object-fit and would stretch the logo.
              <div
                role="img"
                aria-label="School logo"
                style={{
                  width: "100%",
                  height: "100%",
                  borderRadius: "50%",
                  backgroundImage: `url("${data.school.logo_url}")`,
                  backgroundSize: "contain",
                  backgroundPosition: "center",
                  backgroundRepeat: "no-repeat",
                }}
              />
            ) : (
              <div style={{ fontWeight: 800, fontSize: "18px", color: C.primary }}>
                {data.school.name?.charAt(0) || "S"}
              </div>
            )}
          </div>

          <div style={{ flex: 1, minWidth: 0 }}>
            <div
              style={{
                fontSize: "24px",
                fontWeight: 900,
                color: C.primary,
                textTransform: "uppercase",
                lineHeight: 1,
              }}
            >
              {data.school.name}
            </div>
            {data.school.motto ? (
              <div
                style={{
                  fontSize: "10px",
                  fontStyle: "italic",
                  color: C.accent,
                  margin: "2px 0 4px",
                  fontWeight: 600,
                }}
              >
                &quot;{data.school.motto}&quot;
              </div>
            ) : null}
            <div
              style={{
                display: "flex",
                gap: "12px",
                fontSize: "8px",
                color: C.primary,
                fontWeight: 600,
              }}
            >
              {data.school.phone ? <span>📞 {data.school.phone}</span> : null}
              {data.school.email ? <span>✉ {data.school.email}</span> : null}
            </div>
          </div>

          <div style={{ textAlign: "right", flexShrink: 0 }}>
            <div
              style={{
                background: C.primary,
                color: C.white,
                padding: "4px 16px",
                borderRadius: "20px",
                display: "inline-block",
                marginBottom: "4px",
              }}
            >
              <span style={{ fontSize: "11px", fontWeight: 800, textTransform: "uppercase", letterSpacing: "1px" }}>
                DEVELOPMENTAL REPORT
              </span>
            </div>
            <div style={{ fontSize: "9px", fontWeight: 700, color: C.ink }}>
              {data.student.term.toUpperCase()} | {data.student.session}
              <br />
              SESSION
            </div>
          </div>
        </div>

        {/* ── Student bio box ────────────────────────────────────── */}
        <div
          style={{
            background: C.band,
            borderRadius: "8px",
            padding: "8px 12px",
            border: `1px solid ${C.rule}`,
            display: "flex",
            alignItems: "center",
            gap: "16px",
            flexShrink: 0,
          }}
        >
          <div
            role="img"
            aria-label="Student photo"
            style={{
              width: "65px",
              height: "75px",
              borderRadius: "8px",
              border: `3px solid ${C.green}`,
              flexShrink: 0,
              overflow: "hidden",
              backgroundColor: C.primary,
              backgroundImage: data.student.photo_url ? `url("${data.student.photo_url}")` : "none",
              backgroundSize: "cover",
              backgroundPosition: "center",
              backgroundRepeat: "no-repeat",
            }}
          >
            {!data.student.photo_url && (
              <div
                style={{
                  width: "100%",
                  height: "100%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: C.white,
                  fontSize: "8px",
                }}
              >
                No Photo
              </div>
            )}
          </div>

          <div style={{ flex: 1, display: "grid", gridTemplateColumns: "2.5fr 1fr 1fr", gap: "8px" }}>
            <div>
              <span style={labelStyle}>NAME OF STUDENT</span>
              <strong
                style={{
                  fontSize: "15px",
                  color: C.primary,
                  fontWeight: 900,
                  textTransform: "uppercase",
                  display: "block",
                  lineHeight: 1.1,
                  marginTop: "2px",
                }}
              >
                {data.student.name}
              </strong>
              <div style={{ fontSize: "9px", color: C.ink, fontWeight: 700, marginTop: "4px" }}>
                ADM: {data.student.admission_no || "N/A"}
              </div>
            </div>

            <div>
              <span style={labelStyle}>LEVEL / CLASS</span>
              <strong style={valueStyle}>{data.student.class_name}</strong>
            </div>

            <div>
              <span style={labelStyle}>GENDER</span>
              <strong style={{ ...valueStyle, textTransform: "capitalize" }}>
                {data.student.gender || "—"}
              </strong>
            </div>
          </div>
        </div>

        {/* ── Summary row: no marks totals on a developmental card ── */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "8px", flexShrink: 0 }}>
          <div style={{ background: C.band, border: `1px solid ${C.primary}`, borderRadius: "6px", padding: "7px 10px" }}>
            <span style={{ fontSize: "8px", fontWeight: 800, color: C.primary, display: "block", marginBottom: "5px" }}>
              ATTENDANCE RECORD
            </span>
            <div style={{ display: "flex", justifyContent: "space-between", textAlign: "center" }}>
              <div>
                <span style={{ fontSize: "6px", fontWeight: 700, color: C.ink, display: "block" }}>
                  NO DAYS SCHOOL
                  <br />
                  OPENED
                </span>
                <span style={{ fontSize: "14px", fontWeight: 800, color: C.primary }}>
                  {data.attendance.daysOpened ?? "—"}
                </span>
              </div>
              <div>
                <span style={{ fontSize: "6px", fontWeight: 700, color: C.green, display: "block" }}>
                  NO OF DAYS
                  <br />
                  PRESENT
                </span>
                <span style={{ fontSize: "14px", fontWeight: 800, color: C.green }}>
                  {data.attendance.daysPresent ?? "—"}
                </span>
              </div>
              <div>
                <span style={{ fontSize: "6px", fontWeight: 700, color: C.red, display: "block" }}>
                  NO OF DAYS
                  <br />
                  ABSENT
                </span>
                <span style={{ fontSize: "14px", fontWeight: 800, color: C.red }}>
                  {absent ?? "—"}
                </span>
              </div>
            </div>
          </div>

          <div style={{ background: "#FFFDF5", border: `1px solid ${C.amber}`, borderRadius: "6px", padding: "7px 10px", display: "flex", flexDirection: "column", justifyContent: "center" }}>
            <span style={{ fontSize: "8px", fontWeight: 800, color: C.amber, display: "block" }}>VACATION</span>
            <span style={{ fontSize: "13px", fontWeight: 800, color: C.ink, marginTop: "3px" }}>
              {data.vacation ?? "—"}
            </span>
          </div>

          <div style={{ background: "#F5FDF7", border: `1px solid ${C.green}`, borderRadius: "6px", padding: "7px 10px", display: "flex", flexDirection: "column", justifyContent: "center" }}>
            <span style={{ fontSize: "8px", fontWeight: 800, color: C.green, display: "block" }}>RESUMPTION</span>
            <span style={{ fontSize: "13px", fontWeight: 800, color: C.ink, marginTop: "3px" }}>
              {data.resumption ?? "—"}
            </span>
          </div>
        </div>

        {/* ── Assessment table ───────────────────────────────────── */}
        <div
          style={{
            flex: 1,
            minHeight: 0,
            marginTop: "8px",
            border: `1px solid ${C.rule}`,
            borderRadius: "8px",
            overflow: "hidden",
            display: "flex",
            flexDirection: "column",
          }}
        >
          <table
            style={{
              width: "100%",
              borderCollapse: "collapse",
              fontSize: "10.5px",
              tableLayout: "fixed",
            }}
          >
            <thead>
              <tr style={{ background: C.primary, color: C.white }}>
                <th style={{ width: "6%", padding: "7px 4px", textAlign: "center", fontWeight: 800, fontSize: "10px" }}>#</th>
                <th style={{ padding: "7px 8px", textAlign: "left", fontWeight: 800, fontSize: "10.5px" }}>
                  DEVELOPMENTAL ASSESSMENT
                </th>
                {data.ratings.map((rating) => (
                  <th
                    key={rating}
                    style={{
                      width: `${Math.max(10, Math.floor(46 / Math.max(1, data.ratings.length)))}%`,
                      padding: "7px 2px",
                      textAlign: "center",
                      fontWeight: 800,
                      fontSize: "8.5px",
                      borderLeft: SHOW_RATING_LINES
                        ? "1px solid rgba(255,255,255,0.35)"
                        : undefined,
                    }}
                  >
                    {rating.toUpperCase()}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row, index) => {
                if (row.kind === "category") {
                  const accent = colourful
                    ? accents[index] ?? categoryAccent(row.heading ?? "", index)
                    : null;
                  return (
                    <tr
                      key={`h-${index}`}
                      style={
                        accent
                          ? { background: accent.tint, breakAfter: "avoid", pageBreakAfter: "avoid" }
                          : { background: C.band }
                      }
                    >
                      <td
                        colSpan={2 + data.ratings.length}
                        style={
                          accent
                            ? {
                                padding: "4px 8px",
                                fontSize: "9.5px",
                                fontWeight: 900,
                                color: accent.color,
                                textTransform: "uppercase",
                                letterSpacing: "0.5px",
                                background: accent.tint,
                                borderTop: `2px solid ${accent.color}`,
                                borderBottom: `1px solid ${accent.border}`,
                                borderLeft: `4px solid ${accent.color}`,
                                lineHeight: 1.2,
                                breakInside: "avoid",
                                pageBreakInside: "avoid",
                                verticalAlign: "middle",
                              }
                            : {
                                padding: "4px 8px",
                                fontSize: "9.5px",
                                fontWeight: 900,
                                color: C.primary,
                                textTransform: "uppercase",
                                letterSpacing: "0.5px",
                                borderBottom: `1px solid ${C.rule}`,
                                verticalAlign: "middle",
                              }
                        }
                      >
                        {accent ? (
                          <span
                            style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}
                          >
                            {!hasLeadingEmoji(row.heading ?? "") && (
                              <span
                                aria-hidden="true"
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  justifyContent: "center",
                                  width: "16px",
                                  height: "16px",
                                  borderRadius: "50%",
                                  background: C.white,
                                  border: `1px solid ${accent.border}`,
                                  fontFamily: EMOJI_FONT,
                                  fontSize: "10px",
                                  lineHeight: 1,
                                  flexShrink: 0,
                                }}
                              >
                                {accent.emoji}
                              </span>
                            )}
                            <span>{row.heading}</span>
                          </span>
                        ) : (
                          row.heading
                        )}
                      </td>
                    </tr>
                  );
                }
                const accent = colourful
                  ? accents[index] ?? categoryAccent("", index)
                  : null;
                return (
                  <tr
                    key={`s-${row.number}`}
                    style={{
                      borderBottom: `1px solid ${C.rule}`,
                      background: (row.number ?? 0) % 2 === 0 ? C.band : C.white,
                      ...(accent
                        ? { breakInside: "avoid" as const, pageBreakInside: "avoid" as const }
                        : {}),
                    }}
                  >
                    <td
                      style={
                        accent
                          ? {
                              padding: "0 5px",
                              height: rowHeight,
                              textAlign: "center",
                              verticalAlign: "middle",
                              fontWeight: 900,
                              fontSize: dense ? "9px" : "10px",
                              color: accent.color,
                              background: accent.tint,
                              borderLeft: `3px solid ${accent.color}`,
                            }
                          : {
                              padding: "0 5px",
                              height: rowHeight,
                              textAlign: "center",
                              verticalAlign: "middle",
                              fontWeight: 800,
                              fontSize: dense ? "9px" : "10px",
                            }
                      }
                    >
                      {row.number}
                    </td>
                    <td style={{ padding: "0 8px", height: rowHeight, verticalAlign: "middle", fontWeight: 800, color: C.ink, fontSize: dense ? "9.5px" : "10.5px" }}>
                      {row.text}
                    </td>
                    {data.ratings.map((rating, column) => (
                      <td
                        key={`${row.number}-${rating}`}
                        style={{
                          height: rowHeight,
                          textAlign: "center",
                          verticalAlign: "middle",
                          fontWeight: 900,
                          color: C.primary,
                          fontSize: "12px",
                          borderLeft: SHOW_RATING_LINES ? `1px solid ${C.rule}` : undefined,
                        }}
                      >
                        {row.ratingIndex === column ? "✓" : ""}
                      </td>
                    ))}
                  </tr>
                );
              })}

              {/* Pad to 12 statement rows so every card has the same shape. */}
              {Array.from({
                length: Math.max(0, 12 - data.rows.filter((r) => r.kind === "statement").length),
              }).map((_, index) => (
                <tr key={`pad-${index}`} style={{ borderBottom: `1px solid ${C.rule}` }}>
                  <td colSpan={2 + data.ratings.length} style={{ height: rowHeight }} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* ── Remarks ────────────────────────────────────────────── */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px", flexShrink: 0 }}>
          <div style={{ borderLeft: `4px solid ${C.accent}`, paddingLeft: "9px" }}>
            <h3
              style={{
                fontSize: "8px",
                fontWeight: 800,
                color: C.accent,
                textTransform: "uppercase",
                margin: "0 0 4px",
              }}
            >
              TEACHER&apos;S REMARK
            </h3>
            <p style={{ fontSize: "9.5px", fontStyle: "italic", fontWeight: 800, color: C.ink, lineHeight: 1.35, margin: 0 }}>
              &quot;{data.teacherRemark || "No remark provided."}&quot;
            </p>
          </div>
          <div style={{ borderLeft: `4px solid ${C.primary}`, paddingLeft: "9px" }}>
            <h3
              style={{
                fontSize: "8px",
                fontWeight: 800,
                color: C.primary,
                textTransform: "uppercase",
                margin: "0 0 4px",
              }}
            >
              PRINCIPAL&apos;S REMARK
            </h3>
            <p style={{ fontSize: "9.5px", fontStyle: "italic", fontWeight: 800, color: C.ink, lineHeight: 1.35, margin: 0 }}>
              &quot;{data.principalRemark || "No remark provided."}&quot;
            </p>
          </div>
        </div>

        {/* ── Footer motto — only when the school has set one ─────── */}
        {data.school.motto ? (
          <div
            style={{
              flexShrink: 0,
              textAlign: "center",
              borderTop: `2px solid ${C.primary}`,
              paddingTop: "4px",
            }}
          >
            <span style={{ fontSize: "11px", fontWeight: 900, fontStyle: "italic", color: C.primary, letterSpacing: "4px" }}>
              {data.school.motto.toUpperCase()}
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
