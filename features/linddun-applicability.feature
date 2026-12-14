@linddun
Feature: LINDDUN applicability per DFD element

  The LINDDUN pass (Jira DATAP-575) reads the components and data flows of a scan and tags
  the LINDDUN categories that code can show: Linking, Identifying, Data disclosure, and a
  partial Detecting. Unawareness, Non-compliance and Non-repudiation cannot be read from code,
  so the pass hands them to the interview as gaps. Every tagged threat has status unknown:
  the scanner has no LINDDUN control rules, so it never says a threat is mitigated or open.
  The graph here is synthetic.

  Background:
    Given the synthetic LINDDUN components:
      | id        | name      | type        | subType   |
      | customer  | Customer  | actor       | customer  |
      | web       | Web app   | asset       | frontend  |
      | api       | API       | asset       | service   |
      | orders-db | Orders DB | asset       | database  |
      | mailer    | Mailer    | third_party | email     |
      | analytics | Analytics | third_party | analytics |

  Scenario: A direct identifier in a flow makes the flow Identifying
    Given the synthetic flow "f1" from "api" to "orders-db" carrying "pd:EmailAddress" at "src/orders.ts:12"
    When the LINDDUN pass runs
    Then "f1" has the LINDDUN threats "I"
    And the LINDDUN threat "I" on "f1" has status "unknown", source "scan" and evidence "pd:EmailAddress at src/orders.ts:12"

  Scenario: The same join key sent to two stores or third parties is Linking
    Given the synthetic flow "f1" from "api" to "orders-db" carrying "pd:EmailAddress" at "src/orders.ts:12"
    And the synthetic flow "f2" from "api" to "mailer" carrying "pd:EmailAddress" at "src/mail.ts:4"
    When the LINDDUN pass runs
    Then "f1" has the LINDDUN threats "L, I"
    And "f2" has the LINDDUN threats "L, I, DD"
    And "orders-db" has the LINDDUN threats "L"
    And "mailer" has the LINDDUN threats "L"

  Scenario: Personal data to a third party is Data disclosure
    Given the synthetic flow "f1" from "api" to "mailer" carrying "pd:BirthDate" at "src/mail.ts:4"
    When the LINDDUN pass runs
    Then "f1" has the LINDDUN threats "DD"

  Scenario: Personal data across a trust boundary is Data disclosure
    Given "web" is inside a "browser" boundary and "api" inside a "service" boundary
    And the synthetic flow "f1" from "api" to "web" carrying "pd:BirthDate" at "src/profile.ts:22"
    When the LINDDUN pass runs
    Then "f1" has the LINDDUN threats "DD"

  Scenario: Detecting is tagged only from a device signal sent to a third party, and is partial
    Given the synthetic flow "f1" from "web" to "analytics" carrying "pd:IPAddress" at "web/track.ts:3"
    And the synthetic flow "f2" from "web" to "api" carrying "pd:IPAddress" at "web/api.ts:8"
    When the LINDDUN pass runs
    Then "f1" has the LINDDUN threats "D, DD"
    And "f2" has the LINDDUN threats ""
    And the LINDDUN rules list "D" as partial

  Scenario: Unawareness, Non-compliance and Non-repudiation are interview gaps, not threats
    Given the synthetic flow "f1" from "customer" to "api" carrying "pd:EmailAddress" at "src/signup.ts:14"
    When the LINDDUN pass runs
    Then no LINDDUN threat is "U", "Nc" or "Nr"
    And "f1" has the LINDDUN interview gaps "Nc"
    And "customer" has the LINDDUN interview gaps "U"
    And "api" has the LINDDUN interview gaps "Nr"

  Scenario: No personal data, no LINDDUN records
    Given the synthetic flow "f1" from "api" to "mailer" carrying "" at "src/ping.ts:1"
    When the LINDDUN pass runs
    Then the LINDDUN pass returns no elements
