import { copyFile } from "node:fs/promises";
import { join } from "node:path";

const outDir = join(process.cwd(), "out");

await copyFile(join(outDir, "privacy", "index.html"), join(outDir, "privacy.html"));
