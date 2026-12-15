/**
 * The file and the Markdown summary of one flow backward trace (`flow-backtrace/1`).
 * The aggregates are computed from the per-flow records, so the Markdown can be rebuilt from the JSON.
 */
import {
  FIRST_BREAKS,
  DATA_NEAR_LINES,
  FLOW_BACKTRACE_SCHEMA,
  FP_BUCKETS,
  SUSPICIOUS_CODES,
  blockingCategories,
  blockingComponents,
  countByFirstBreak,
  linkMechanisms,
  type BacktraceRecord,
  type BlockingCategory,
  type BlockingComponent,
  type FalsePositiveRecord,
  type FirstBreak,
  type LinkMechanismCount,
  type Loc,
} from "./flow-backtrace";
import type { FlowFunnel } from "./flow-funnel";
import type { FlowMismatchTotals } from "./flow-mismatches";

export interface BacktraceFile {
  schema: typeof FLOW_BACKTRACE_SCHEMA;
  set: string;
  generated_at: string;
  scanner_commit: string;
  dirty: boolean;
  /** The scorer's own totals for the data-flows layer; `gold` and `matched` here equal the scorecard's. */
  scorer_totals: FlowMismatchTotals;
  totals: { gold: number; matched: number; missed: number; recall: number | null };
  by_first_break: Record<FirstBreak | "matched", number>;
  /** Flow funnel (compass metrics; the strict match stays the headline). */
  funnel: FlowFunnel;
  by_packet: Array<{ packet: string; gold: number; matched: number; by_first_break: Partial<Record<FirstBreak, number>> }>;
  blocking_components: BlockingComponent[];
  blocking_categories: BlockingCategory[];
  link_mechanisms: LinkMechanismCount[];
  suspicious_matches: Record<string, number>;
  false_positives: {
    total: number;
    by_bucket: Record<string, number>;
    by_packet: Array<{ packet: string; total: number; by_bucket: Record<string, number> }>;
    by_rule: Array<{ rule: string; count: number }>;
    items: FalsePositiveRecord[];
  };
  flows: BacktraceRecord[];
}

function tally<T>(items: T[], key: (item: T) => string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const item of items) out[key(item)] = (out[key(item)] ?? 0) + 1;
  return out;
}

export function buildBacktraceFile(input: {
  set: string;
  scannerCommit: string;
  dirty: boolean;
  generatedAt: string;
  records: BacktraceRecord[];
  falsePositives: FalsePositiveRecord[];
  totals: FlowMismatchTotals;
  funnel: FlowFunnel;
}): BacktraceFile {
  const { records, falsePositives } = input;
  const matched = records.filter((record) => record.matched).length;
  const packets = [...new Set(records.map((record) => record.packet))].sort();
  const byPacket = packets.map((packet) => {
    const own = records.filter((record) => record.packet === packet);
    const breaks: Partial<Record<FirstBreak, number>> = {};
    for (const record of own) if (!record.matched && record.first_break) breaks[record.first_break] = (breaks[record.first_break] ?? 0) + 1;
    return { packet, gold: own.length, matched: own.filter((record) => record.matched).length, by_first_break: breaks };
  });
  const suspicious: Record<string, number> = {};
  for (const record of records) for (const flag of record.suspicious) suspicious[flag.code] = (suspicious[flag.code] ?? 0) + 1;
  const fpPackets = [...new Set(falsePositives.map((fp) => fp.packet))].sort();
  const rules = tally(falsePositives.filter((fp) => fp.rules.length > 0), (fp) => fp.rules[0]!);
  return {
    schema: FLOW_BACKTRACE_SCHEMA,
    set: input.set,
    generated_at: input.generatedAt,
    scanner_commit: input.scannerCommit,
    dirty: input.dirty,
    scorer_totals: input.totals,
    totals: { gold: records.length, matched, missed: records.length - matched, recall: records.length === 0 ? null : matched / records.length },
    by_first_break: countByFirstBreak(records),
    funnel: input.funnel,
    by_packet: byPacket,
    blocking_components: blockingComponents(records),
    blocking_categories: blockingCategories(records),
    link_mechanisms: linkMechanisms(records),
    suspicious_matches: suspicious,
    false_positives: {
      total: falsePositives.length,
      by_bucket: tally(falsePositives, (fp) => fp.bucket),
      by_packet: fpPackets.map((packet) => {
        const own = falsePositives.filter((fp) => fp.packet === packet);
        return { packet, total: own.length, by_bucket: tally(own, (fp) => fp.bucket) };
      }),
      by_rule: Object.entries(rules)
        .map(([rule, count]) => ({ rule, count }))
        .sort((a, b) => b.count - a.count || a.rule.localeCompare(b.rule))
        .slice(0, 15),
      items: falsePositives,
    },
    flows: records,
  };
}

