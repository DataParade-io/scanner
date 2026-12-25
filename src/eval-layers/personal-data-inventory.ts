import { appendFileSync, readFileSync } from "node:fs";
import type { FileInfo } from "../core/types/file";
import { ingestFileSystemWithOutcomes } from "../ingest/file-system";
import type { PathEligibilityOutcome } from "../ingest/eligibility";
import { stripCommentsForLanguage } from "../analyzers/shared/strip-comments-for-language";
import { CommentLines } from "../pii-signals/comment-context";
import { analyzeSource, initAnalysisEngine, isAnalysisEngineReady } from "../analyze/engine/engine";
import { LANGUAGE_PACKS, packForFile } from "../analyze/languages";
import { resolveOccurrenceDeclaration } from "../analyze/occurrence-declaration";
import { occurrenceReceiver, type ReceiverVia } from "../analyze/occurrence-receiver";
import { collapseColumns, collectColumnFacts, collectStoredColumnCandidates, type ColumnCandidate, type StoredCatalog } from "../analyze/column-catalog";
import { judgeStoredFields, type StoredFieldVerdict } from "../analyze/field-decisions";
import { nameListLines } from "../analyze/name-lists";
import { LineIndex } from "../analyze/line-index";
import { ruleCoversName } from "../analyze/name-coverage";
import { getRuleEngine } from "../rules";
import { signalsOf } from "../data-flow/rule-signals";
import { readSchemaFiles, type SchemaFile } from "../ingest/schema-files";
import { recordKeyColumns } from "../analyze/json-record-keys";
import { hasConceptProfile } from "../analyze/concept-profile";
import { columnIndex, isDeclaredColumn, isRecordColumn, occurrenceColumn } from "../analyze/column-identity";
import { occurrenceFieldKeys, passedOccurrenceLines, passedValueDeclarations } from "../analyze/occurrence-fields";
import {
  addConceptFunctions,
  conceptCallArguments,
  conceptFunctions,
  resolveCallArgument,
  type ConceptCallArgument,
  type ConceptFunctionIndex,
} from "../analyze/call-links";
import { signalTokenMatcher } from "../pii-signals/signal-token";
import { conceptsDeclaredInComment } from "../pii-signals/declaration-comment";
import { applyGroupLabels, assignDeclarationGroups, classEntity, declarationNodeId, identifierWords, qualify } from "../pii-signals/occurrence-group";
import type { AnalyzedFile } from "../analyze/engine/analyzed-file";
import {
  matchPiiSignalsInFile,
  type PiiSignalHit,
} from "../pii-signals/match-pii-signals";

/**
 * A decision of the stored-field rules on a field that is no occurrence of personal data: `undecided`, it may hold the
 * type (or, with no `concept`, any type) and the table does not say; `not_personal`, the store rules the type out.
 */
export interface StoredFieldDecision {
  state: "undecided" | "not_personal";
  store: string;
  name: string;
  concept?: string;
  file: string;
  line: number;
  ruleId: string;
  reason: string;
}

export interface PersonalDataInventory {
  hits: PiiSignalHit[];
  /** What the stored-field rules said of the fields they left open or ruled out; the stored-field list shows them. */
  fieldDecisions?: StoredFieldDecision[];
  /** The all-types read of the stored columns, shared with the stored-field list. */
  storedCatalog?: StoredCatalog;
  files: FileInfo[];
  ingestOutcomes: PathEligibilityOutcome[];
}

/**
 * Match one file on its raw text and on its layout-preserving comment-stripped text
 * (KDATAP-b512a8). Every match is kept: a match found only in the raw text sits in a
 * comment or docstring and is tagged `comment`; the rest are `code` and carry the
 * comments immediately around them. Line numbers are identical in both texts.
 */
/**
 * Attach same-file declarations to the code hits of one file. Parses only when the file
 * has code hits and a language pack; does nothing when the engine is not initialized or
 * the parse fails (KDATAP-8e47c2).
 */
/** A hit with the call arguments it appears in, before callees are resolved repo-wide. */
type PendingHit = PiiSignalHit & {
  callArguments?: ConceptCallArgument[];
  /** Receiver class or binding names, resolved against the repository's classes later. */
  receiver?: { className?: string; names: string[]; via?: ReceiverVia; legacy: boolean };
};

/** Class names of the analyzed files by lower-cased name: `usersservice` -> `UsersService`. */
type ClassIndex = Map<string, Set<string>>;

