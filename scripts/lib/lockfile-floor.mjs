// Reads pnpm.overrides and pnpm-lock.yaml: which resolved copy sits below the version an override lifts it to.
const KEY = /^ {2}'?(@?[^@\s']+)@(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)(?:\([^:]*\))?'?:\s*$/gm;
const OVERRIDE_KEY = /^(@?[^@]+)@(?:>=(\d+(?:\.\d+){0,2}) )?<\d/;

const numbers = (v) => v.split("-")[0].split(".").map(Number);

/** Whether `version` is `floor` or later; a prerelease sorts before its release. */
export function atLeast(version, floor) {
  const [a, b] = [numbers(version), numbers(floor)];
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return !version.includes("-") || floor.includes("-");
}

/** Every resolved version of a package, from the `name@version:` keys of the lockfile (packages and snapshots). */
export function versionsOf(lock, name) {
  return [...new Set([...lock.matchAll(KEY)].filter((m) => m[1] === name).map((m) => m[2]))];
}

/** The `{ name, from, floor }` of each `name@[>=from ]<x` override: the copies from `from` upward must reach `floor`. */
export function floorsFrom(overrides) {
  return Object.entries(overrides).flatMap(([key, floor]) => {
    const m = OVERRIDE_KEY.exec(key);
    if (!m) return [];
    const [major = "0", minor = "0", patch = "0"] = (m[2] ?? "0").split(".");
    return [{ name: m[1], from: `${major}.${minor}.${patch}`, floor }];
  });
}

/** The copies the lockfile still holds below a floor, each with the floor it misses. */
export function belowFloor(lock, floors) {
  return floors.flatMap(({ name, from, floor }) =>
    versionsOf(lock, name)
      .filter((version) => atLeast(version, from) && !atLeast(version, floor))
      .map((version) => ({ name, version, floor })),
  );
}
