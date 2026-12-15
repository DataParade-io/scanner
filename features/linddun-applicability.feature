@linddun
Feature: LINDDUN applicability per DFD element

  The LINDDUN pass (Jira DATAP-575) reads the components and data flows of a diagram and tags
  the LINDDUN categories that code can show: Linking, Identifying, Data disclosure, and a
  partial Detecting. Unawareness, Non-compliance and Non-repudiation cannot be read from code,
  so the pass records them as unknown threats that carry the interview question, and never lists
  them in an element's LINDDUN categories. The records follow the ontology 0.9.0
  LinddunThreat: a rule deduced them from diagram properties (source "derived"), nobody has
  triaged them (triage status "proposed"), and they cite the properties that made them apply.
  Every threat status is unknown: there are no LINDDUN control rules yet. The graph is synthetic.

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
    Given the synthetic flow "f1" from "api" to "orders-db" carrying "pd:EmailAddress"
    When the LINDDUN pass runs
    Then "f1" has the LINDDUN categories "I"
    And the LINDDUN threat "I" on "f1" has status "unknown", triage status "proposed" and source "derived"
    And the LINDDUN threat "I" on "f1" cites "dataFlow[f1].dataCategories = pd:EmailAddress"

  Scenario: Property paths name an element by its stable key
    Given the synthetic flow "f1" with stable key "flow_0123456789ab" from "api" to "orders-db" carrying "pd:EmailAddress"
    When the LINDDUN pass runs
    Then the LINDDUN threat "I" on "f1" cites "dataFlow[flow_0123456789ab].dataCategories = pd:EmailAddress"

  Scenario: The same join key sent to two stores or third parties is Linking
    Given the synthetic flow "f1" from "api" to "orders-db" carrying "pd:EmailAddress"
    And the synthetic flow "f2" from "api" to "mailer" carrying "pd:EmailAddress"
    When the LINDDUN pass runs
    Then "f1" has the LINDDUN categories "L, I"
    And "f2" has the LINDDUN categories "L, I, Dd"
    And "orders-db" has the LINDDUN categories "L"
    And "mailer" has the LINDDUN categories "L"

  Scenario: An IP address is a join key, and identifies only together with other personal data
    Given the synthetic flow "f1" from "api" to "orders-db" carrying "pd:IPAddress"
    And the synthetic flow "f2" from "web" to "analytics" carrying "pd:IPAddress"
    And the synthetic flow "f3" from "web" to "api" carrying "pd:IPAddress, pd:PhysicalAddress"
    When the LINDDUN pass runs
    Then "f1" has the LINDDUN categories "L"
    And "f2" has the LINDDUN categories "L, D, Dd"
    And "f3" has the LINDDUN categories "I"

  Scenario: Personal data to a third party is Data disclosure
    Given the synthetic flow "f1" from "api" to "mailer" carrying "pd:BirthDate"
    When the LINDDUN pass runs
    Then "f1" has the LINDDUN categories "Dd"
    And the LINDDUN threat "Dd" on "f1" cites "component[mailer].type = third_party"

  Scenario: Personal data across any trust boundary, internal ones too, is Data disclosure
    Given "api" is inside a "service" boundary and "orders-db" inside a "data_store" boundary
    And the synthetic flow "f1" from "api" to "orders-db" carrying "pd:BirthDate"
    When the LINDDUN pass runs
    Then "f1" has the LINDDUN categories "Dd"
    And the LINDDUN threat "Dd" on "f1" cites "boundary[service:api].kind = service"
    And the LINDDUN threat "Dd" on "f1" cites "boundary[data_store:orders-db].kind = data_store"
    And "orders-db" does not have the LINDDUN category "Dd"

  Scenario: Detecting is tagged only from a device signal sent to a third party, and is partial
    Given the synthetic flow "f1" from "web" to "analytics" carrying "pd:IPAddress"
    And the synthetic flow "f2" from "web" to "api" carrying "pd:IPAddress"
    When the LINDDUN pass runs
    Then "f1" has the LINDDUN categories "D, Dd"
    And "f2" has no LINDDUN element
    And the LINDDUN rules list "D" as partial

  Scenario: Unawareness, Non-compliance and Non-repudiation are unknown threats with an interview question
    Given the synthetic flow "f1" from "customer" to "api" carrying "pd:EmailAddress"
    When the LINDDUN pass runs
    Then no LINDDUN categories list "U", "Nc" or "Nr"
    And "customer" has unknown LINDDUN threats with an interview question for "U"
    And "api" has unknown LINDDUN threats with an interview question for "Nr"
    And the whole diagram has unknown LINDDUN threats with an interview question for "Nc"

  Scenario: No personal data, no LINDDUN records
    Given the synthetic flow "f1" from "api" to "mailer" carrying ""
    When the LINDDUN pass runs
    Then the LINDDUN pass returns nothing
