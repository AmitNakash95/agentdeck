import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  planImport,
  readBackup,
  writeBackup,
  type Backup,
} from "../shared/lessons";
import type {
  BackupStatus,
  ImportPreview,
  ImportReview,
  Learning,
  Settings,
} from "../shared/types";
import type { Teams } from "./team/registry";

const MAX_FILE = 50 * 1024 * 1024;
const PREFIX = "agentdeck-lessons-";
const DAY = 24 * 60 * 60 * 1000;

/** Every lesson of every team you are in, newest file format. Teams that cannot be reached use their last copy. */
export async function collect(teams: Teams): Promise<Backup> {
  const all = await Promise.all(
    teams
      .all()
      .map(async (t) => ({
        id: t.id,
        name: t.name,
        lessons: await t.allLearnings().catch(() => []),
      })),
  );
  return { exportedAt: new Date().toISOString(), teams: all };
}

export const count = (b: Backup) =>
  b.teams.reduce((n, t) => n + t.lessons.length, 0);

export function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

export function readBackupFile(file: string): Backup {
  if (statSync(file).size > MAX_FILE)
    throw new Error("This file is too large to be a lessons backup.");
  return readBackup(readFileSync(file, "utf8"));
}

export function preview(file: string): ImportPreview {
  const b = readBackupFile(file);
  return {
    file,
    exportedAt: b.exportedAt,
    teams: b.teams.map((t) => ({
      id: t.id,
      name: t.name,
      count: t.lessons.length,
    })),
  };
}

/** mapping: backup team id → your team id ('' or missing: skip that team). */
export async function review(
  teams: Teams,
  file: string,
  mapping: Record<string, string>,
): Promise<ImportReview[]> {
  const b = readBackupFile(file);
  const out: ImportReview[] = [];
  for (const src of b.teams) {
    const to = mapping[src.id];
    if (!to || !teams.has(to)) continue;
    const team = teams.get(to);
    const plan = planImport(await team.allLearnings(), src.lessons);
    out.push({
      from: src.id,
      to,
      toName: team.name,
      added: plan.added.length,
      unchanged: plan.unchanged,
      conflicts: plan.conflicts.map((c) => ({
        id: c.backup.id,
        repo: c.backup.repo,
        current: c.current,
        backup: c.backup,
      })),
      canReplace: await team.canReplace(),
    });
  }
  return out;
}

export async function apply(
  teams: Teams,
  file: string,
  mapping: Record<string, string>,
  choices: Record<string, "keep" | "replace" | "both">,
): Promise<{ added: number; replaced: number; kept: number }> {
  const b = readBackupFile(file);
  const result = { added: 0, replaced: 0, kept: 0 };
  for (const src of b.teams) {
    const to = mapping[src.id];
    if (!to || !teams.has(to)) continue;
    const team = teams.get(to);
    const plan = planImport(await team.allLearnings(), src.lessons);
    const replaceOk = await team.canReplace();
    const fresh: Learning[] = [...plan.added];
    const replace: Learning[] = [];
    for (const c of plan.conflicts) {
      const choice = choices[c.backup.id] ?? "keep";
      if (choice === "replace" && replaceOk) replace.push(c.backup);
      else if (choice === "both") fresh.push({ ...c.backup, id: randomUUID() });
      else result.kept++;
    }
    await team.restore(fresh, false);
    await team.restore(replace, true);
    result.added += fresh.length;
    result.replaced += replace.length;
  }
  return result;
}

/**
 * Scheduled backups: a dated file in the folder, the newest `keep` kept. Called often (startup, every hour); writes
 * only when the last backup is older than the schedule.
 */
export class BackupScheduler {
  private status: BackupStatus;
  private running = false;

  constructor(
    private teams: Teams,
    private stateFile: string,
    private defaultDir: string,
  ) {
    let saved: Partial<BackupStatus> = {};
    try {
      saved = JSON.parse(
        readFileSync(stateFile, "utf8"),
      ) as Partial<BackupStatus>;
    } catch {
      /* first run */
    }
    this.status = {
      dir: defaultDir,
      lastAt: saved.lastAt ?? null,
      lastFile: saved.lastFile ?? null,
      lastError: saved.lastError ?? null,
    };
  }

  current(settings: Settings): BackupStatus {
    return { ...this.status, dir: settings.backupDir || this.defaultDir };
  }

  due(settings: Settings, now = Date.now()): boolean {
    if (settings.backupSchedule === "off") return false;
    const every = settings.backupSchedule === "daily" ? DAY : 7 * DAY;
    return (
      !this.status.lastAt ||
      now - Date.parse(this.status.lastAt) >= every - 5 * 60 * 1000
    );
  }

  async tick(settings: Settings): Promise<void> {
    if (this.due(settings)) await this.run(settings);
  }

  async run(settings: Settings): Promise<BackupStatus> {
    if (this.running) return this.current(settings);
    this.running = true;
    const dir = settings.backupDir || this.defaultDir;
    try {
      mkdirSync(dir, { recursive: true });
      const b = await collect(this.teams);
      const file = join(dir, `${PREFIX}${stamp()}.md`);
      writeFileSync(file, writeBackup(b));
      prune(dir, settings.backupKeep);
      this.status = {
        dir,
        lastAt: new Date().toISOString(),
        lastFile: file,
        lastError: null,
      };
    } catch (e) {
      this.status = {
        ...this.status,
        dir,
        lastError: e instanceof Error ? e.message : String(e),
      };
    } finally {
      this.running = false;
      writeFileSync(this.stateFile, JSON.stringify(this.status, null, 2));
    }
    return this.current(settings);
  }
}

/** Deletes the oldest scheduled backups beyond `keep`. Only files this app named; anything else in the folder stays. */
export function prune(dir: string, keep: number): void {
  if (!existsSync(dir)) return;
  const ours = readdirSync(dir)
    .filter((f) => f.startsWith(PREFIX) && f.endsWith(".md"))
    .sort();
  for (const f of ours.slice(0, Math.max(0, ours.length - keep)))
    unlinkSync(join(dir, f));
}
