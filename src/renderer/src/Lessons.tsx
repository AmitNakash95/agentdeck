import { useEffect, useState } from "react";
import type {
  BackupStatus,
  ImportPreview,
  ImportReview,
  Settings,
  TeamSummary,
} from "../../shared/types";

type Choice = "keep" | "replace" | "both";

const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "never";
const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

/** Settings → Lessons: export, import, scheduled backups. */
export function LessonsSection({
  settings,
  set,
  onImport,
}: {
  settings: Settings;
  set: (p: Partial<Settings>) => void;
  onImport: (p: ImportPreview) => void;
}) {
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(
    () => void window.api.backupStatus().then(setStatus),
    [settings.backupDir, settings.backupSchedule],
  );

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setNote("");
    try {
      await fn();
    } catch (e) {
      setNote(
        e instanceof Error
          ? e.message.replace(
              /^Error invoking remote method '[^']+': (Error: )?/,
              "",
            )
          : String(e),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="s-lessons">
      <h3 id="s-lessons">Lessons</h3>
      <div className="setting">
        <span className="setting-text">
          <span className="setting-label">Backup</span>
          <span className="setting-hint">
            Every lesson from every team in one Markdown file. People and AI
            agents can read it as is; AgentDeck can import it later.
          </span>
        </span>
        <span className="row">
          <button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const r = await window.api.exportLessons();
                if (r)
                  setNote(`Saved ${plural(r.lessons, "lesson")} to ${r.file}`);
              })
            }
          >
            Export…
          </button>
          <button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const p = await window.api.openBackup();
                if (p) onImport(p);
              })
            }
          >
            Import…
          </button>
        </span>
      </div>
      {note && (
        <p className="setting-hint section-hint" role="status">
          {note}
        </p>
      )}
      <div className="setting">
        <span className="setting-text">
          <span className="setting-label">Automatic backups</span>
          <span className="setting-hint">
            {settings.backupSchedule === "off"
              ? "Off. Turn on to keep dated copies in a folder you choose, such as one that syncs to the cloud."
              : `Keeps the newest ${settings.backupKeep}. Last: ${when(status?.lastAt ?? null)}.`}
            {status?.lastError && (
              <span className="error-text">
                {" "}
                Last attempt failed: {status.lastError}
              </span>
            )}
          </span>
        </span>
        <div className="tabs" role="radiogroup" aria-label="Automatic backups">
          {(["off", "daily", "weekly"] as const).map((v) => (
            <button
              key={v}
              role="radio"
              aria-checked={settings.backupSchedule === v}
              className={settings.backupSchedule === v ? "on" : ""}
              onClick={() => set({ backupSchedule: v })}
            >
              {v === "off" ? "Off" : v === "daily" ? "Daily" : "Weekly"}
            </button>
          ))}
        </div>
      </div>
      {settings.backupSchedule !== "off" && (
        <div className="setting">
          <span className="setting-text">
            <span className="setting-label">Folder</span>
            <span className="setting-hint path">{status?.dir ?? "…"}</span>
          </span>
          <span className="row">
            <button
              disabled={busy}
              onClick={() =>
                void window.api
                  .chooseBackupDir()
                  .then(() => window.api.backupStatus().then(setStatus))
              }
            >
              Change…
            </button>
            <button
              disabled={busy}
              onClick={() =>
                void run(async () => setStatus(await window.api.backupNow()))
              }
            >
              Back up now
            </button>
          </span>
        </div>
      )}
    </section>
  );
}

