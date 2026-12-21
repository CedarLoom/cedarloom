// Writes cli/contract/<name>.schema.json from the zod readers of the app that parse each document: zod's JSON Schema of each
// reader's input, so a field a newer command adds passes, and allOf of them where several readers parse one document. A part
// marked with KEPT holds the fields only readers outside this repository read, such as the Orca panel, and stays as it is; a
// document no app reader parses is not listed here and stays as it is (cli/README.md#json-contract).
import { readFileSync, writeFileSync } from 'node:fs';
import {
  AccountsReport,
  BenchPlan,
  BenchPromote,
  AttentionMarks,
  Capabilities,
  ChoicesDocument,
  HistoryDocument,
  ConfigNever,
  ConfigCompare,
  ConfigFeatures,
  ConfigFiles,
  ConfigShow,
  ConfigThresholds,
  ExtensionCatalog,
  ExtensionList,
  Improvements,
  JobRows,
  LogDocument,
  MeasureRows,
  Measures,
  HealthReport,
  MishapLog,
  ModelChoices,
  ModelOverrides,
  OwnerSteps,
  PeriodMeasures,
  ProposalDismissed,
  ProposalRestored,
  ProposalFiled,
  ProposalList,
  ReportData,
  Resources,
  ResourcesPast,
  RubricScores,
  RunList,
  RunLog,
  RunShow,
  SchemaNode,
  ScoreEstimate,
  ScoreUnscored,
  SetupChecks,
  StartQueue,
  TaskRecords,
  TriggerDisabled,
  TriggerEnabled,
  TriggerEvents,
  TriggerPreview,
  TriggerList,
  TriggerRemoved,
  TriggerRunResult,
  TriggerTestResult,
  UsageReport,
  WatcherOverview,
  WatcherRuns,
} from '@cedarloom/core';
import { z } from 'zod';
import { BenchDryRun, BenchList } from '../src/bench.ts';
import { ListedJobs, WatchList } from '../src/watcher-control.ts';

const KEPT = 'Kept by hand: the fields readers outside this repository read.';

// Each schema file by its name, with the readers of the document it describes.
const DOCUMENTS: Record<string, readonly z.ZodType[]> = {
  accounts: [AccountsReport],
  attention: [AttentionMarks],
  'bench-add-dry-run': [BenchDryRun],
  'bench-list': [BenchList],
  'bench-promote': [BenchPromote],
  'bench-run-dry-run': [BenchPlan],
  capabilities: [Capabilities],
  choices: [ChoicesDocument],
  'config-compare': [ConfigCompare],
  'config-schema': [SchemaNode],
  'config-show': [ConfigShow, ConfigFeatures, ConfigFiles, ConfigThresholds, ConfigNever],
  doctor: [SetupChecks],
  'ext-catalog': [ExtensionCatalog],
  'ext-list': [ExtensionList],
  health: [HealthReport],
  history: [HistoryDocument],
  improvements: [Improvements],
  list: [ListedJobs],
  logs: [LogDocument],
  'measures-by': [PeriodMeasures, z.array(Measures)],
  'measures-rows': [JobRows, MeasureRows],
  measures: [Measures],
  mishaps: [MishapLog],
  'model-choices': [ModelChoices],
  model: [ModelOverrides],
  overview: [WatcherOverview],
  'proposals-dismiss': [ProposalDismissed],
  'proposals-file': [ProposalFiled],
  'proposals-list': [ProposalList],
  'proposals-restore': [ProposalRestored],
  queue: [StartQueue],
  report: [ReportData],
  'resources-since': [ResourcesPast],
  resources: [Resources],
  'run-list': [RunList],
  'run-log': [RunLog],
  'run-show': [RunShow],
  'score-dry-run': [ScoreEstimate],
  'score-unscored-dry-run': [ScoreUnscored],
  scores: [RubricScores],
  status: [WatcherRuns],
  tasks: [TaskRecords],
  todo: [OwnerSteps],
  'triggers-disable': [TriggerDisabled],
  'triggers-enable': [TriggerEnabled],
  'triggers-events': [TriggerEvents],
  'triggers-list': [TriggerList],
  'triggers-preview': [TriggerPreview],
  'triggers-remove': [TriggerRemoved],
  'triggers-run': [TriggerRunResult],
  'triggers-test': [TriggerTestResult],
  usage: [UsageReport],
  'watch-list': [WatchList],
};

type Schema = Record<string, unknown>;
// A committed schema file: its header, and its parts where it has several.
const SchemaFile = z.looseObject({
  $schema: z.string(),
  $id: z.string(),
  title: z.string(),
  allOf: z.array(z.record(z.string(), z.unknown())).optional(),
});

for (const [name, readers] of Object.entries(DOCUMENTS)) {
  const file = new URL(`../../../../cli/contract/${name}.schema.json`, import.meta.url);
  const { $schema, $id, title, allOf, ...single } = SchemaFile.parse(JSON.parse(readFileSync(file, 'utf8')));
  const kept = (allOf ?? [single]).filter((part) => part['$comment'] === KEPT);
  const parts = [
    ...readers.map((reader) => {
      const { $schema: _, ...part } = z.toJSONSchema(reader, { io: 'input' }) as Schema;
      return part;
    }),
    ...kept,
  ];
  const schema = { $schema, $id, title, ...(parts.length === 1 ? parts[0] : { allOf: parts }) };
  writeFileSync(file, `${JSON.stringify(schema, null, 2)}\n`);
}
