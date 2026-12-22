"use strict";

// packages/eslint-plugin/paths/folder-layers.ts — resolve consumer folder lists into shared layer order.

import path from "node:path";

import { inFolder } from "@md-code/utils/fs";

const normalizeFolder = (rootDir: string, folder: string): string | null => {
	if (folder.trim() === "") return null;

	const absolute = path.resolve(rootDir, folder);
	const relativePath = path.relative(path.resolve(rootDir), absolute).split(path.sep).join("/");
	return relativePath === "" ? "." : relativePath.replace(/\/+$/u, "");
};

export const normalizeFolders = (
	rootDir: string,
	folders: readonly string[] | null | undefined,
): readonly string[] => {
	if (!Array.isArray(folders)) return [];

	const normalized: string[] = [];
	const seen = new Set<string>();
	for (const folder of folders) {
		if (typeof folder !== "string") continue;

		const value = normalizeFolder(rootDir, folder);
		if (value !== null && !seen.has(value)) {
			seen.add(value);
			normalized.push(value);
		}
	}

	return normalized;
};

// Absolute paths of the normalized folder keys that escape the root (`..` or
// `../…`), resolved against `rootDir`. Inside-root folders contribute nothing —
// an empty list keeps the scan on the root alone.
export const folderScanRoots = (rootDir: string, folders: readonly string[]): readonly string[] =>
	folders
		.filter((folder) => folder === ".." || folder.startsWith("../"))
		.map((folder) => path.resolve(rootDir, folder));

export const folderLayerOf = (
	fileKey: string,
	folders: readonly string[],
): number => {
	let layer = -1;
	for (let index = 0; index < folders.length; index += 1) {
		const folder = folders[index];
		const matches = folder === "." ? (fileKey !== ".." && !fileKey.startsWith("../")) : inFolder(fileKey, folder);
		if (matches) layer = index;
	}

	return layer;
};