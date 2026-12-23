# Changelog

All notable changes to `@md-code/eslint-plugin` are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-23

### Fixed

- The runner pins every declaration to its own occurrence (`lineStart`) when calling
  the entity/function codecs, so two same-named declarations in one file no longer
  normalize to the first one.
- `childrenByParent` groups children under `meta.parentRecordId` (was keyed by the
  child id), so `childRecords(parentId)` finds its children.

### Changed

- Map/array hot loops in the session, index runner and normalize worker were fused
  or indexed once (edge/update maps, call-target grouping, reverse id map).

## [0.0.4] - 2026-12-22

### Fixed

- Published package metadata: `@md-code/utils` is declared as `^0.0.5` instead of the
  workspace-only `workspace:^` protocol, so the tarball installs cleanly outside the monorepo.

## [0.0.3] - 2026-12-22

### Fixed

- File scope now uses ESLint's own `ConfigArray` (`@eslint/config-array`) semantics: brace globs, nested config objects, global `ignores` and `basePath` match ESLint instead of a hand-written matcher.
- Shared run settings have defaults (`memory.budgetMb` 512, `memory.batchSize` 200, `concurrency.normalizeWorkers` 2, `concurrency.matchWorkers` 4, `concurrency.rescheduleEvery` 20); missing settings no longer crash a minimal config, while invalid values still error naming the key.
- HTML output is opt-in: without `reportHtmlPath` (or with `false`) no report file is written at all.

### Added

- Explicit `tsconfig` override through `SagaRulePlugin.compileConfig` and `loadTsconfigs`.
- Canonical folder-layer helpers (`normalizeFolders`, `folderLayerOf`, `folderScanRoots`) in `@md-code/eslint-plugin/paths`.

## [0.0.2] - 2026-12-22

### Removed

- Удалён слой `config/` целиком (`index.ts`, `defaults.ts`, `paths.ts`,
  `aliases/index.ts`) и подпути `./config`, `./config/aliases` из `exports`:
  базовой конфигурации плагина нет по §1.1 — конфигурация строго в рамках
  ESLint v9 (`files`, `ignores`, `meta.schema`, `meta.defaultOptions`,
  `context.settings`), доменные опции принадлежат продуктам.

### Changed

- Standalone npm package from `DrBoria/eslint-plugin`; `@md-code/utils` `^0.0.5`.
- `report/` переписан по §1.2: `report/cli` — единый CLI-вывод через
  `context.report` (`emitCliDiagnostics`); `report/html` — атомарный
  HTML-вывод `SagaOutput.htmlPayload` (временный файл + `rename`);
  `error-handler` отвязан от `config/` и от `report/cli` и получил проверку
  WAL `quick_check`.

## [0.0.1] - 2026-12-07

### Added

- The shared ESLint shell of the md-code rules, in one package:
  - `scope`: the file scope the ESLint config decides (`lintedFiles`,
    `lintedUnder`, `scopeOf`, `statOf`, `canonFilesOf`, `folderEntriesOf`,
    `isInside`, `UnreadableConfigError`) and its synchronous door
    (`lintedFilesSync`) for a rule whose `create` cannot await.
  - `options`: the closed option schema derived from a rule's defaults
    (`schemaFor`), the deep merge (`mergeInto`, `mergeOptions`), the key checks
    (`assertKnownKeys`, `requireOptions`).
  - `rule`: the rule shell (`createRule`) with the one global failure handler,
    the CLI-or-editor branch and the two notices of an index that is not ready.
  - `progress`: the cold build's progress line on stderr (`createProgress`).
