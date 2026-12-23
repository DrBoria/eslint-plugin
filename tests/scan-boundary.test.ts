// Regression: the scan/config boundary of a cold run. A lint pass driven by an
// in-memory overrideConfig (overrideConfigFile: true) must select the files it
// actually lints — files > 0, records > 0, Duplicate reported — even when the
// flat config discovered on disk scopes `files` away from the scanned root.
// Black-box through the real ESLint API; the session is the one being tested.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

import { ESLint } from "eslint";
import type { Linter, Rule } from "eslint";
import { afterAll, describe, expect, it } from "vitest";

const requireFromTest = createRequire(import.meta.url);
const PACKAGE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRATCH_DIR = path.join(PACKAGE_DIR, ".scratch", "scan-boundary");
const RULE_ID = "md/utils-uniqueness";

afterAll(() => {
	rmSync(SCRATCH_DIR, { recursive: true, force: true });
});

/** A fresh core rule module per run: the session registry is process-wide. */
const freshRule = (): Rule.RuleModule => {
	const sessionFile = requireFromTest.resolve("@md-code/eslint-plugin/rule/session");
	const createRuleFile = requireFromTest.resolve("@md-code/eslint-plugin/rule/create-saga-rule");
	delete requireFromTest.cache[sessionFile];
	delete requireFromTest.cache[createRuleFile];
	const { createSagaRule } = requireFromTest(createRuleFile) as {
		readonly createSagaRule: (plugin: unknown) => Rule.RuleModule;
	};
	const { uuPlugin } = requireFromTest("@md-code/utils-uniqueness") as { readonly uuPlugin: unknown };

	return createSagaRule(uuPlugin);
};

const freshRunDir = (name: string): string => {
	const dir = path.join(SCRATCH_DIR, name);
	rmSync(dir, { recursive: true, force: true });
	mkdirSync(dir, { recursive: true });

	return dir;
};

const writeSource = (dir: string, name: string, text: string): string => {
	const file = path.join(dir, name);
	writeFileSync(file, text, "utf8");

	return file;
};

const escapeRegExpSource = (parameter: string): string =>
	[
		`function escapeRegExp(${parameter}: string): string {`,
		"  return " + parameter + '.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\\\$&");',
		"}",
		"",
	].join("\n");

/**
 * Lint a folder through the real ESLint API with an in-memory overrideConfig and
 * NO user config file of its own. Returns the diagnostics the run produced.
 */
const lintFolder = async (
	runDir: string,
	parentConfig: readonly Record<string, unknown>[] | null,
): Promise<readonly { readonly file: string; readonly message: string }[]> => {
	// The on-disk config the session discovers by walking upward: written into a
	// PARENT of `runDir` so ESLint's findUp sees it, its `files` deliberately
	// matching nothing under `runDir`. `null` removes any stale parent config so
	// each test decides its own discovery state.
	const parentDir = path.dirname(runDir);
	const parentConfigFile = path.join(parentDir, "eslint.config.cjs");
	rmSync(parentConfigFile, { force: true });
	if (parentConfig !== null) {
		writeFileSync(parentConfigFile, `module.exports = ${JSON.stringify(parentConfig)};\n`, "utf8");
	}
	const rule = freshRule();
	const parser = requireFromTest("@typescript-eslint/parser") as Linter.Parser;
	const eslint = new ESLint({
		cwd: runDir,
		overrideConfigFile: true,
		overrideConfig: [
			{
				files: ["**/*.ts"],
				languageOptions: {
					parser,
					ecmaVersion: 2022,
					sourceType: "module",
				},
				plugins: { md: { rules: { "utils-uniqueness": rule } } },
				settings: {
					memory: { budgetMb: 1024, batchSize: 200 },
					concurrency: { normalizeWorkers: 1, matchWorkers: 1, rescheduleEvery: 20 },
				},
				rules: { [RULE_ID]: ["error", { reportHtmlPath: "report.html" }] },
			},
		],
	});
	const results = await eslint.lintFiles(["."]);
	const findings: { readonly file: string; readonly message: string }[] = [];
	for (const result of results) {
		for (const message of result.messages) {
			if (message.ruleId !== RULE_ID) continue;
			findings.push({ file: path.basename(result.filePath), message: message.message });
		}
	}

	return findings.sort((left, right) => left.file.localeCompare(right.file) || left.message.localeCompare(right.message));
};

