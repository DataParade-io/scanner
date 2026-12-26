# Data flows label pass 6: fixtures cite the line that sends the data

Labels, one convention and the pins that follow. No scanner, rule-pack or scorer change. Packets: scanner-fixtures, scanner-fixtures-cross-file and scanner-fixtures-sdk-names.

Label pass 3 asked whether fixture labels that cite a client constructor should cite the call. Decided yes on 2026-12-25 by the lead; the owner has not reviewed the decision and can reverse it. The change comes from reading the code, not from scanner output.

| Record | Was | Now |
| --- | --- | --- |
| `scanner-fixtures-cerebras-flow`, `llm_router.py` | 7-10 | 21-24 |
| `scanner-fixtures-openrouter-flow`, `llm_router.py` | 12-15 | 21-24 |
| `scanner-fixtures-shopify-mcp-flow`, `storefront_mcp.py` | 16 | 21-27 |
| `scanner-fixtures-shopify-mcp-search-flow`, `storefront_mcp.py` | none | 19 (added: a second call in the function, no personal data) |
| `scanner-fixtures-cross-file-cerebras-flow`, `llm.py` | 7 | 12-15 |
| `scanner-fixtures-cross-file-openrouter-flow`, `llm.py` | 8 | 20-23 |
| `scanner-fixtures-sdk-names-gmail-flow`, `workspace_mail.py` | 15-16 | 16 |
| `scanner-fixtures-sdk-names-google-drive-flow`, `workspace_mail.py` | 23-27 | 24-27 |

Not moved, because no line in scope sends the data: the two Phoenix exporters (`tracing.py` 14-18, `tracing_setup.py` 12), the two Shopify tool connections given to an agent framework (`store_agent.py` 10, `store_tools.py` 15) and the Cerebras model given to one (`llm_kwargs.py` 20).

## Scores

Scanner: develop at `7e504e01`, unchanged. These three packets only, on top of label pass 5.

| | Before | After |
| --- | --- | --- |
| Recall | 13 of 20 (65.0%) | 8 of 21 (38.1%) |
| Precision (fully labelled files) | 13 of 19 (68.4%) | 8 of 19 (42.1%) |

The scores fall because the scanner cites the setup line for five of these flows: it finds the right vendor and data at a line that does not send anything. The old labels hid that.
