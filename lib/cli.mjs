import fs from "node:fs";
import { fileURLToPath } from "node:url";

export class Stop extends Error {}

export function isMain(metaUrl) {
  return Boolean(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(metaUrl));
}

export function runMain(main) {
  try {
    main();
  } catch (e) {
    console.error(e instanceof Stop ? e.message : e);
    process.exitCode = 1;
  }
}
