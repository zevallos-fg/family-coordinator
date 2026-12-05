"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { readImportCounts, readRouteError, type ImportCounts } from "@/lib/finance/ui";
import { Card, FormError, Section, inputClass, labelClass, primaryButton } from "./parts";

type Outcome = { fileName: string; counts: ImportCounts | null };

/**
 * Import: a Rocket Money export or a BofA checking statement, for history and
 * for accounts Teller can't reach. Shows the counts the server returns, in
 * full, including how many landed in Needs review.
 */
export function ImportSection() {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const file = fileRef.current?.files?.[0];
    if (!file) {
      setError("Choose a CSV file first.");
      return;
    }
    setPending(true);
    setError(null);
    setOutcome(null);
    const formData = new FormData(e.currentTarget);
    try {
      const res = await fetch("/api/finance/import", { method: "POST", body: formData });
      const body: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        setError(readRouteError(body, res.status, `Couldn't import ${file.name}.`));
        return;
      }
      setOutcome({ fileName: file.name, counts: readImportCounts(body) });
      if (fileRef.current) fileRef.current.value = "";
      startTransition(() => router.refresh());
    } catch {
      setError(`Couldn't reach the server to import ${file.name}. Check the connection and try again.`);
    } finally {
      setPending(false);
    }
  }

  return (
    <Section title="Import" testId="finance-import">
      <Card className="px-4 py-4">
        <form onSubmit={onSubmit} className="space-y-3" encType="multipart/form-data">
          <p className="text-xs text-stone-500">
            Upload a Rocket Money export or a Bank of America checking statement (CSV). Rows already here are skipped.
          </p>
          <div>
            <label className={labelClass} htmlFor="finance-import-file">
              CSV file
            </label>
            <input
              id="finance-import-file"
              ref={fileRef}
              type="file"
              name="file"
              accept=".csv,text/csv"
              required
              className="block w-full text-sm text-stone-600 file:mr-3 file:rounded-full file:border-0 file:bg-stone-100 file:px-3 file:py-1.5 file:text-xs file:text-stone-700"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>Kind of file</label>
              <select name="source" defaultValue="" className={inputClass}>
                <option value="">Work it out</option>
                <option value="rocket_money">Rocket Money</option>
                <option value="bofa_statement">BofA statement</option>
              </select>
            </div>
            <div>
              <label className={labelClass}>Whose account</label>
              <select name="ownerLabel" defaultValue="" className={inputClass}>
                <option value="">From the file</option>
                <option value="Fernando">Fernando</option>
                <option value="Yenny">Yenny</option>
              </select>
            </div>
          </div>
          <FormError message={error} />
          <div className="flex justify-end">
            <button type="submit" disabled={pending} className={primaryButton} data-testid="finance-import-submit">
              {pending ? "Importing…" : "Import"}
            </button>
          </div>
        </form>

        {outcome && (
          <div className="mt-3 rounded-xl bg-stone-100 px-3 py-2 text-sm" role="status" data-testid="finance-import-result">
            {outcome.counts ? (
              <>
                <p className="text-stone-800">Imported {outcome.fileName}.</p>
                <p className="mt-0.5 text-xs text-stone-600">
                  {outcome.counts.added} added · {outcome.counts.duplicates} duplicate{outcome.counts.duplicates === 1 ? "" : "s"} skipped ·{" "}
                  {outcome.counts.needsReview} need{outcome.counts.needsReview === 1 ? "s" : ""} review
                </p>
              </>
            ) : (
              <p className="text-xs text-stone-600">
                {outcome.fileName} was accepted, but the server&apos;s reply didn&apos;t include the counts, so how many rows were added isn&apos;t known. Check Needs review below.
              </p>
            )}
          </div>
        )}
      </Card>
    </Section>
  );
}
