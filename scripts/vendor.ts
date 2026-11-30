import { spawnSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

const body = await fetch("https://html.spec.whatwg.org/entities.json");
const json = await body.json();

const entities = Object.fromEntries(
  Object.entries<{ characters: string }>(json)
    .filter(([key]) => key.endsWith(";"))
    .map(([key, { characters }]) => [key.slice(1, -1), characters]),
);

const path = join(import.meta.dirname, "../packages/satorigear/src/inline/entities.ts");
await writeFile(path, `
  export const entities: Record<string, string | undefined> = { __proto__: null as never, ${
    JSON.stringify(entities).slice("{".length)
  };
`.trimStart());

spawnSync("eslint", [path, "--no-ignore", "--fix"]);
