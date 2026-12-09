# Personal-data taxonomy: W3C DPV

The scanner names personal data with one vocabulary, built on the
[W3C Data Privacy Vocabulary](https://w3id.org/dpv) (DPV 2.3) and its personal-data
extension [DPV-PD](https://w3id.org/dpv/pd). DPV's categories are the top of the hierarchy;
the scanner's more specific types sit beneath them. This replaced the scanner's own snake_case
names (`email`, `user_email`, `email_address`, `phone_number`, …) in DATAP-947. There are no
aliases: the old names are gone.

The taxonomy is data: [`patterns/personal-data-taxonomy.yaml`](../patterns/personal-data-taxonomy.yaml).
[`src/pii-signals/personal-data-taxonomy.ts`](../src/pii-signals/personal-data-taxonomy.ts)
loads and validates it and gives each concept's IRI and ancestry.

## Names

Every personal-data type is written as a compact IRI (CURIE): a prefix, a colon and a
PascalCase local name.

| Prefix | Namespace IRI | Holds |
| --- | --- | --- |
| `dpv` | `https://w3id.org/dpv#` | Only the root, `dpv:PersonalData`. |
| `pd` | `https://w3id.org/dpv/pd#` | DPV-PD concepts, with DPV's own term names. |
| `dpx` | `https://dataparade.io/ns/dpx#` | Our extension concepts, each beneath a DPV concept. |

A concept's IRI is the namespace followed by the local name: `pd:EmailAddress` is
`https://w3id.org/dpv/pd#EmailAddress`, `dpx:FirstName` is
`https://dataparade.io/ns/dpx#FirstName`. The `dpx` IRIs are identifiers; nothing is served
at them yet.

These names appear unchanged in the scan output:

- `dataCategories` on data flows (`dataflow.json`, and `facts.json` in the CLI);
- data item ids (`data_item:pd:EmailAddress`), occurrence ids
  (`occurrence:pd:EmailAddress:<file>:<line>`) and occurrence and data item `labels`;
- data item group ids, which start with the type (`pd:EmailAddress:customer`,
  `pd:EmailAddress@src/a.js:12#email`);
- the `concept` of each detector rule in `patterns/pii-signals.rules.yaml` and the concept
  ids in `patterns/concept-profiles.yaml`.

A detector rule's `concept` is the type it detects (its rule id is `pii-signals/<name>`, as for
every rule pack). Each rule also lists `name_words` (`email`;
`phone`, `number`): the words source identifiers use for the type. Grouping and column
matching find compound names such as `customer_email` by those words, never by the CURIE.

## The DPV subset we use

Only the concepts below are in the taxonomy. Parents are DPV's; where DPV gives a concept
more than one parent, the taxonomy keeps one, noted in the last column.

| Concept | Parent | Detected by a rule | Note |
| --- | --- | --- | --- |
| `pd:External` | `dpv:PersonalData` | | |
| `pd:Identifying` | `pd:External` | | |
| `pd:Name` | `pd:Identifying` | | |
| `pd:Username` | `pd:Identifying` | yes | |
| `pd:UID` | `pd:Identifying` | | |
| `pd:OfficialID` | `pd:Identifying` | | |
| `pd:Passport` | `pd:OfficialID` | yes | |
| `pd:PhysicalCharacteristic` | `pd:External` | | |
| `pd:Age` | `pd:PhysicalCharacteristic` | | |
| `pd:BirthDate` | `pd:Age` | yes | |
| `pd:MedicalHealth` | `pd:External` | | DPV also: `dpv:SpecialCategoryPersonalData` |
| `pd:Tracking` | `dpv:PersonalData` | | |
| `pd:Contact` | `pd:Tracking` | | |
| `pd:EmailAddress` | `pd:Contact` | yes | |
| `pd:TelephoneNumber` | `pd:Contact` | yes | |
| `pd:Location` | `pd:Tracking` | | |
| `pd:PhysicalAddress` | `pd:Location` | yes | DPV also: `pd:Contact` |
| `pd:Street` | `pd:PhysicalAddress` | | |
| `pd:PostalCode` | `pd:PhysicalAddress` | | |
| `pd:City` | `pd:PhysicalAddress` | | |
| `pd:Region` | `pd:PhysicalAddress` | | |
| `pd:Residency` | `pd:Location` | | |
| `pd:DeviceBased` | `pd:Tracking` | | |
| `pd:IPAddress` | `pd:DeviceBased` | | |
| `pd:Internal` | `dpv:PersonalData` | | |
| `pd:Authenticating` | `pd:Internal` | | |
| `pd:Password` | `pd:Authenticating` | yes | |
| `pd:SecretText` | `pd:Authenticating` | | |
| `pd:Financial` | `dpv:PersonalData` | | |
| `pd:FinancialAccount` | `pd:Financial` | | |
| `pd:AccountIdentifier` | `pd:FinancialAccount` | | |
| `pd:FinancialAccountNumber` | `pd:AccountIdentifier` | yes | |
| `pd:BankAccount` | `pd:FinancialAccount` | | |
| `pd:PaymentCard` | `pd:FinancialAccount` | | flow category |
| `pd:PaymentCardNumber` | `pd:PaymentCard` | | DPV also: `pd:AccountIdentifier` |
| `pd:PaymentCardExpiry` | `pd:PaymentCard` | | |
| `pd:Transactional` | `pd:Financial` | | |
| `pd:Transaction` | `pd:Transactional` | | |
| `pd:Purchase` | `pd:Transactional` | | |
| `pd:Social` | `dpv:PersonalData` | | |
| `pd:Communication` | `pd:Social` | | |
| `pd:SocialMediaCommunication` | `pd:Communication` | | |
| `pd:Professional` | `pd:Social` | | |
| `pd:Salary` | `pd:Professional` | | |

Concepts with no rule are there because a data-flow category, the evaluation ground truth or
a consumer names them. Add a DPV concept only when something names it, and only with DPV's
own term name and parent.

## Our extension

DPV-PD stops short of some types the scanner detects. Those are `dpx:` concepts.

| Concept | Parent | Meaning |
| --- | --- | --- |
| `dpx:FirstName` | `pd:Name` | Given name or forename. |
| `dpx:LastName` | `pd:Name` | Family name or surname. |
| `dpx:FullName` | `pd:Name` | Whole name as one value, such as a display or legal name. |
| `dpx:SocialSecurityNumber` | `pd:OfficialID` | Social security or national insurance number. |
| `dpx:NationalIdentityNumber` | `pd:OfficialID` | Number of a national identity card or other government-issued identifier. |
| `dpx:DriversLicenseNumber` | `pd:OfficialID` | Number of a driving licence. |
| `dpx:TaxIdentificationNumber` | `pd:OfficialID` | Tax or VAT identification number. |
| `dpx:PasswordVerifier` | `pd:Authenticating` | Value derived from a password to check it: hash, salt or verifier. |
| `dpx:ClientSecret` | `pd:SecretText` | Secret an application uses to authenticate itself, such as an OAuth client secret. |
| `dpx:AccessToken` | `pd:Authenticating` | Bearer, API or refresh token that grants access on an individual's behalf. |
| `dpx:SessionToken` | `pd:Authenticating` | Session identifier or cookie that keeps an individual signed in. |
| `dpx:CardholderName` | `pd:PaymentCard` | Name printed on a payment card. |

Rules for an extension concept, which the loader checks:

1. Its parent is a concept in the taxonomy, and it has a DPV concept above it. It never sits
   at the top level, and a DPV concept never sits beneath it.
2. It has a one-line `definition`. DPV concepts have none, because DPV defines them.
3. Its local name never repeats a DPV term in the taxonomy. If DPV has the term, use DPV's.
4. Its name is PascalCase and says what the value is (`DriversLicenseNumber`, not
   `DriversLicense`).

When a later DPV release adds a term for one of ours, replace the `dpx:` concept with the DPV
term. That is a breaking change to the output, recorded in
[scan-output-changes.md](./scan-output-changes.md).

## Ancestry

A concept's ancestry runs from its top-level DPV category down to itself, without the
root:

```
dpx:FirstName      pd:External > pd:Identifying > pd:Name > dpx:FirstName
pd:EmailAddress    pd:Tracking > pd:Contact > pd:EmailAddress
pd:Password        pd:Internal > pd:Authenticating > pd:Password
```

Evaluation uses it for ancestor matches: a finding of `pd:PhysicalAddress` against gold that
says `pd:Street` is an ancestor match, not an exact one.

## What is not in the taxonomy

- Non-personal signals in `patterns/non-pii-signals.rules.yaml` (`auth_token`,
  `telemetry_event`, `prompt_input`, `file_content`, …). They describe what a third party
  receives that is not personal data.
- Non-personal third-party ground-truth categories (`telemetry`, `error_report`,
  `prompt_content`, `configuration`, …) in `tests/benchmark/third-party-labels.ts`.
- The `category` of a detector rule (`identifiers`, `profile_data`, `credentials`). It
  buckets `thirdPartyDataFlow.dataShared`; it is not a data type.
- Purposes. DPV has a purpose vocabulary too; the scanner does not use it yet.