function withDeclarations(
  file: FileInfo,
  hits: PiiSignalHit[],
  functions: ConceptFunctionIndex,
  classes: ClassIndex,
  declared: Set<string>,
): PendingHit[] {
  if (!isAnalysisEngineReady() || !hits.some((hit) => hit.location === "code")) return hits;
  const pack = packForFile(file.language, file.path);
  const analyzed = pack ? analyzeSource(pack, file.content) : undefined;
  if (!analyzed) return hits;
  const lines = file.content.split(/\r?\n/);
  analyzed.setKnownClass((name) => declared.has(name));
  try {
    const memberWrites = analyzed.memberAccesses().filter((access) => access.write);
    const definitions = analyzed.functionDefinitions();
    for (const name of analyzed.classNames()) {
      const set = classes.get(name.toLowerCase()) ?? new Set<string>();
      set.add(name);
      classes.set(name.toLowerCase(), set);
    }
    for (const id of new Set(hits.filter((hit) => hit.location === "code").map((hit) => hit.id))) {
      addConceptFunctions(functions, id, file.path, conceptFunctions(definitions, signalTokenMatcher(id, file.path)));
    }
    const codeLinesById = new Map<string, Set<number>>();
    for (const hit of hits) {
      if (hit.location !== "code") continue;
      const set = codeLinesById.get(hit.id) ?? new Set<number>();
      set.add(hit.evidence.endLine);
      codeLinesById.set(hit.id, set);
    }
    return hits.map((hit) => {
      if (hit.location !== "code") return hit;
      const isConceptToken = signalTokenMatcher(hit.id, file.path);
      const declaration = resolveOccurrenceDeclaration(analyzed, hit.evidence.endLine, isConceptToken);
      const fieldKeys = occurrenceFieldKeys(analyzed, hit.evidence.endLine, lines[hit.evidence.endLine - 1] ?? "", isConceptToken);
      const passedDeclarations = passedValueDeclarations(analyzed, hit.evidence.endLine, isConceptToken);
      const passedLines = passedOccurrenceLines(
        analyzed,
        hit.evidence.endLine,
        isConceptToken,
        codeLinesById.get(hit.id) ?? new Set<number>(),
      );
      const callArguments = conceptCallArguments(analyzed, hit.evidence.endLine, isConceptToken);
      const tableEntity = queriedTableEntity(analyzed, lines, hit.evidence.endLine);
      const columnHints = columnHintsOnLine(analyzed, memberWrites, hit.evidence.endLine, isConceptToken);
      const found = occurrenceReceiver(analyzed, hit.evidence.endLine, isConceptToken, lines[hit.evidence.endLine - 1]);
      let legacy = false;
      if (process.env.DATAPARADE_RECEIVER_STATS && found.className) {
        analyzed.setFactoryReturnTypes(false);
        legacy = occurrenceReceiver(analyzed, hit.evidence.endLine, isConceptToken).className === found.className;
        analyzed.setFactoryReturnTypes(true);
      }
      return {
        ...hit,
        ...(found.className || found.names.length > 0 ? { receiver: { ...found, legacy } } : {}),
        ...(callArguments.length > 0 ? { callArguments } : {}),
        ...(declaration ? { declaration } : {}),
        ...(fieldKeys.length > 0 ? { fieldKeys } : {}),
        ...(passedDeclarations.length > 0 ? { passedDeclarations } : {}),
        ...(passedLines.length > 0 ? { passedOccurrenceLines: passedLines } : {}),
        ...(tableEntity ? { tableEntity } : {}),
        ...(columnHints ? { columnHints } : {}),
      };
    });
  } catch {
    return hits;
  } finally {
    analyzed.dispose();
  }
}

/**
 * Keys and keyword arguments the line defines, and member writes on it, that name the
 * concept: what the line says about which stored column it fills (KDATAP-7a094c).
 */
function columnHintsOnLine(
  analyzed: AnalyzedFile,
  writes: ReadonlyArray<{ name: string; line: number; receiverClass?: string; receiverName?: string }>,
  line: number,
  isConceptToken: (token: string) => boolean,
): PiiSignalHit["columnHints"] {
  const keys = [
    ...new Set(
      analyzed
        .sitesOnLine(line)
        .filter((site) => site.role === "definition" && site.kind === "key" && isConceptToken(site.name))
        .map((site) => site.name),
    ),
  ];
  const written = writes
    .filter((access) => access.line === line && isConceptToken(access.name))
    .map((access) => ({
      name: access.name,
      ...(access.receiverClass ? { receiverClass: access.receiverClass } : {}),
      ...(access.receiverName ? { receiverName: access.receiverName } : {}),
    }));
  return keys.length > 0 || written.length > 0 ? { keys, writes: written } : undefined;
}

