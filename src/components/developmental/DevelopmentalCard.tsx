"use client";

import React from "react";
import type { CardRow } from "@/lib/developmental/types";

/**
 * The developmental report card — one A4 page, always.
 *
 * This is deliberately a SIBLING of `ReportCardUI`, not a branch inside it: the
 * academic card is frozen and must not move when this one changes. They share the
 * page geometry (210 × 296 mm), the margins and the palette, so a school that
 * prints both sees one visual identity.
 *
 * The table holds at most 12 statements (enforced in the API and the database), so
 * the card never needs a second page. Heading rows are compact bands, statements
 * are numbered continuously, and the chosen rating prints as a tick.
 */

const A4 = { width: "210mm", height: "296mm", padding: "6mm 8mm" };

const C = {
  primary: "#2748A9",
  accent: "#E78C20",
  ink: "#1A1A1A",
  rule: "#E1E4EA",
  band: "#F6F7F9",
  green: "#2E7D32",
  amber: "#F9A825",
  white: "#FFFFFF",
};

export type DevelopmentalCardData = {
  school: {
    name: string;
    logo_url?: string | null;
    motto?: string | null;
    address?: string | null;
    phone?: string | null;
  };
  student: {
    name: string;
    class_name: string;
    term: string;
    session: string;
    photo_url?: string | null;
  };
  attendance: { daysOpened: number | null; daysPresent: number | null; daysAbsent: number | null };
  vacation: string | null;
  resumption: string | null;
  teacherRemark: string | null;
  principalRemark: string | null;
  templateName: string;
  ratings: string[];
  rows: CardRow[];
};

