import type { ContractScenario } from "../types";
import { finding, positiveCase, scanResult } from "../harness";

export const observedTokenScenarios: ContractScenario[] = [
  {
    name: "observed subject name does not rescue identity mismatch in evaluateCanonical",
    cases: [
      positiveCase("gold-email", "occurrences", "occurrence:pd:EmailAddress", "src/app.yml", 4, 4, [
        "pd:EmailAddress",
      ], {
        subject: { key: "occurrence:pd:EmailAddress", name: "sharedLegacyName" },
      }),
    ],
    scanResults: [
      scanResult(
        [finding("occurrence:pd:Username", "src/app.yml", 4, 4, ["username"], "occurrences")],
        "occurrences",
      ),
    ],
    expect: {
      evaluablePositives: 1,
      matchedPositives: 0,
      recall: 0,
      caseChecks: [{ caseId: "gold-email", unread: false, matched: false }],
    },
  },
];
