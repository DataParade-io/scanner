# [0.2.0](https://github.com/DataParade-io/scanner/compare/v0.1.0...v0.2.0) (2026-12-11)


### Bug Fixes

* **boundaries:** a server framework in a section outranks the route-handler frontend hint (DATAP-913) ([c7bcae3](https://github.com/DataParade-io/scanner/commit/c7bcae346ca73ef3465e492cbd5403a78687cf7a))
* **boundaries:** a server framework in a section outranks the route-handler frontend hint (DATAP-913) ([115eaae](https://github.com/DataParade-io/scanner/commit/115eaae78d11a1a029ca64abba24fd3be71d078a))
* **data-flow:** record producing rules on the MCP server node and its flow (DATAP-967) ([7ae8859](https://github.com/DataParade-io/scanner/commit/7ae8859b12db766ca74f69edee04604b0d350cdf))
* **dfd3:** drop arguable none labels, fix the Mistral flow source (DATAP-1001) ([41b94ef](https://github.com/DataParade-io/scanner/commit/41b94ef1a4f51a80a69f740d550719078eb55d8d))
* **dfd3:** read file_storage as a data store (DATAP-1001) ([f0dd8ec](https://github.com/DataParade-io/scanner/commit/f0dd8eca4f045baa43128d91d5ba9c7df3141d75))
* **patterns:** detect AI providers named by endpoint keys (DATAP-967) ([9e9c9d8](https://github.com/DataParade-io/scanner/commit/9e9c9d8563e4c9c796f39ac0aa9a37855e6a2735))


### Features

* **boundaries:** infer trust boundaries and compute crossings (DATAP-913) ([431fcb6](https://github.com/DataParade-io/scanner/commit/431fcb69577149e4e552e717518e13ea8946eeed))
* **boundaries:** infer trust boundaries and compute crossings (DATAP-913) ([4a198e6](https://github.com/DataParade-io/scanner/commit/4a198e6159e215d2ab218609e7bcd80d7a5f7b70))
* **boundaries:** server-only language files stay out of the browser; jobs and workers folders are workers (DATAP-913) ([de53b89](https://github.com/DataParade-io/scanner/commit/de53b897a26fdea3454777fcccab873ac2cefc92))
* **data-flow:** an MCP server node for sections that serve MCP (DATAP-967) ([da3f906](https://github.com/DataParade-io/scanner/commit/da3f9065831775de5c8c855877a0d6df579facf6))
* **dfd3:** code-derived component kinds, flow identity by kind, STRIDE v4 (DATAP-1001) ([61be84f](https://github.com/DataParade-io/scanner/commit/61be84ff0a5af0508decbc80b76178a5d779ce5c))
* **dfd3:** DFD3 kind per element and DFD3 kind as an eval property (DATAP-1001) ([9a60590](https://github.com/DataParade-io/scanner/commit/9a605906de7a7e4ea2a7f3ac1d42d91b5cd07436))
* **dfd3:** structural flow labels and endpoint pairing for the flow kind (DATAP-1001) ([025751b](https://github.com/DataParade-io/scanner/commit/025751b60cd4ba7d62baef9d9f2d1e143f5165ea))
* export the rule-pack readers for the CLI (DATAP-1009) ([ff9c2fd](https://github.com/DataParade-io/scanner/commit/ff9c2fddd3d04f78060742a4c292be5a0fecb3d0))
* **rules:** convert Terraform, CloudFormation and third-party tables to rules/v1 packs (DATAP-1007) ([9e9e3f8](https://github.com/DataParade-io/scanner/commit/9e9e3f870661f979319409901e87f3f3347b485d))
* **rules:** rules:compare shows which scan outputs a change altered (DATAP-1004) ([b9d11ab](https://github.com/DataParade-io/scanner/commit/b9d11ab4dfd394afab43336c58c71022bd72f5aa))
* **scanner:** read CloudFormation and SAM templates, draw Lambda invokes by function name (DATAP-967) ([d2866a7](https://github.com/DataParade-io/scanner/commit/d2866a730ba5fa79e1cc9873a94f33383b9ac4f2))
* **stride:** status rules for processes and data stores, client constructor timeouts (DATAP-977) ([6d5ed2b](https://github.com/DataParade-io/scanner/commit/6d5ed2beb46a97b2df5c45b4eb67368ed84ca938))


### Performance Improvements

* stop the nopcommerce scan hanging in personal-data matching ([27fdae6](https://github.com/DataParade-io/scanner/commit/27fdae6e19f4f6f4c7fdae4ed7e3b49d2e92888f))