/**
 * Query-builder calls that name a table (`knex('t')`, `.from('t')`, joins) and ORM entry points that
 * name a model (`.query('admin::user')`, `getRepository('User')`): patterns/orm-queries.rules.yaml.
 */
const ormQueries = () => getRuleEngine().pack("orm-queries", "span_signal");

/** Every match of the orm-queries rules of one signal, by position. The value is the captured name. */
function ormMatches(signal: string, text: string): Array<{ value: string; index: number; length: number }> {
  return ormQueries()
    .matchAll(text, { filter: (rule) => rule.outcome.signal === signal })
    .map((hit) => ({ value: hit.outcome.value ?? "", index: hit.index, length: hit.length }))
    .sort((a, b) => a.index - b.index);
}
const codeNames = () => signalsOf("code-names");

/**
 * The entity of the one table the function around a line queries through a query
 * builder: `.from('directus_users')` -> `user` (the table name's last word, singular).
 * Undefined when the function queries no table or several.
 */
function queriedTableEntity(analyzed: AnalyzedFile, lines: string[], line: number): string | undefined {
  const scope = analyzed.enclosingFunction(line, 0);
  if (!scope) return undefined;
  const prisma = enclosingPrismaModel(lines, scope.startLine, line);
  if (prisma) return prisma;
  const text = lines.slice(scope.startLine - 1, scope.endLine).join("\n");
  // Query-builder table calls count across the function; ORM model entry points only in
  // the occurrence's own statement (two lines either side), since a function may touch
  // several models (`this.model('Role')` next to a user lookup).
  const near = lines.slice(Math.max(scope.startLine, line - 2) - 1, Math.min(scope.endLine, line + 2)).join("\n");
  const tables = new Set([
    ...ormMatches("queried_table", text).map((match) => match.value),
    ...ormMatches("queried_model", near).map((match) => match.value),
  ]);
  if (tables.size !== 1) return undefined;
  // `admin::user`, `plugin::users-permissions.user`, `directus_users`: the last segment.
  const words = identifierWords([...tables][0].split(/::|\./).pop() ?? "");
  const last = words[words.length - 1];
  if (!last) return undefined;
  return last.length > 3 && last.endsWith("s") && !last.endsWith("ss") ? last.slice(0, -1) : last;
}

/**
 * The model of the Prisma client call whose arguments contain a line (KDATAP-fded10):
 * `prisma.attendee.create({ data: { email } })` -> `attendee` for the `email` line, however
 * many lines the call spans. The innermost call still open at the line wins.
 */
function enclosingPrismaModel(lines: string[], start: number, line: number): string | undefined {
  const text = lines.slice(start - 1, line).join("\n");
  // The occurrence's own line begins here: a call starting on it contains it.
  const ownLine = text.length - (lines[line - 1] ?? "").length;
  let found: string | undefined;
  // A Prisma client model call: `prisma.attendee.create(`, `tx.bookingReport.findMany(`.
  for (const match of ormMatches("prisma_model_call", text)) {
    if (match.index >= ownLine) {
      found = match.value;
      continue;
    }
    let depth = 0;
    for (const char of text.slice(match.index + match.length - 1)) {
      if (char === "(") depth += 1;
      else if (char === ")") depth -= 1;
      if (depth === 0) break;
    }
    if (depth > 0) found = match.value;
  }
  if (!found) return undefined;
  const words = identifierWords(found);
  return words.length > 0 ? words.join("_") : undefined;
}

function annotatedHitsForFile(
  file: FileInfo,
  functions: ConceptFunctionIndex,
  classes: ClassIndex,
  declared: Set<string>,
): PendingHit[] {
  return withDeclarations(file, matchedHitsForFile(file), functions, classes, declared);
}

/**
 * Resolve each hit's call arguments to callee parameter declarations across the
 * repository (KDATAP-c8a46a). Returns the hits without the pending arguments.
 */
