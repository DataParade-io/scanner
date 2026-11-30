import type { ContractScenario } from "../types";
import { finding, positiveCase, scanResult } from "../harness";

export const duplicateFindingsScenarios: ContractScenario[] = [
  {
    name: "duplicate findings matching one gold row leave assignment ambiguous",
    cases: [
      positiveCase("gold-email", "occurrences", "occurrence:pd:EmailAddress", "src/app.yml", 1, 1, [
        "pd:EmailAddress",
      ]),
    ],
    scanResults: [
      scanResult(
        [
          finding("occurrence:pd:EmailAddress", "src/app.yml", 1, 1, ["pd:EmailAddress"], "occurrences"),
          finding("occurrence:pd:EmailAddress", "src/app.yml", 1, 1, ["pd:EmailAddress"], "occurrences"),
        ],
        "occurrences",
      ),
    ],
    expect: {
      evaluablePositives: 1,
      matchedPositives: 0,
      matchedWithCorrectLabels: 0,
      recall: 0,
      caseChecks: [
        { caseId: "gold-email", unread: false, matched: false, labelsCorrect: false },
      ],
    },
  },
];