const pct = (n: number, d: number) => (d === 0 ? "n/a" : `${((n / d) * 100).toFixed(1)}%`);
const cell = (value: string | number) => String(value).replace(/\|/g, "\\|");
const where = (loc: Loc | null) => (loc ? `${loc.file_path}:${loc.start_line}` : "no location");

/** Markdown table; columns from `rightFrom` on are right-aligned (numbers). */
function textTable(header: string[], rows: Array<Array<string | number>>, rightFrom: number, rightTo: number = Number.POSITIVE_INFINITY): string {
  const right = (i: number) => i >= rightFrom && i <= rightTo;
  return [`| ${header.join(" | ")} |`, `| ${header.map((_, i) => (right(i) ? "---:" : "---")).join(" | ")} |`, ...rows.map((row) => `| ${row.map(cell).join(" | ")} |`)].join("\n");
}

const table = (header: string[], rows: Array<Array<string | number>>) => textTable(header, rows, 1);

const BREAK_MEANING: Record<FirstBreak, string> = {
  source_missing: "no predicted component for the gold source",
  source_identity: "a predicted component for the source, with another identity",
  sink_missing: "no predicted component for the gold sink",
  sink_identity: "a predicted component for the sink, with another identity",
  data_missing: "a gold category is named by no flow, data item or occurrence at the flow's lines",
  data_wrong_category: "the lines hold data items or occurrences, but under other categories, and no flow there carries the category",
  link_missing: "endpoints and data are there, no predicted flow between them at the lines",
  link_wrong_direction: "the predicted flow runs from the gold sink to the gold source",
  link_wrong_categories: "a predicted flow with the right endpoints lacks a gold category",
  link_wrong_type: "a predicted flow with the right endpoints has another flow type",
  scorer_or_label: "everything is present and the flow still did not match (assignment, endpoint key or vendor)",
  out_of_scope: "the scanner never read the evidence file",
};