export function DevelopmentalCard({ data }: { data: DevelopmentalCardData }) {
  const statements = data.rows.filter((r) => r.kind === "statement").length;
  // Row height shrinks as the table fills, so twelve statements still fit one page.
  const rowHeight = statements > 9 ? "14px" : statements > 6 ? "17px" : "20px";

  return (
    <div
      className="dev-card"
      style={{
        ...A4,
        boxSizing: "border-box",
        background: C.white,
        color: C.ink,
        fontFamily: "'Inter', 'Sora', sans-serif",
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

      {/* Header */}
      <div style={{ display: "flex", alignItems: "center", gap: 12, paddingBottom: 6 }}>
        <div
          style={{
            width: 58,
            height: 58,
            borderRadius: "50%",
            border: `2px solid ${C.green}`,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            overflow: "hidden",
            flexShrink: 0,
          }}
        >
          {data.school.logo_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={data.school.logo_url}
              alt=""
              style={{ width: "100%", height: "100%", objectFit: "contain" }}
            />
          ) : null}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 17, fontWeight: 900, color: C.primary, textTransform: "uppercase" }}>
            {data.school.name}
          </div>
          {data.school.address ? (
            <div style={{ fontSize: 8, fontWeight: 600, color: "#444" }}>{data.school.address}</div>
          ) : null}
          {data.school.phone ? (
            <div style={{ fontSize: 8, fontWeight: 600, color: "#444" }}>{data.school.phone}</div>
          ) : null}
        </div>
        <div style={{ textAlign: "right" }}>
          <div
            style={{
              background: C.primary,
              color: C.white,
              padding: "4px 12px",
              borderRadius: 20,
              fontSize: 9,
              fontWeight: 800,
              letterSpacing: 1,
              textTransform: "uppercase",
            }}
          >
            Developmental Report
          </div>
          <div style={{ fontSize: 8, fontWeight: 700, marginTop: 4 }}>
            {data.student.term.toUpperCase()} · {data.student.session}
          </div>
        </div>
      </div>

      {/* Student strip */}
      <div
        style={{
          display: "flex",
          gap: 16,
          background: C.band,
          border: `1px solid ${C.rule}`,
          borderRadius: 8,
          padding: "7px 12px",
          fontSize: 9,
          fontWeight: 700,
        }}
      >
        <span style={{ flex: 2 }}>
          NAME: <span style={{ fontWeight: 900 }}>{data.student.name.toUpperCase()}</span>
        </span>
        <span style={{ flex: 1 }}>
          CLASS: <span style={{ fontWeight: 900 }}>{data.student.class_name.toUpperCase()}</span>
        </span>
        <span style={{ flex: 1 }}>
          TEMPLATE: <span style={{ fontWeight: 900 }}>{data.templateName}</span>
        </span>
      </div>

      {/* Assessment table */}
      <table
        style={{
          width: "100%",
          borderCollapse: "collapse",
          marginTop: 8,
          fontSize: 8.5,
          tableLayout: "fixed",
        }}
      >
        <thead>
          <tr style={{ background: C.primary, color: C.white }}>
            <th style={{ width: "6%", padding: "5px 4px", textAlign: "center", fontWeight: 800 }}>#</th>
            <th style={{ padding: "5px 8px", textAlign: "left", fontWeight: 800 }}>
              DEVELOPMENTAL ASSESSMENT
            </th>
            {data.ratings.map((label) => (
              <th
                key={label}
                style={{ width: "14%", padding: "5px 2px", textAlign: "center", fontWeight: 800, fontSize: 7.5 }}
              >
                {label.toUpperCase()}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.rows.map((row, index) => {
            if (row.kind === "category") {
              return (
                <tr key={`h-${index}`} style={{ background: C.band }}>
                  <td
                    colSpan={2 + data.ratings.length}
                    style={{
                      padding: "3px 8px",
                      fontSize: 8,
                      fontWeight: 900,
                      color: C.primary,
                      textTransform: "uppercase",
                      letterSpacing: 0.5,
                      borderBottom: `1px solid ${C.rule}`,
                    }}
                  >
                    {row.heading}
                  </td>
                </tr>
              );
            }
            return (
              <tr key={`s-${row.number}`} style={{ borderBottom: `1px solid ${C.rule}` }}>
                <td style={{ padding: `0 4px`, height: rowHeight, textAlign: "center", fontWeight: 800 }}>
                  {row.number}
                </td>
                <td style={{ padding: `0 8px`, height: rowHeight, fontWeight: 700 }}>{row.text}</td>
                {data.ratings.map((label, column) => (
                  <td
                    key={`${row.number}-${label}`}
                    style={{
                      height: rowHeight,
                      textAlign: "center",
                      fontWeight: 900,
                      color: C.primary,
                      fontSize: 10,
                    }}
                  >
                    {row.ratingIndex === column ? "✓" : ""}
                  </td>
                ))}
              </tr>
            );
          })}

          {/* Pad to 12 rows so every card has the same height, like the academic table. */}
          {Array.from({ length: Math.max(0, 12 - data.rows.filter((r) => r.kind === "statement").length) }).map(
            (_, i) => (
              <tr key={`pad-${i}`} style={{ borderBottom: `1px solid ${C.rule}` }}>
                <td colSpan={2 + data.ratings.length} style={{ height: rowHeight }} />
              </tr>
            ),
          )}
        </tbody>
      </table>

      {/* Numbers strip */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: 8, marginTop: 8 }}>
        <div style={{ background: C.band, border: `1px solid ${C.primary}`, borderRadius: 6, padding: "5px 8px" }}>
          <div style={{ fontSize: 6.5, fontWeight: 800, color: C.primary }}>DAYS OPENED</div>
          <div style={{ fontSize: 12, fontWeight: 900, color: C.primary }}>
            {data.attendance.daysOpened ?? "—"}
          </div>
        </div>
        <div style={{ background: C.band, border: `1px solid ${C.green}`, borderRadius: 6, padding: "5px 8px" }}>
          <div style={{ fontSize: 6.5, fontWeight: 800, color: C.green }}>DAYS PRESENT</div>
          <div style={{ fontSize: 12, fontWeight: 900, color: C.green }}>
            {data.attendance.daysPresent ?? "—"}
          </div>
        </div>
        <div style={{ background: "#FFFDF5", border: `1px solid ${C.amber}`, borderRadius: 6, padding: "5px 8px" }}>
          <div style={{ fontSize: 6.5, fontWeight: 800, color: C.amber }}>VACATION</div>
          <div style={{ fontSize: 9, fontWeight: 800 }}>{data.vacation ?? "—"}</div>
        </div>
        <div style={{ background: "#F5FDF7", border: `1px solid ${C.green}`, borderRadius: 6, padding: "5px 8px" }}>
          <div style={{ fontSize: 6.5, fontWeight: 800, color: C.green }}>NEXT TERM BEGINS</div>
          <div style={{ fontSize: 9, fontWeight: 800 }}>{data.resumption ?? "—"}</div>
        </div>
      </div>

      {/* Remarks */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, marginTop: 8 }}>
        <div style={{ borderLeft: `3px solid ${C.accent}`, paddingLeft: 8 }}>
          <div style={{ fontSize: 7, fontWeight: 800, color: C.accent, textTransform: "uppercase" }}>
            Class Teacher&apos;s Remark
          </div>
          <div style={{ fontSize: 8, fontStyle: "italic", fontWeight: 700, lineHeight: 1.35 }}>
            {data.teacherRemark || " "}
          </div>
        </div>
        <div style={{ borderLeft: `3px solid ${C.primary}`, paddingLeft: 8 }}>
          <div style={{ fontSize: 7, fontWeight: 800, color: C.primary, textTransform: "uppercase" }}>
            Principal&apos;s Remark
          </div>
          <div style={{ fontSize: 8, fontStyle: "italic", fontWeight: 700, lineHeight: 1.35 }}>
            {data.principalRemark || " "}
          </div>
        </div>
      </div>

      {/* Footer */}
      <div
        style={{
          marginTop: 10,
          borderTop: `2px solid ${C.primary}`,
          paddingTop: 4,
          textAlign: "center",
          fontSize: 9,
          fontWeight: 900,
          fontStyle: "italic",
          color: C.primary,
          letterSpacing: 4,
        }}
      >
        {data.school.motto ? data.school.motto.toUpperCase() : "R A I S I N G  G L O B A L  L E A D E R S"}
      </div>
    </div>
  );
}
