import path from "node:path";
import { fileURLToPath } from "node:url";

const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));

export const PROJECT_ROOT = path.resolve(moduleDirectory, "..", "..");
export const FIXTURES_DIR = path.join(PROJECT_ROOT, "fixtures");

export function resolveDataDir(value) {
  if (!value) {
    return path.join(PROJECT_ROOT, ".formferry");
  }
  return path.isAbsolute(value) ? value : path.resolve(process.cwd(), value);
}

export function resolveStatsPath(value) {
  if (!value) {
    return path.join(PROJECT_ROOT, "stats.json");
  }
  return path.isAbsolute(value) ? value : path.resolve(process.cwd(), value);
}

export function fixturePath(...parts) {
  return path.join(FIXTURES_DIR, ...parts);
}
