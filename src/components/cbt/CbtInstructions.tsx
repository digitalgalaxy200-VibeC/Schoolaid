"use client";

import { useMemo, useState } from "react";
import { Button, Modal } from "@/components/ui";
import { searchCbtHelp } from "@/lib/cbt/help";

/**
 * The CBT instructions panel, opened from the same button on every CBT screen.
 *
 * WHAT IT IS NOT: an assistant. It searches a fixed file of sentences and shows
 * the ones that match. A teacher looking for "push" finds Send to Marks; nothing
 * here can invent a step, name a button that does not exist, or claim a score was
 * sent when it was not.
 *
 * The content lives in `lib/cbt/help.ts` so all four screens show identical text.
 */
export function CbtInstructions({ className = "" }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const results = useMemo(() => searchCbtHelp(query), [query]);

  const close = () => {
    setOpen(false);
    setQuery("");
  };

  return (
    <>
      <Button
        variant="secondary"
        onClick={() => setOpen(true)}
        className={`h-11 tablet:h-auto tablet:py-2.5 ${className}`}
      >
        <svg
          viewBox="0 0 24 24"
          className="h-4 w-4 shrink-0"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M9.5 9a2.5 2.5 0 115 .5c0 1.5-2.5 1.75-2.5 3.5" />
          <path d="M12 17h.01" />
        </svg>
        Instructions
      </Button>

      <Modal isOpen={open} onClose={close} title="CBT instructions" size="lg">
        <div className="space-y-4">
          <div>
            <label htmlFor="cbt-help-search" className="sr-only">
              Search the CBT instructions
            </label>
            <input
              id="cbt-help-search"
              type="search"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search — try “publish”, “correct”, “attempt”"
              className="w-full px-3 py-2.5 min-h-[44px] border border-border rounded-lg text-body bg-surface focus:outline-none focus:border-primary transition-colors"
            />
            <p className="text-caption text-text-muted mt-1.5" aria-live="polite">
              {query.trim()
                ? `${results.length} of ${searchCbtHelp("").length} entries match`
                : `${results.length} entries — type a word to narrow them`}
            </p>
          </div>

          {results.length === 0 ? (
            <p className="text-body text-text-secondary">
              Nothing matched “{query.trim()}”. Try <b>publish</b>, <b>correct</b>, <b>send</b>,{" "}
              <b>attempt</b> or <b>history</b>.
            </p>
          ) : (
            <ol className="space-y-3">
              {results.map((entry, index) => (
                <li key={entry.id} className="rounded-lg border border-border bg-surface p-3">
                  <p className="text-body font-semibold text-text-primary">
                    <span className="text-text-muted mr-1.5">{index + 1}.</span>
                    {entry.title}
                  </p>
                  <ul className="mt-1.5 space-y-1">
                    {entry.body.map((line) => (
                      <li
                        key={line}
                        className="text-small text-text-secondary leading-relaxed pl-4 relative before:content-['·'] before:absolute before:left-1 before:text-text-muted"
                      >
                        {line}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ol>
          )}
        </div>
      </Modal>
    </>
  );
}
