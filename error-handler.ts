"use strict";

// THE GLOBAL ERROR HANDLER OF THE ESLINT EXTENSION — the Gateway every failure
// that escapes a rule passes through. A failure prints ONE detailed block on
// stderr: a header line `[md-code:<namespace>] <file>: <ErrorName>: <message>`
// (missing parts are omitted), the stack lines, and a recursive `cause:` block
// when the Error carries one. The same full text is never printed twice in one
// process (a Set de-duplicates the print), but the process is ALWAYS marked
// failed: any failure ends the run with a non-zero exit code.
//
// The exit code survives the ESLint CLI: it assigns `process.exitCode` itself
// after the run, so the flag is re-applied from a `process.on("exit")` listener.
//
// Loading this module installs the process handlers, so the root of the
// extension imports it once and every rule is covered.
//
// Does NOT depend on `config/` (§1.1: the plugin has no base configuration) nor on
// `report/cli`: the failure text belongs to this module. The WAL
// `quick_check` (§1.2) lives here as `walQuickCheck` — `storage/` has none.

import type { DatabaseSync } from "node:sqlite";

/**
 * Reduce a thrown value to one line: `Error` gives its `message`, everything else
 * — `String`; for `null`/`undefined`/`""` — an empty string.
 */
export const failureText = (error: unknown): string => (error instanceof Error ? error.message : String(error ?? ""));

/** Write one line to stderr, synchronously — an async worker stream would lose it. */
const logError = (text: string): void => {
	const line = text.trim();
	if (line !== "") process.stderr.write(`${line}\n`);
};

const announced = new Set<string>();

/** Announce a diagnostic line once (stderr). Returns the text so the caller can reuse it. */
export const reportDiagnostic = (message: string): string => {
	const text = message.trim();
	if (text === "" || announced.has(text)) return text;
	announced.add(text);
	logError(text);

	return text;
};

/** Did this run see a failure? Every failure sets it; only `markFailure` reads it. */
let failed = false;

/** Mark the run as failed — the process ends non-zero (see `installFailureHandler`). */
const markFailure = (): void => {
	failed = true;
	process.exitCode = 1;
};

/**
 * One detailed block of a failure, built as lines (no trailing newline): the
 * header `[md-code:<namespace>] <file>: <ErrorName>: <message>` (missing parts
 * are omitted; a non-Error prints as `String(error)`), the stack lines (without
 * their duplicated first line), and — when the Error has a `cause` — a `cause:`
 * block with the same detail, recursively.
 */
const failureBlock = (error: unknown, scope: { readonly namespace?: string; readonly file?: string }): readonly string[] => {
	const headParts: string[] = [];
	if (scope.namespace !== undefined) headParts.push(`[md-code:${scope.namespace}]`);
	if (scope.file !== undefined) headParts.push(`${scope.file}:`);
	const body = error instanceof Error
		? `${error.name}: ${error.message}`
		: String(error ?? "");
	const head = headParts.join(" ");
	const line = head === "" ? body : `${head} ${body}`;
	const lines = [line];

	if (error instanceof Error && typeof error.stack === "string") {
		const stackLines = error.stack.split("\n").slice(1);
		for (const stackLine of stackLines) {
			if (stackLine.trim() !== "") lines.push(stackLine);
		}
	}

	const cause = error instanceof Error ? (error as { readonly cause?: unknown }).cause : undefined;
	if (cause !== undefined) {
		lines.push("cause:");
		for (const causeLine of failureBlock(cause, {})) lines.push(`  ${causeLine}`);
	}

	return lines;
};

/**
 * Announce a failure: print its detailed block on stderr ONCE (de-duplicated by
 * the full text) and ALWAYS mark the run failed — the de-duplication silences
 * the print, never the exit-code flag. Returns the header line so the caller can
 * reuse it. `scope.namespace`/`scope.file` enrich the header; missing parts are omitted.
 */
export const reportFailure = (
	error: unknown,
	scope: { readonly namespace?: string; readonly file?: string } = {},
): string => {
	markFailure();

	const header = failureText(error);
	const block = failureBlock(error, scope).join("\n");
	if (announced.has(block)) return header;
	announced.add(block);
	process.stderr.write(`${block}\n`);

	return header;
};

/** One run, one slate: forget what was already announced. The `failed` flag is NOT cleared. */
export const resetFailures = (): void => {
	announced.clear();
};

let installed = false;

/**
 * Install the process-level handlers — ONCE per process. A failure that escapes
 * a rule is announced (via `reportFailure`, which marks the run failed), and the
 * process ends non-zero instead of dying with an unhandled stack.
 *
 * The `exit` listener is REQUIRED: the ESLint CLI assigns `process.exitCode =
 * exitCode` itself after the run and would overwrite the 0 with our own 0-less
 * value; re-applying the flag here changes the exit code to 1 (verified).
 */
export const installFailureHandler = (): void => {
	if (installed) return;
	installed = true;
	process.on("uncaughtException", (error: unknown) => {
		reportFailure(error);
	});
	process.on("unhandledRejection", (reason: unknown) => {
		reportFailure(reason);
	});
	process.on("exit", () => {
		if (failed) process.exitCode = 1;
	});
};

installFailureHandler();

/**
 * §1.4, create-saga-rule.ts block: `withSagaErrorHandler(namespace, context, work)`.
 * Wrapper of one step of the saga run: execute `work()`; on an exception —
 * pass it to `reportFailure` with the run's namespace and, when `context` carries
 * one, the file being processed (ESLint `RuleContext.filename`); do NOT let the
 * saga break ESLint. The exception is not re-thrown: the run continues, but the
 * failure is fixed (the handler marks the run failed for the exit code).
 *
 * On success — returns the result of `work()`. On failure — `undefined`.
 */
export const withSagaErrorHandler = <T>(namespace: string, context: unknown, work: () => T): T | undefined => {
	try {
		return work();
	} catch (error) {
		const file = typeof context === "object" && context !== null
			? (context as { readonly filename?: unknown }).filename
			: undefined;
		reportFailure(error, {
			namespace,
			...(typeof file === "string" ? { file } : {}),
		});
		return undefined;
	}
};

/**
 * §1.2 classification of a failure that belongs to the atomic HTML report write:
 * the Saga keeps its CLI diagnostics, and the write failure is announced once on
 * stderr (single message line) instead of being swallowed or aborting the run.
 * It also marks the run failed — the process ends non-zero.
 */
export const reportHtmlWriteFailure = (outPath: string, error: unknown): void => {
	reportFailure(`report/html write failed: ${outPath}: ${failureText(error)}`);
};

/**
 * The WAL `quick_check` (§1.2: "WAL quick_check check"). On an opened DB
 * `PRAGMA quick_check` runs; on a corrupted journal the line differs from
 * `"ok"`. The return is `{ ok, message }` without an exception: the caller decides what to
 * do about it. It is checked by the run session when opening and
 * closing the DB; `storage/` has no check — it is not duplicated.
 */
export const walQuickCheck = (db: DatabaseSync): { readonly ok: boolean; readonly message: string | null } => {
	try {
		const row = db.prepare("PRAGMA quick_check;").get() as { readonly quick_check?: unknown } | undefined;
		const message = typeof row?.quick_check === "string" ? row.quick_check : "";
		return message === "ok" ? { ok: true, message: null } : { ok: false, message: message || "quick_check returned no 'ok' row" };
	} catch (error) {
		return { ok: false, message: failureText(error) };
	}
};
