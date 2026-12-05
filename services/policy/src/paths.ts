import fs from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "@medisupply/suppliers/src/catalog.ts";

export { REPO_ROOT };
export const RUNTIME_DIR = path.join(REPO_ROOT, "data", "runtime");
fs.mkdirSync(RUNTIME_DIR, { recursive: true });

export const runtimeFile = (name: string) => path.join(RUNTIME_DIR, name);
