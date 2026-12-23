"use strict";

// packages/eslint-plugin/rule/create-saga-rule.ts — domain-blind factory of the
// standard ESLint v9 rule on top of a Saga session (§1.4 of the architecture document,
// block "packages/eslint-plugin/rule/create-saga-rule.ts").

import type { Rule } from "eslint";

import { withSagaErrorHandler } from "../error-handler";
import { emitCliDiagnostics } from "../report/cli";
import { getOrRunSession, registerActiveProduct } from "./session";
import type { SagaRulePlugin } from "./types";

/**
 * Registry of the files ESLint hands the rule, per run root (`context.cwd`): every
 * `Program` visitor adds its `context.filename`. The session reads the accumulated
 * set through `SagaRunInputs.scan` — the plugin walks no folder and reads no ESLint
 * config (§1.3 "Ban: no lists in code", §1.4 "Standard ESLint v9 plugin").
 */
const runFilesByRoot = new Map<string, Set<string>>();

/** Add the current file to the run's accumulated file set (per root). */
const addRunFile = (rootDir: string, filename: string): ReadonlySet<string> => {
	let files = runFilesByRoot.get(rootDir);
	if (files === undefined) {
		files = new Set<string>();
		runFilesByRoot.set(rootDir, files);
	}
	files.add(filename);

	return files;
};

/**
 * Domain-blind factory of the standard ESLint v9 rule (§1.4).
 *
 * The signature — one `plugin` parameter, as in the document; cache path,
 * budgets, pool numbers and the opt-in HTML report are NOT taken as rule
 * parameters: the base ESLint v9 config knows only `files`, `ignores`,
 * `meta.schema`, `meta.defaultOptions` and `context.settings`, so domain options
 * belong to products and arrive through `context.settings` (the numeric settings
 * have shared defaults in `resolveRunInputs`, so a minimal config works out of
 * the box). No pool jobs are required: the public rule normalizes in-process with
 * the active taps (`getOrRunSession` is called without `inputs`).
 *
 * The session lives for the whole run, not one file (§1.4, Step 1: "the open cache in
 * memory"): it opens on the first `Program` and closes via the process hook
 * `process.on("exit")` (ESLint gives no end-of-run event inside
 * a rule). `getOrRunSession` caches the session by `(rootDir, namespace)`,
 * so a repeat `Program` does not open the session again and does not call
 * `close()`.
 */
export const createSagaRule = <TOptions, TConfig>(plugin: SagaRulePlugin<TOptions, TConfig>): Rule.RuleModule => ({
	meta: plugin.meta,
	create(context) {
		let compiled: ReturnType<typeof plugin.compileConfig> | undefined;
		const compiledConfig = (): ReturnType<typeof plugin.compileConfig> => {
			if (compiled === undefined) compiled = plugin.compileConfig(context.options, context.settings, context.cwd);
			return compiled;
		};
		registerActiveProduct({
			rootDir: context.cwd,
			namespace: plugin.namespace,
			normalizeLayer: () => compiledConfig().normalizeLayer,
			normalizerTap: () => compiledConfig().normalizerTap,
			config: () => compiledConfig().config,
		});
		return {
			Program(programNode) {
				withSagaErrorHandler(plugin.namespace, context, () => {
					const files = addRunFile(context.cwd, context.filename);
					const session = getOrRunSession(context, plugin, { scan: { root: context.cwd, files } });
					// Emit every not-yet-reported diagnostic of this namespace on the
					// current Program. The session filters by reported-token registry, so
					// items already emitted in a previous Program are absent; a finding
					// attaches to the location the product names (metaA.fileKey/line/col),
					// which may belong to a different file than the one being visited.
					const byNamespace = session.diagnosticsByNamespace.get(plugin.namespace);
					if (byNamespace) {
						for (const items of byNamespace.values()) {
							if (items.length > 0) {
								emitCliDiagnostics(context, programNode, items);
							}
						}
					}
				});
			},
		};
	},
});