export function formatBacktraceMarkdown(file: BacktraceFile, options: { topComponents?: number } = {}): string {
  const top = options.topComponents ?? 20;
  const lines: string[] = [];
  const t = file.totals;
  lines.push(`# Flow backward trace: ${file.set}`);
  lines.push("");
  lines.push(`Scanner commit \`${file.scanner_commit.slice(0, 8)}\`${file.dirty ? " (dirty tree)" : ""}, ${file.generated_at}. Schema \`${file.schema}\`.`);
  lines.push("");
  lines.push(`**${t.gold} gold flows, ${t.matched} matched (${pct(t.matched, t.gold)}), ${t.missed} missed.** Each missed flow is blamed on the first link of the chain that failed: source endpoint, sink endpoint, data, link, match. In-scope false positives: ${file.false_positives.total}.`);
  lines.push("");
  const unread = file.by_first_break.out_of_scope;
  if (file.scorer_totals.gold !== t.gold - unread || file.scorer_totals.matched !== t.matched) {
    lines.push(`Check failed: the scorer counts ${file.scorer_totals.gold} read gold flows and ${file.scorer_totals.matched} matched; the trace has ${t.gold - unread} and ${t.matched}.`);
    lines.push("");
  } else if (unread > 0) {
    lines.push(`${unread} gold flows are in files the scanner never read; the scorer leaves them out of its ${file.scorer_totals.gold}.`);
    lines.push("");
  }

  lines.push("## Missed flows by first break");
  lines.push("");
  const missed = t.missed;
  lines.push(
    textTable(
      ["First break", "Flows", "Share of missed", "Meaning"],
      FIRST_BREAKS.filter((key) => file.by_first_break[key] > 0).map((key) => [`\`${key}\``, file.by_first_break[key], pct(file.by_first_break[key], missed), BREAK_MEANING[key]]),
      1,
      2,
    ),
  );
  lines.push("");

  lines.push("## Flow funnel");
  lines.push("");
  lines.push(`${file.funnel.note} The strict match is the last gold stage.`);
  lines.push("");
  lines.push(`Gold flows (${file.funnel.gold.total}):`);
  lines.push("");
  lines.push(textTable(["Stage", "Flows", "Share"], file.funnel.gold.stages.map((s) => [s.label, s.count, s.share === null ? "n/a" : pct(s.count, file.funnel.gold.total)]), 1));
  lines.push("");
  const fg = file.funnel.gold;
  const ratio = (value: number | null) => (value === null ? "n/a" : `${(value * 100).toFixed(1)}%`);
  lines.push(`Category recall (partial credit): mean share of gold categories carried is ${ratio(fg.category_recall_all)} over all gold flows and ${ratio(fg.category_recall_located)} over the located flows; ${fg.all_categories_present} located flows carry every gold category.`);
  lines.push("");
  lines.push(`Predicted flows in fully labelled scopes (${file.funnel.predicted.total}, matched flows plus in-scope false positives):`);
  lines.push("");
  lines.push(textTable(["Stage", "Flows", "Share"], file.funnel.predicted.stages.map((s) => [s.label, s.count, s.share === null ? "n/a" : pct(s.count, file.funnel.predicted.total)]), 1));
  lines.push("");
  lines.push(`Category precision: mean share of a predicted flow's categories that its gold flow has is ${ratio(file.funnel.predicted.category_precision_all)} over all predicted flows and ${ratio(file.funnel.predicted.category_precision_located)} over the located ones.`);
  lines.push("");

  const used = FIRST_BREAKS.filter((key) => file.by_first_break[key] > 0);
  lines.push("## By packet");
  lines.push("");
  lines.push(
    table(
      ["Packet", "Gold", "Matched", ...used.map((key) => key)],
      file.by_packet.map((row) => [row.packet, row.gold, row.matched, ...used.map((key) => row.by_first_break[key] ?? 0)]),
    ),
  );
  lines.push("");

  lines.push(`## Top ${top} components that block gold flows`);
  lines.push("");
  lines.push("Missing or misidentified endpoint components, by the gold flows that fail at them (source or sink; a flow with both ends failing counts for both). A component with a gold record shows its record's lines; with no component record (the data-flows development set), the test is a predicted component of the flow's type, and the lines are the first blocked flow's evidence.");
  lines.push("");
  const components = file.blocking_components.slice(0, top);
  lines.push(
    textTable(
      ["#", "Component", "Identity", "Packet", "File:line", "State", "Predicted instead", "Flows blocked", "First break"],
      components.map((c, index) => [index + 1, c.name ?? "(type level)", c.identity, c.packet, where(c.evidence), c.status === "missing" ? "missing" : c.status === "mixed" ? "mixed" : "identity", c.predicted_as.join(", ") || "-", c.flows_blocked, c.first_break_flows]),
      7,
    ),
  );
  lines.push("");
  const blockedTotal = new Set(file.blocking_components.flatMap((c) => c.gold_flow_ids.map((id) => `${c.packet}/${id}`))).size;
  lines.push(`${file.blocking_components.length} components block ${blockedTotal} gold flows in all; the table lists the first ${components.length}.`);
  lines.push("");

  lines.push("## Data categories that block flows");
  lines.push("");
  lines.push(`Gold categories not named at the flow's lines (overlapping them, or in the same file within ${DATA_NEAR_LINES} lines) by a predicted flow, an occurrence or a data item, over missed flows. \`First break\` counts flows where the data step is the first break; \`Elsewhere\` counts failures where the category does exist in the same file farther away.`);
  lines.push("");
  const pairs = file.flows.flatMap((flow) => flow.chain.data.categories);
  const namedBy = (layer: string) => pairs.filter((c) => c.named_by.includes(layer as (typeof c.named_by)[number])).length;
  const flowOnly = pairs.filter((c) => c.named_by.length === 1 && c.named_by[0] === "flow").length;
  lines.push(
    `Of ${pairs.length} (gold flow, category) pairs, ${namedBy("flow")} are named by the flow layer, ${namedBy("occurrences")} by the occurrence layer and ${namedBy("data-items")} by the data-item layer (a pair can be named by several); ${flowOnly} are named by the flow layer alone.`,
  );
  lines.push("");
  const nearOnly = file.flows.filter((flow) => flow.chain.data.categories.some((c) => c.near_only)).length;
  lines.push(`${nearOnly} of ${file.flows.length} gold flows pass the data step only through items near the lines, none overlapping them.`);
  lines.push("");
  lines.push(
    textTable(
      ["Category", "Flows failed", "First break", "Missing", "Wrong category", "Elsewhere"],
      file.blocking_categories.slice(0, 15).map((c) => [c.category, c.flows_failed, c.first_break_flows, c.missing, c.wrong_category, c.elsewhere_in_file]),
      1,
    ),
  );
  lines.push("");

  lines.push("## Link mechanisms");
  lines.push("");
  lines.push("What the link step found for missed flows. `Flows` counts flows whose endpoints both matched; `Gated` counts flows with this mechanism that an earlier link already stopped (fix the endpoints first and these show up here).");
  lines.push("");
  lines.push(
    textTable(
      ["Mechanism", "Flows", "First break", "Gated", "Gold flow types", "Rules of the predicted flow"],
      file.link_mechanisms.slice(0, 15).map((m) => [m.mechanism.replace(/\|/g, "/"), m.flows, m.first_break_flows, m.gated_by_earlier, m.example_flow_types.join(", ") || "-", m.example_rules.join(", ") || "-"]),
      1,
      3,
    ),
  );
  lines.push("");

  const flagged = SUSPICIOUS_CODES.filter((code) => (file.suspicious_matches[code] ?? 0) > 0);
  lines.push("## Matched flows to check");
  lines.push("");
  if (t.matched === 0) {
    lines.push("No flow matched.");
  } else {
    lines.push(`Of ${t.matched} matched flows, flagged for what makes the match less solid than it looks (a flow can carry several flags):`);
    lines.push("");
    lines.push(textTable(["Flag", "Matched flows"], flagged.map((code) => [`\`${code}\``, file.suspicious_matches[code] ?? 0]), 1));
  }
  lines.push("");

  lines.push("## False positives");
  lines.push("");
  lines.push("Scanner flows in the layer scope that matched no gold flow, bucketed by the first reason that holds.");
  lines.push("");
  lines.push(textTable(["Bucket", "Flows"], FP_BUCKETS.filter((b) => (file.false_positives.by_bucket[b] ?? 0) > 0).map((b) => [`\`${b}\``, file.false_positives.by_bucket[b] ?? 0]), 1));
  lines.push("");
  const usedBuckets = FP_BUCKETS.filter((b) => (file.false_positives.by_bucket[b] ?? 0) > 0);
  if (usedBuckets.length > 0) {
    lines.push(table(["Packet", "Total", ...usedBuckets], file.false_positives.by_packet.map((row) => [row.packet, row.total, ...usedBuckets.map((b) => row.by_bucket[b] ?? 0)])));
    lines.push("");
  }
  if (file.false_positives.by_rule.length > 0) {
    lines.push("Rules behind the false positives (first rule of the flow):");
    lines.push("");
    lines.push(textTable(["Rule", "Flows"], file.false_positives.by_rule.map((r) => [r.rule, r.count]), 1));
    lines.push("");
  }

  lines.push("## How to read this");
  lines.push("");
  lines.push("- Source and sink are tested first. With a gold component record for the endpoint (main set), the test is the component layer's own verdict on that record; `identity` means a predicted component sits at the record's lines with another identity. Without one (the data-flows development set), the test is a predicted component with the flow identity of the endpoint (vendor too, when the gold asserts one); `identity` means components exist in the flow's file with other identities, or the same identity with another vendor.");
  lines.push("- Data is tested at the flow's evidence lines (overlapping, or in the same file within "+DATA_NEAR_LINES+" lines, because the evidence is often the statement that writes the data and the names sit just above it), against predicted occurrences, data items and the categories carried by predicted flows at those lines, by exact category or (for occurrences and data items) a more specific child. The data step counts categories carried by the flow layer, because the scorer judges flows by their own categories (decided 2026-12-15); each found category reports which layer named it. A wrong category needs an occurrence or data item on the very lines.");
  lines.push("- Link is tested at the flow's lines, with the scorer's own stage attribution for the pairs it finds. `link_wrong_type` is a separate break from the list in the task: it is the case of the right endpoints and categories with another flow type, which the scorer reports as the `semantic_classification` stage.");
  lines.push("- `out_of_scope` is a gold flow in a file the scanner never read (the layer ledger), which cannot be scored either way.");
  lines.push("");
  return `${lines.join("\n")}\n`;
}
