"use client";

import { useMemo, useState } from "react";
import { Button, Modal } from "@/components/ui";
import { groupCbtHelp, searchCbtHelp } from "@/lib/cbt/help";

/**
 * The CBT Help Centre, opened from the same button on every CBT screen.
 *
 * WHAT IT IS NOT: an assistant. It searches a fixed file of sentences and shows
 * the ones that match. A teacher looking for "push" finds Send to Marks; nothing
 * here can invent a step, name a button that does not exist, or claim a score was
 * sent when it was not.
 *
 * The content lives in `lib/cbt/help.ts` so all four screens show identical text,
 * grouped under the same four headings.
 */
export function CbtHelpCentre({ className = "" }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const results = useMemo(() => searchCbtHelp(query), [query]);
  const groups = useMemo(() => groupCbtHelp(results), [results]);
  const total = useMemo(() => searchCbtHelp("").length, []);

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
        Help Centre
      </Button>

      <Modal isOpen={open} onClose={close} title="CBT Help Centre" size="lg">
        <div className="space-y-4">
          <div>
            <p className="text-body text-text-secondary">
              Find answers to common questions, learn how to use the CBT system, and resolve common
              issues.
            </p>
            <label htmlFor="cbt-help-search" className="sr-only">
              Search the CBT Help Centre
            </label>
            <input
              id="cbt-help-search"
              type="search"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search — try “publish”, “correct”, “attempt”"
              className="w-full mt-3 px-3 py-2.5 min-h-[44px] border border-border rounded-lg text-body bg-surface focus:outline-none focus:border-primary transition-colors"
            />
            <p className="text-caption text-text-muted mt-1.5" aria-live="polite">
              {query.trim()
                ? `${results.length} of ${total} entries match`
                : `${total} entries — type a word to narrow them`}
            </p>
          </div>

          {groups.length === 0 ? (
            <p className="text-body text-text-secondary">
              Nothing matched “{query.trim()}”. Try <b>publish</b>, <b>correct</b>, <b>send</b>,{" "}
              <b>attempt</b> or <b>history</b>.
            </p>
          ) : (
            <div className="space-y-5">
              {groups.map((group) => (
                <section key={group.category} aria-label={group.category}>
                  <h3 className="text-caption font-bold uppercase tracking-wide text-text-muted">
                    {group.category}
                  </h3>
                  <ol className="mt-2 space-y-2">
                    {group.entries.map((entry) => {
                      const number = results.indexOf(entry) + 1;
                      return (
                        <li key={entry.id}>
                          <details
                            open
                            className="group rounded-lg border border-border bg-surface"
                          >
                            <summary className="flex cursor-pointer list-none items-start gap-2 px-3 py-2.5 min-h-[44px] [&::-webkit-details-marker]:hidden">
                              <span className="text-text-muted">{number}.</span>
                              <span className="text-body font-semibold text-text-primary">
                                {entry.title}
                              </span>
                              <svg
                                viewBox="0 0 20 20"
                                className="ml-auto mt-1 h-4 w-4 shrink-0 text-text-muted transition-transform group-open:rotate-180"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth={1.75}
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                aria-hidden="true"
                              >
                                <path d="M5 8l5 5 5-5" />
                              </svg>
                            </summary>
                            <ul className="space-y-1 px-3 pb-3 pl-8">
                              {entry.body.map((line) => (
                                <li
                                  key={line}
                                  className="relative pl-4 text-small leading-relaxed text-text-secondary before:absolute before:left-1 before:content-['·'] before:text-text-muted"
                                >
                                  {line}
                                </li>
                              ))}
                            </ul>
                          </details>
                        </li>
                      );
                    })}
                  </ol>
                </section>
              ))}
            </div>
          )}
        </div>
      </Modal>
    </>
  );
}