function withCallLinks(hits: PendingHit[], functions: ConceptFunctionIndex, classes: ClassIndex): PiiSignalHit[] {
  let created = 0;
  let resolved = 0;
  const stats: Record<string, number> = {};
  const out = hits.map(({ callArguments, receiver, receiverNamesEntity, ...pending }) => {
    let hit: PiiSignalHit = pending;
    // A group that is only a receiver variable's name is weak until a class replaces it.
    let weak = pending.weakName === true && pending.group !== undefined;
    if (receiver) {
      let className = receiver.className;
      let source = className ? (receiver.legacy ? "typed" : "factory") : "";
      for (const name of className ? [] : receiver.names) {
        const found = classes.get(name.toLowerCase());
        // A name match is only trusted for classes that own data (UsersService,
        // MemberRepository), not for helpers an address is merely passed to
        // (gravatar -> Gravatar, commentEmailRenderer, settingHelper).
        if (found?.size === 1 && codeNames().has([...found][0], "data_owner_class")) {
          className = [...found][0];
          source = "name";
          break;
        }
      }
      const receiverEntity = className ? classEntity(className) : undefined;
      if (receiverEntity && receiverEntity !== hit.id) {
        hit = { ...hit, receiverEntity };
        // A group that is only the receiver variable's name gives way to the class entity.
        if (receiverNamesEntity && receiver.via === "direct" && process.env.DATAPARADE_RECEIVER_NAMES !== "off") {
          const group = `${hit.id}:${receiverEntity}`;
          if (process.env.DATAPARADE_RECEIVER_NAME_LOG && group !== hit.group) {
            appendFileSync(
              process.env.DATAPARADE_RECEIVER_NAME_LOG,
              `${hit.evidence.filePath}:${hit.evidence.endLine}\t${hit.group}\t${group}\t${source}\n`,
            );
          }
          hit = { ...hit, group };
          weak = false;
        }
        const key = `${receiver.via}:${source}`;
        stats[key] = (stats[key] ?? 0) + 1;
      }
    }
    if (weak) hit = { ...hit, weakGroup: true };
    delete hit.weakName;
    if (!callArguments) return hit;
    const links = new Set<string>();
    for (const argument of callArguments) {
      created += 1;
      const target = resolveCallArgument(functions, hit.id, argument);
      if (!target) continue;
      resolved += 1;
      links.add(declarationNodeId(hit.id, target.filePath, target.line, target.name));
    }
    return links.size > 0 ? { ...hit, callLinks: [...links] } : hit;
  });
  if (process.env.DATAPARADE_CALL_LINK_STATS) {
    process.stderr.write(`call-links created=${created} resolved=${resolved}\n`);
  }
  if (process.env.DATAPARADE_RECEIVER_STATS) {
    process.stderr.write(`receiver-entities ${JSON.stringify(stats)}\n`);
  }
  return out;
}

/**
 * Give each code occurrence the catalogued stored column it names (KDATAP-7a094c). The
 * catalog is per signal: the email and phone signals of one scan each use their own
 * columns. Nothing happens for signals without a concept profile or when the engine is off.
 */
function withColumns(hits: PiiSignalHit[], files: FileInfo[], schemaFiles: readonly SchemaFile[]): PiiSignalHit[] {
  const ids = new Set(hits.filter((hit) => hit.location !== "comment" && hasConceptProfile(hit.id)).map((hit) => hit.id));
  if (ids.size === 0 || !isAnalysisEngineReady()) return hits;
  const { candidates, facts } = collectColumnFacts(files, schemaFiles);
  const recordKeys = recordKeyColumns(facts, candidates);
  const indexes = new Map([...ids].map((id) => [id, columnIndex(collapseColumns(candidates, id), recordKeys)]));
  return hits.map((hit) => {
    const index = indexes.get(hit.id);
    if (!index || hit.location === "comment") return hit;
    const evidence = {
      filePath: hit.evidence.filePath,
      line: hit.evidence.endLine,
      ...(hit.group ? { group: hit.group } : {}),
      ...(hit.receiverEntity ? { receiverEntity: hit.receiverEntity } : {}),
      ...(hit.tableEntity ? { tableEntity: hit.tableEntity } : {}),
      ...(hit.columnHints ? { columnHints: hit.columnHints } : {}),
    };
    const column = occurrenceColumn(index, evidence);
    if (!column) return hit;
    return {
      ...hit,
      column,
      ...(isDeclaredColumn(index, evidence, column) ? { columnDeclared: true } : {}),
      ...(isRecordColumn(index, evidence, column) ? { columnRecord: true } : {}),
    };
  });
}

