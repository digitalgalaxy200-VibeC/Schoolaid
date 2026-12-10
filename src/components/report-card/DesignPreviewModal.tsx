"use client";

import { useRef, useState } from "react";
import { Button, Modal } from "@/components/ui";
import { ReportCardUI } from "@/components/report-card/ReportCardUI";
import { DevelopmentalCard } from "@/components/developmental/DevelopmentalCard";
import {
  ACADEMIC_PREVIEW,
  developmentalPreviewData,
} from "@/components/report-card/preview-data";
import type { ReportCardDesign } from "@/lib/types/report-card";
import type { CardRow, DevelopmentalCardTheme } from "@/lib/developmental/types";

/**
 * Full-size design preview with a PDF download.
 *
 * The card is rendered at its real A4 size, so the PDF matches what a school will
 * print. The data is sample data and the banner says so: a Super Admin is looking
 * at a LAYOUT, not at a child's report.
 */

type Props = {
  open: boolean;
  onClose: () => void;
  kind: "academic" | "developmental";
  name: string;
  design?: ReportCardDesign | null;
  ratings?: string[];
  /** The actual rows to print, when a caller has them. */
  rows?: CardRow[];
  /** Which developmental card design to preview. */
  theme?: DevelopmentalCardTheme;
};

export function DesignPreviewModal({ open, onClose, kind, name, design, ratings, rows, theme }: Props) {
  const cardRef = useRef<HTMLDivElement>(null);
  const [downloading, setDownloading] = useState(false);

  const handleDownload = async () => {
    if (!cardRef.current) return;
    setDownloading(true);
    const safety = setTimeout(() => setDownloading(false), 30000);
    try {
      const html2pdfModule = await import("html2pdf.js");
      const html2pdf = html2pdfModule.default || html2pdfModule;
      await html2pdf()
        .set({
          margin: 0,
          filename: `${(name || "design").replace(/\s+/g, "_")}_preview.pdf`,
          image: { type: "jpeg" as const, quality: 0.98 },
          html2canvas: { scale: 2, useCORS: true, backgroundColor: "#ffffff" },
          jsPDF: { unit: "mm", format: "a4", orientation: "portrait" as const },
        })
        .from(cardRef.current)
        .save();
    } catch (error) {
      console.error("Preview PDF failed:", error);
    }
    clearTimeout(safety);
    setDownloading(false);
  };

  return (
    <Modal
      isOpen={open}
      onClose={onClose}
      title={`Preview — ${name}`}
      size="xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button onClick={handleDownload} loading={downloading}>
            Download PDF
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="rounded-lg border border-border bg-bg px-3 py-2 text-caption text-text-muted">
          Sample data for preview only. Real cards use the student&apos;s own records.
        </p>
        <div className="overflow-x-auto bg-gray-100 p-3 flex justify-center">
          <div ref={cardRef}>
            {kind === "academic" ? (
              <ReportCardUI data={{ ...ACADEMIC_PREVIEW, design: design ?? null }} />
            ) : (
              <DevelopmentalCard data={developmentalPreviewData(name, ratings ?? [], rows, theme)} />
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