/** Import: choose where each team in the file goes, then decide every conflict. Nothing is written before Import. */
export function ImportFlow({
  preview,
  onDone,
}: {
  preview: ImportPreview;
  onDone: () => void;
}) {
  const [teams, setTeams] = useState<TeamSummary[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [reviews, setReviews] = useState<ImportReview[] | null>(null);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState("");

  useEffect(() => {
    void window.api.teams().then((v) => {
      setTeams(v.teams);
      // Same team id (this computer), else same name, else Personal.
      const m: Record<string, string> = {};
      for (const t of preview.teams)
        m[t.id] =
          (
            v.teams.find((x) => x.id === t.id) ??
            v.teams.find((x) => x.name === t.name) ??
            v.teams[0]
          )?.id ?? "";
      setMapping(m);
    });
  }, [preview]);

  const guard = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message.replace(
              /^Error invoking remote method '[^']+': (Error: )?/,
              "",
            )
          : String(e),
      );
    } finally {
      setBusy(false);
    }
  };

  const conflicts =
    reviews?.flatMap((r) =>
      r.conflicts.map((c) => ({
        ...c,
        canReplace: r.canReplace,
        toName: r.toName,
      })),
    ) ?? [];
  const setAll = (c: Choice) =>
    setChoices(
      Object.fromEntries(
        conflicts.map((x) => [
          x.id,
          c === "replace" && !x.canReplace ? "keep" : c,
        ]),
      ),
    );

  if (result) {
    return (
      <>
        <h2>Lessons imported</h2>
        <p>{result}</p>
        <div className="row end">
          <button className="primary" autoFocus onClick={onDone}>
            Done
          </button>
        </div>
      </>
    );
  }

  if (!reviews) {
    return (
      <>
        <h2>Import lessons</h2>
        <p className="muted">
          {preview.file.split(/[\\/]/).pop()} · exported{" "}
          {when(preview.exportedAt || null)}
        </p>
        <p>
          Choose where each team's lessons go. Nothing changes until you confirm
          on the next step.
        </p>
        <div className="import-map">
          {preview.teams.map((t) => (
            <label key={t.id} className="setting">
              <span className="setting-text">
                <span className="setting-label">{t.name}</span>
                <span className="setting-hint">
                  {plural(t.count, "lesson")} in the backup
                </span>
              </span>
              <select
                value={mapping[t.id] ?? ""}
                onChange={(e) =>
                  setMapping({ ...mapping, [t.id]: e.target.value })
                }
              >
                <option value="">Skip</option>
                {teams.map((x) => (
                  <option key={x.id} value={x.id}>
                    Into {x.name}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
        {error && <div className="error">{error}</div>}
        <div className="row end">
          <button onClick={onDone}>Cancel</button>
          <button
            className="primary"
            disabled={busy || !Object.values(mapping).some(Boolean)}
            onClick={() =>
              void guard(async () => {
                const r = await window.api.reviewImport(preview.file, mapping);
                setReviews(r);
                setChoices(
                  Object.fromEntries(
                    r.flatMap((x) =>
                      x.conflicts.map((c) => [c.id, "keep" as Choice]),
                    ),
                  ),
                );
              })
            }
          >
            {busy ? "Comparing…" : "Next"}
          </button>
        </div>
      </>
    );
  }

  const added = reviews.reduce((n, r) => n + r.added, 0);
  const unchanged = reviews.reduce((n, r) => n + r.unchanged, 0);
  return (
    <>
      <h2>Import lessons</h2>
      <ul className="import-summary">
        {reviews.map((r) => (
          <li key={r.from + r.to}>
            <strong>{r.toName}</strong>: {plural(r.added, "new lesson")},{" "}
            {r.unchanged} already there
            {r.conflicts.length
              ? `, ${plural(r.conflicts.length, "conflict")}`
              : ""}
          </li>
        ))}
      </ul>
      {conflicts.length > 0 && (
        <>
          <div className="row conflict-head">
            <p>
              {conflicts.length === 1
                ? "One lesson was"
                : `${conflicts.length} lessons were`}{" "}
              changed since this backup. Choose which version to keep.
            </p>
            <span className="row">
              <button onClick={() => setAll("keep")}>Keep all current</button>
              <button onClick={() => setAll("replace")}>
                Use all from backup
              </button>
            </span>
          </div>
          <div className="conflicts">
            {conflicts.map((c) => (
              <fieldset key={c.id} className="conflict">
                <legend>
                  {c.repo.split("/").pop()} · {c.toName}
                </legend>
                <div className="versions">
                  <div>
                    <span className="muted">
                      Current · {c.current.author},{" "}
                      {c.current.createdAt.slice(0, 10)}
                    </span>
                    <p>{c.current.text}</p>
                  </div>
                  <div>
                    <span className="muted">
                      Backup · {c.backup.author},{" "}
                      {c.backup.createdAt.slice(0, 10)}
                    </span>
                    <p>{c.backup.text}</p>
                  </div>
                </div>
                <div
                  className="tabs"
                  role="radiogroup"
                  aria-label="Which version to keep"
                >
                  {(
                    [
                      ["keep", "Keep current"],
                      ["replace", "Use backup"],
                      ["both", "Keep both"],
                    ] as [Choice, string][]
                  ).map(([v, label]) => (
                    <button
                      key={v}
                      role="radio"
                      aria-checked={choices[c.id] === v}
                      className={choices[c.id] === v ? "on" : ""}
                      disabled={v === "replace" && !c.canReplace}
                      title={
                        v === "replace" && !c.canReplace
                          ? "Only the team admin can overwrite a lesson. Keep both instead."
                          : undefined
                      }
                      onClick={() => setChoices({ ...choices, [c.id]: v })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </fieldset>
            ))}
          </div>
        </>
      )}
      {error && <div className="error">{error}</div>}
      <div className="row end">
        <button onClick={() => setReviews(null)}>Back</button>
        <button
          className="primary"
          disabled={
            busy ||
            (added === 0 && !Object.values(choices).some((c) => c !== "keep"))
          }
          onClick={() =>
            void guard(async () => {
              const r = await window.api.applyImport(
                preview.file,
                mapping,
                choices,
              );
              const parts = [`${plural(r.added, "lesson")} added`];
              if (r.replaced) parts.push(`${r.replaced} replaced`);
              if (r.kept) parts.push(`${r.kept} kept as they were`);
              if (unchanged) parts.push(`${unchanged} already there`);
              setResult(
                parts.join(", ") +
                  ". Sessions on these projects pick them up now.",
              );
            })
          }
        >
          {busy ? "Importing…" : "Import"}
        </button>
      </div>
    </>
  );
}
