"use strict";

// packages/eslint-plugin/paths/tsconfig-loader.ts — the ONE tsconfig discovery of
// the plugin (§1.2, the row `paths/{canonical-paths,tsconfig-loader}.ts`). The
// discovery walks upward from the root and stops at the nearest `tsconfig.json`;
// parsing and resolution stay in the single resolver @md-code/utils/fs/imports.

import fs from "node:fs";
import path from "node:path";

/**
 * The tsconfig paths in effect for a root. An explicitly configured tsconfig
 * (`SagaRulePlugin.compileConfig().tsconfig`) wins: each non-empty string is
 * resolved against `rootDir` (absolute stays absolute). Without one, the
 * upward search finds the nearest `tsconfig.json`, or an empty list when no
 * project config exists. The array shape matches the resolver's list-of-configs input.
 */
export const loadTsconfigs = (rootDir: string, configured?: string | readonly string[] | null): readonly string[] => {
	const entries: readonly string[] =
		typeof configured === "string" ? (configured === "" ? [] : [configured]) : Array.isArray(configured) ? configured : [];
	if (entries.length > 0) {
		const resolvedPaths: string[] = [];
		for (const entry of entries) {
			if (typeof entry !== "string" || entry.trim() === "") continue;
			resolvedPaths.push(path.resolve(rootDir, entry));
		}
		if (resolvedPaths.length > 0) return resolvedPaths;
	}

	let dir = path.resolve(rootDir);
	for (;;) {
		const found = path.join(dir, "tsconfig.json");
		if (fs.existsSync(found)) return [found];
		const parent = path.dirname(dir);
		if (parent === dir) return [];
		dir = parent;
	}
};
