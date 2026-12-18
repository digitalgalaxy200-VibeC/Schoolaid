import type { Progress } from "@/lib/report-card-progress";

/**
 * How much of a class's report card is filled in. Shown on the class list and
 * on the class review page, from the same server calculation.
 */
export function ProgressMeter({
  progress,
  unit,
  className = "",
}: {
  progress: Progress | null | undefined;
  /** What is being counted, plural: "scores" or "indicators". */
  unit: string;
  className?: string;
}) {
  if (!progress || progress.percent === null) {
    return (
      <p className={`text-caption text-text-muted ${className}`}>
        Nothing to fill in yet — this class has no students or no {unit === "indicators" ? "indicators" : "subjects"} set up.
      </p>
    );
  }

  const { percent, filled, expected } = progress;
  const tone = percent >= 100 ? "bg-success" : percent > 0 ? "bg-primary" : "bg-border";

  return (
    <div className={className}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-caption text-text-secondary">
          <span className="font-semibold text-text-primary tabular-nums">{percent}%</span> filled in
        </p>
        <p className="text-caption text-text-muted tabular-nums">
          {filled.toLocaleString()} of {expected.toLocaleString()} {unit}
        </p>
      </div>
      <div
        className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-bg"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-label={`${percent}% filled in`}
      >
        <div className={`h-full rounded-full ${tone}`} style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}