/**
 * The stored-field rules decide each field from its parsed store (patterns/stored-field-decisions.rules.yaml). A field
 * judged personal has an occurrence at its declaration (the line hit that is there takes the decision's reason, else a
 * hit is added); a field the store rules out loses the line hits of that type; a field left open is listed. A field
 * that only a SQL file declares has no source scan: the signal rules judge it once, alone. An occurrence on a line that
 * lists field names (a hidden list, a log filter) is dropped when a declaration of the field is found elsewhere, unless
 * the parsed store lists that line as a place of the field.
 */
function withFieldDecisions(
  hits: PiiSignalHit[],
  files: FileInfo[],
  schemaFiles: readonly SchemaFile[],
): { hits: PiiSignalHit[]; decisions: StoredFieldDecision[]; catalog?: StoredCatalog } {
  if (!isAnalysisEngineReady()) return { hits, decisions: [] };
  const catalog = collectStoredColumnCandidates(files, schemaFiles);
  const hitLines = hitLinesOf(hits);
  const { verdicts, signalVerdicts, openFields } = judgeStoredFields(files, schemaFiles, catalog, hitLines);
  const removed = new Set<PiiSignalHit>();
  const replaced = new Map<PiiSignalHit, PiiSignalHit>();
  const added: PiiSignalHit[] = [];
  const decisions: StoredFieldDecision[] = [];
  const overlaps = (hit: PiiSignalHit, line: number, endLine: number): boolean => hit.evidence.startLine <= endLine && hit.evidence.endLine >= line;
  const markPersonal = (verdict: StoredFieldVerdict, found: PiiSignalHit[]): void => {
    const decidedBy = verdict.fromSignal ? undefined : { ruleId: verdict.ruleId, reason: verdict.reason };
    if (found.length > 0) {
      for (const hit of found) {
        replaced.set(hit, {
          ...(replaced.get(hit) ?? hit),
          ...(decidedBy ? { decidedBy } : {}),
          column: hit.column ?? verdict.name,
          columnDeclared: true,
          ...(hit.location === "comment" ? { declaredBy: hit.declaredBy ?? verdict.ruleId } : {}),
        });
      }
      return;
    }
    const place = verdict.locations[0];
    const inComment = place.evidence === "comment-schema";
    added.push({
      id: verdict.concept,
      category: verdict.category,
      labels: [verdict.concept],
      evidence: { filePath: place.file, startLine: place.line, endLine: place.line, reason: `decided ${verdict.ruleId}` },
      location: inComment ? "comment" : "code",
      ...(inComment ? { declaredBy: verdict.ruleId } : {}),
      column: verdict.name,
      columnDeclared: true,
      ...(decidedBy ? { decidedBy } : {}),
    });
  };
  const hitsAt = (verdict: StoredFieldVerdict): PiiSignalHit[] => {
    const found: PiiSignalHit[] = [];
    for (const place of verdict.locations) {
      for (const hit of hitLines.get(place.file)?.overlapping(place.line, place.endLine) ?? []) {
        if (hit.id === verdict.concept && !removed.has(hit)) found.push(hit);
      }
    }
    return found;
  };
  const decided = new Set<string>();
  for (const verdict of verdicts) {
    decided.add(`${verdict.locations[0].file}:${verdict.locations[0].line}\u0000${verdict.concept}`);
    const found = hitsAt(verdict);
    if (verdict.state === "personal") {
      markPersonal(verdict, found);
      continue;
    }
    if (verdict.state === "not_personal") for (const hit of found) removed.add(hit);
    if (verdict.ask === false) continue;
    const place = verdict.locations[0];
    decisions.push({ state: verdict.state, store: verdict.store, name: verdict.name, concept: verdict.concept, file: place.file, line: place.line, ruleId: verdict.ruleId, reason: verdict.reason });
  }
  for (const open of openFields) {
    const place = open.locations[0];
    decisions.push({ state: "undecided", store: open.store, name: open.name, file: place.file, line: place.line, ruleId: open.ruleId, reason: open.reason });
  }
  for (const verdict of signalVerdicts) {
    if (decided.has(`${verdict.locations[0].file}:${verdict.locations[0].line}\u0000${verdict.concept}`)) continue;
    markPersonal(verdict, hitsAt(verdict));
  }
  const order = new Map(files.map((file, index) => [file.path, index] as const));
  for (const file of schemaFiles) if (!order.has(file.path)) order.set(file.path, order.size);
  const kept = [...hits.filter((hit) => !removed.has(hit)).map((hit) => replaced.get(hit) ?? hit), ...added];
  kept.sort((a, b) => (order.get(a.evidence.filePath) ?? Infinity) - (order.get(b.evidence.filePath) ?? Infinity) || a.evidence.startLine - b.evidence.startLine);
  return { hits: withoutNameLists(kept, files, catalog.candidates), decisions, catalog };
}

