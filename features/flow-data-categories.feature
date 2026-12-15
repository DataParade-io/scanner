@flow-data-categories
Feature: Flows between components carry the data categories they send

  A change set that shows a new connection, such as "backend to Stripe", must also show
  which data that connection sends (Jira DATAP-856). Intra-component lineage already names
  the categories of the code at its evidence line. A flow between two components gets its
  categories the same way, from the code that sends the data: the request window around
  each call, or, when the evidence is an SDK import, the calls that use what it imports.
  Comments and docstrings are not read. An empty list means no category was seen.

  Scenario: An SDK call and an HTTP call to third parties carry the categories of their arguments
    Given the flow-data-categories fixture
    When it is scanned without AI inference
    Then the flow to "Stripe" has the data categories "pd:EmailAddress, pd:PhysicalAddress, pd:TelephoneNumber"
    And the flow to "Sendgrid" has the data categories "dpx:FirstName, pd:EmailAddress"

  Scenario: A chat completion through a client built at module level carries the conversation
    Given the flow-payload-categories fixture
    When it is scanned without AI inference
    Then the flow to "Mistral" has the data categories "pd:Communication"

  Scenario: A message sent to a chat API carries the message
    Given the flow-payload-categories fixture
    When it is scanned without AI inference
    Then the flow to "Telegram" has the data categories "pd:Communication"

  Scenario: An event sent to a vendor carries the email, the IP address and the user agent it names
    Given the flow-payload-categories fixture
    When it is scanned without AI inference
    Then the flow to "Segment" has the data categories "pd:DeviceBased, pd:EmailAddress, pd:IPAddress"

  Scenario: An error message in the code around a lookup is not message content
    Given the flow-payload-categories fixture
    When it is scanned without AI inference
    Then the flow to "Hubspot" has no data categories