const dbPathOf = (runDir: string): string => path.join(runDir, "node_modules", ".cache", "md-code", "index.sqlite");

const dbQuery = <T>(runDir: string, sql: string, ...params: (string | number)[]): T[] => {
	const db = new DatabaseSync(dbPathOf(runDir));
	try {
		return db.prepare(sql).all(...params) as T[];
	} finally {
		db.close();
	}
};

const dbCounts = (runDir: string): Readonly<Record<string, number>> => {
	const table = (name: string): number => dbQuery<{ readonly count: number }>(runDir, `SELECT COUNT(*) AS count FROM ${name}`)[0]!.count;

	return { files: table("files"), records: table("records") };
};

describe("scan/config boundary", () => {
	it("indexes the linted files when the discovered config scopes away from the scanned root", async () => {
		const runDir = freshRunDir("narrow-parent");
		// A PARENT config whose `files` match nothing under `runDir` (eslint:
		// recommended style: only `src/**`), so the OLD session path selected 0
		// files and the run recorded nothing; ESLint itself still lints both
		// files because the overrideConfig block (appended LAST) matches them.
		writeSource(runDir, "a.ts", escapeRegExpSource("string"));
		writeSource(runDir, "b.ts", escapeRegExpSource("value"));
		// Files live directly in `runDir`; the parent config only matches `src/**`.
		const parentConfig = [
			{ ignores: ["**/node_modules/**", "**/dist/**"] },
			{ files: ["src/**"] },
		];

		const findings = await lintFolder(runDir, parentConfig);

		const counts = dbCounts(runDir);
		expect(counts.files, "both linted files are indexed").toBe(2);
		expect(counts.records, "their records are indexed").toBeGreaterThanOrEqual(2);
		expect(findings.length, "the duplicate findings are reported").toBeGreaterThan(0);
		expect(findings.some((finding) => finding.message.includes("escapeRegExp")), "the finding names the duplicate function").toBe(true);
	});

	it("indexes the linted files when no config is discovered at all", async () => {
		const runDir = freshRunDir("no-parent");
		writeSource(runDir, "a.ts", escapeRegExpSource("string"));
		writeSource(runDir, "b.ts", escapeRegExpSource("value"));

		const findings = await lintFolder(runDir, null);

		const counts = dbCounts(runDir);
		expect(counts.files, "both linted files are indexed").toBe(2);
		expect(counts.records, "their records are indexed").toBeGreaterThanOrEqual(2);
		expect(findings.length, "the duplicate findings are reported").toBeGreaterThan(0);
		expect(findings.some((finding) => finding.message.includes("escapeRegExp")), "the finding names the duplicate function").toBe(true);
	});

	it("keeps the on-disk split flat config working (ignores block + TS block)", async () => {
		const runDir = freshRunDir("split-config");
		writeSource(runDir, "a.ts", escapeRegExpSource("string"));
		writeSource(runDir, "b.ts", escapeRegExpSource("value"));
		writeFileSync(
			path.join(runDir, "eslint.config.cjs"),
			"module.exports=[{ignores:['**/node_modules/**','**/dist/**']},{files:['**/*.ts']}];\n",
			"utf8",
		);

		const rule = freshRule();
		const parser = requireFromTest("@typescript-eslint/parser") as Linter.Parser;
		const eslint = new ESLint({
			cwd: runDir,
			overrideConfigFile: true,
			overrideConfig: [
				{
					files: ["**/*.ts"],
					languageOptions: { parser, ecmaVersion: 2022, sourceType: "module" },
					plugins: { md: { rules: { "utils-uniqueness": rule } } },
					settings: { concurrency: { normalizeWorkers: 1, matchWorkers: 1, rescheduleEvery: 20 } },
					rules: { [RULE_ID]: ["error", { reportHtmlPath: "report.html" }] },
				},
			],
		});
		const results = await eslint.lintFiles(["."]);
		const findings = results.flatMap((result) =>
			result.messages.filter((message) => message.ruleId === RULE_ID).map((message) => ({ file: path.basename(result.filePath), message: message.message })),
		);

		const counts = dbCounts(runDir);
		expect(counts.files, "both linted files are indexed").toBe(2);
		expect(counts.records, "their records are indexed").toBeGreaterThanOrEqual(2);
		expect(findings.length, "the duplicate findings are reported").toBeGreaterThan(0);
	});
});