/** The occurrences of each file by line, so a field reads the ones on its own lines. */
function hitLinesOf(hits: readonly PiiSignalHit[]): Map<string, LineIndex<PiiSignalHit>> {
  const byFile = new Map<string, PiiSignalHit[]>();
  for (const hit of hits) {
    const list = byFile.get(hit.evidence.filePath) ?? [];
    list.push(hit);
    byFile.set(hit.evidence.filePath, list);
  }
  return new Map([...byFile].map(([file, list]) => [file, new LineIndex(list, (hit) => hit.evidence)] as const));
}

/**
 * Drops the occurrences on lines that only list field names (patterns/name-list-lines.rules.yaml), but only an
 * occurrence of a field that a declaration elsewhere carries: the list repeats it, and where no declaration is
 * found the list stays the only evidence.
 */
function withoutNameLists(hits: PiiSignalHit[], files: FileInfo[], candidates: readonly ColumnCandidate[]): PiiSignalHit[] {
  const lists = new Map<string, Set<number>>();
  const listLines = (file: FileInfo): Set<number> => {
    let found = lists.get(file.path);
    if (!found) {
      found = nameListLines(file.path, file.content.split("\n"));
      lists.set(file.path, found);
    }
    return found;
  };
  const filesByPath = new Map(files.map((file) => [file.path, file] as const));
  const onList = (hit: PiiSignalHit): FileInfo | undefined => {
    const file = filesByPath.get(hit.evidence.filePath);
    return file && hit.evidence.startLine === hit.evidence.endLine && listLines(file).has(hit.evidence.startLine) ? file : undefined;
  };
  const listed = hits.filter((hit) => onList(hit) !== undefined);
  if (listed.length === 0) return hits;
  const declared = new Map<string, ColumnCandidate[]>();
  for (const candidate of candidates) {
    for (const name of new Set([candidate.column, candidate.property ?? candidate.column])) {
      const key = name.toLowerCase();
      const list = declared.get(key) ?? [];
      list.push(candidate);
      declared.set(key, list);
    }
  }
  const byFile = new Map<string, PiiSignalHit[]>();
  for (const hit of hits) {
    if (onList(hit)) continue;
    const list = byFile.get(hit.evidence.filePath) ?? [];
    list.push(hit);
    byFile.set(hit.evidence.filePath, list);
  }
  const carriesDeclaration = (hit: PiiSignalHit, candidate: ColumnCandidate): boolean =>
    (byFile.get(candidate.file) ?? []).some((other) => other.id === hit.id && other.evidence.startLine <= candidate.line && other.evidence.endLine >= candidate.line);
  const drop = new Set<PiiSignalHit>();
  for (const hit of listed) {
    const file = onList(hit);
    const text = file?.content.split("\n")[hit.evidence.startLine - 1] ?? "";
    const lower = text.toLowerCase();
    for (const [name, found] of declared) {
      if (!lower.includes(name) || !ruleCoversName(hit.id, name, [text])) continue;
      // A line the parsed store lists as a place of the field (a model's $fillable) is that field's own list: it stays,
      // whatever another table declares under the same name.
      if (found.some((candidate) => candidate.file === hit.evidence.filePath && candidate.line === hit.evidence.startLine)) continue;
      if (found.some((candidate) => carriesDeclaration(hit, candidate))) {
        drop.add(hit);
        break;
      }
    }
  }
  return hits.filter((hit) => !drop.has(hit));
}

