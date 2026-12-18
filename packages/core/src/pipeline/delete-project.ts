import { DatabaseSync } from "node:sqlite";
import { existsSync, lstatSync, realpathSync, rmSync } from "node:fs";
import { dirname, join, relative, resolve, isAbsolute } from "node:path";
import { clipFolder, type Config } from "../config.ts";
import { fileFingerprint } from "./pipeline.ts";

type Project = { id: string; title: string; source_path: string };
const contains = (folder: string, file: string) => {
  const rel = relative(folder, file);
  return rel !== ".." && !/^\.\.[\\/]/.test(rel) && !isAbsolute(rel);
};

function ownedFolder(root: string, path: string) {
  if (dirname(resolve(path)) !== resolve(root)) throw new Error("Unexpected project directory.");
  if (!existsSync(path)) return;
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.isSymbolicLink() || dirname(realpathSync(path)) !== realpathSync(root))
    throw new Error("Cannot remove a linked project folder.");
}

/** A separate SQLite connection holds the write lock until files and related rows are gone.
 * Never use a source path, upload name, or arbitrary render path as a deletion target. */
export function deleteProject(cfg: Config, id: string): boolean {
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)) return false;
  const db = new DatabaseSync(cfg.dbPath);
  try {
    db.exec("PRAGMA busy_timeout=5000; BEGIN IMMEDIATE");
    const projects = db.prepare("SELECT id,title,source_path FROM projects").all() as Project[];
    const project = projects.find((p) => p.id === id);
    if (!project) return false;
    if (db.prepare("SELECT 1 FROM jobs WHERE project_id=? AND status='running'").get(id))
      throw new Error("Wait for the running task to finish, then delete this project.");
    const work = join(cfg.projectsDir, id);
    const exports = clipFolder(cfg, project);
    const others = projects.filter((p) => p.id !== id);
    ownedFolder(cfg.projectsDir, work);
    ownedFolder(cfg.clipsDir, exports);
    if (others.some((p) => relative(clipFolder(cfg, p), exports) === "" ||
      (p.source_path && (contains(work, p.source_path) || contains(exports, p.source_path))))) {
      throw new Error("Another project uses files in this project’s folders. Remove that dependency first.");
    }
    // Older projects predate cache ownership. Their transcript and translation use a file fingerprint prefix.
    const fingerprint = (p: Project) => {
      try { return p.source_path ? fileFingerprint(p.source_path) : undefined; } catch { return undefined; }
    };
    const hashes = (p: Project) => {
      const rows = db.prepare("SELECT fingerprint FROM project_sources WHERE project_id=?").all(p.id);
      return rows.length ? rows.map((r) => String(r.fingerprint)) : [fingerprint(p)];
    };
    const owned = hashes(project).filter((h): h is string => !!h && /^[a-f0-9]{64}$/.test(h));
    if (owned.length) {
      const shared = new Set(others.flatMap(hashes));
      for (const hash of owned) if (!shared.has(hash))
        db.prepare("DELETE FROM transcripts WHERE cache_key LIKE ?").run(hash + ":%");
    }
    db.prepare(`DELETE FROM jev_cache WHERE key IN
      (SELECT key FROM project_scores WHERE project_id=? EXCEPT SELECT key FROM project_scores WHERE project_id<>?)`).run(id, id);
    for (const table of ["project_sources", "project_scores", "feedback", "renders", "clips", "jobs"])
      db.prepare("DELETE FROM " + table + " WHERE project_id=?").run(id);
    db.prepare("DELETE FROM projects WHERE id=?").run(id);
    // On an OS lock the transaction rolls back, leaving an entry the user can retry.
    for (const folder of [exports, work]) rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
    db.exec("COMMIT");
    return true;
  } finally {
    db.close();
  }
}