function matchedHitsForFile(file: FileInfo): PiiSignalHit[] {
  const lines = file.content.split(/\r?\n/);
  const withGroup = (hit: PiiSignalHit): PiiSignalHit => {
    const found = qualify(lines[hit.evidence.endLine - 1] ?? "", hit.id);
    if (!found) return hit;
    return {
      ...hit,
      group: `${hit.id}:${found.qualifier}`,
      ...(found.fromReceiver ? { receiverNamesEntity: true } : {}),
      ...(found.weak ? { weakName: true } : {}),
    };
  };
  const stripped = stripCommentsForLanguage(file.content, file.language);
  const rawHits = matchPiiSignalsInFile({ filePath: file.path, content: file.content });
  if (stripped === file.content) {
    return rawHits.map((hit) => withGroup({ ...hit, location: "code" as const }));
  }
  const codeKeys = new Set(
    matchPiiSignalsInFile({ filePath: file.path, content: stripped }).map(
      (hit) => `${hit.id}:${hit.evidence.endLine}`,
    ),
  );
  const comments = new CommentLines(file.content, stripped);
  const declaredByLine = new Map<number, Map<string, string>>();
  const declaredIn = (line: number): Map<string, string> => {
    let declared = declaredByLine.get(line);
    if (!declared) {
      declared = conceptsDeclaredInComment(
        lines[line - 1] ?? "",
        file.path,
        file.language,
        rawHits.filter((hit) => hit.evidence.endLine === line && !hit.evidence.reason.includes(" alias:")).map((hit) => hit.id),
      );
      declaredByLine.set(line, declared);
    }
    return declared;
  };
  return rawHits.map((hit) => {
    if (!codeKeys.has(`${hit.id}:${hit.evidence.endLine}`)) {
      const declaredBy = declaredIn(hit.evidence.endLine).get(hit.id);
      return { ...hit, location: "comment" as const, ...(declaredBy ? { declaredBy } : {}) };
    }
    const commentContext = comments.context(hit.evidence.startLine, hit.evidence.endLine);
    return withGroup({ ...hit, location: "code" as const, ...(commentContext ? { commentContext } : {}) });
  });
}

/**
 * Load the tree-sitter engine used for occurrence declarations. A failure to load leaves
 * the engine off: hits simply carry no declaration.
 */
export async function ensureDeclarationEngine(): Promise<void> {
  try {
    await initAnalysisEngine(LANGUAGE_PACKS);
  } catch {
    /* declarations are optional */
  }
}

/**
 * Match personal-data signals from an already-ingested file set.
 * Used when the orchestrator scan has already walked the repository tree.
 */
export function buildPersonalDataInventoryFromIngest(
  files: FileInfo[],
  ingestOutcomes: PathEligibilityOutcome[],
  schemaFiles: readonly SchemaFile[] = [],
): PersonalDataInventory {
  const functions: ConceptFunctionIndex = new Map();
  const classes: ClassIndex = new Map();
  // Every class or interface declared anywhere in the repository, found by keyword so the
  // index is complete before the first file is analyzed.
  const declared = new Set<string>();
  for (const file of files) {
    for (const match of file.content.matchAll(/\b(?:class|interface)\s+([A-Z][A-Za-z0-9_]*)/g)) declared.add(match[1]);
  }
  const pending = files.flatMap((file) => annotatedHitsForFile(file, functions, classes, declared));
  const decided = withFieldDecisions(withColumns(withCallLinks(pending, functions, classes), files, schemaFiles), files, schemaFiles);
  const grouped = assignDeclarationGroups(decided.hits);
  // Optional data-item labels from a classifier: DATAPARADE_GROUP_LABELS names a JSON file
  // mapping group names to data-item keys.
  const labelsPath = process.env.DATAPARADE_GROUP_LABELS;
  const hits = labelsPath
    ? applyGroupLabels(grouped, JSON.parse(readFileSync(labelsPath, "utf8")) as Record<string, string>)
    : grouped;

  return {
    hits,
    fieldDecisions: decided.decisions,
    ...(decided.catalog ? { storedCatalog: decided.catalog } : {}),
    files,
    ingestOutcomes,
  };
}

/**
 * Ingest and match personal-data signals once per repository root.
 * Layer projections and per-layer eligibility ledgers derive from this inventory.
 */
export async function buildPersonalDataInventory(
  rootPath: string,
): Promise<PersonalDataInventory> {
  await ensureDeclarationEngine();
  const ingestResult = await ingestFileSystemWithOutcomes(rootPath);
  return buildPersonalDataInventoryFromIngest(
    ingestResult.files,
    ingestResult.outcomes,
    await readSchemaFiles(rootPath),
  );
}
