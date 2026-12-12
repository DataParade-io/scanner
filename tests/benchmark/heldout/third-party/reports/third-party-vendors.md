# Third-party vendor report

Version `third-party-report/1`. Review states counted: accepted, proposed, needs_adjudication. Recall counts a vendor only when the scanner reports it at a labelled manifest entry, import or call site; vendor recall counts it wherever it is reported; certain recall leaves out labels marked uncertain. Precision is vendor level, over in-scope predictions. Declared dependencies that send no data are listed apart and not scored.

| Packet | Gold | Predicted | Recall | Certain recall | Vendor recall | Precision | No SDK mapping | Raw HTTP missed | Provenance wrong | Declared only (reported) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| ai-chatbot | 10 | 1 | 0.0% | 0.0% | 0.0% | 0.0% | 9 | 1 | 0 | 0 (0) |
| casdoor | 20 | 5 | 25.0% | 25.0% | 25.0% | 100.0% | 9 | 6 | 0 | 1 (0) |
| dispatch | 13 | 11 | 53.8% | 50.0% | 53.8% | 63.6% | 5 | 1 | 0 | 0 (0) |
| huginn | 24 | 4 | 8.3% | 9.5% | 12.5% | 75.0% | 8 | 13 | 1 | 0 (0) |
| koel | 25 | 2 | 8.0% | 15.4% | 8.0% | 100.0% | 13 | 10 | 0 | 3 (0) |
| readthedocs | 10 | 3 | 30.0% | 42.9% | 30.0% | 100.0% | 2 | 5 | 0 | 1 (0) |
| taxonomy | 4 | 3 | 50.0% | 50.0% | 50.0% | 66.7% | 2 | 0 | 0 | 0 (0) |
| **All** | 106 | 29 | 19.8% | 25.3% | 20.8% | 75.9% | 48 | 36 | 1 | 5 (0) |

## Misses and false positives

### ai-chatbot

- miss `third_party:vercel` (both): no_sdk_mapping
- miss `third_party:moonshotai` (sdk): no_sdk_mapping, label uncertain
- miss `third_party:deepseek` (sdk): no_sdk_mapping, label uncertain
- miss `third_party:openai` (sdk): no_sdk_mapping, label uncertain
- miss `third_party:xai` (sdk): no_sdk_mapping, label uncertain
- miss `third_party:aws` (sdk): no_sdk_mapping, label uncertain
- miss `third_party:fireworks` (sdk): no_sdk_mapping, label uncertain
- miss `third_party:groq` (sdk): no_sdk_mapping, label uncertain
- miss `third_party:deepinfra` (sdk): no_sdk_mapping, label uncertain
- miss `third_party:open_meteo` (raw_http): raw_http_missed
- false positive `third_party:open-meteo`

### casdoor

- miss `third_party:airwallex` (raw_http): raw_http_missed
- miss `third_party:alipay` (sdk): no_sdk_mapping
- miss `third_party:wechat_pay` (sdk): no_sdk_mapping
- miss `third_party:paddle` (sdk): no_sdk_mapping
- miss `third_party:lemonsqueezy` (sdk): no_sdk_mapping
- miss `third_party:polar` (sdk): no_sdk_mapping
- miss `third_party:resend` (sdk): no_sdk_mapping
- miss `third_party:azure` (raw_http): raw_http_missed
- miss `third_party:microsoft` (both): no_sdk_mapping
- miss `third_party:gmail` (sdk): no_sdk_mapping
- miss `third_party:hcaptcha` (raw_http): raw_http_missed
- miss `third_party:google_recaptcha` (raw_http): raw_http_missed
- miss `third_party:cloudflare` (raw_http): raw_http_missed
- miss `third_party:geetest` (raw_http): raw_http_missed
- miss `third_party:alibaba_cloud` (sdk): no_sdk_mapping

### dispatch

- miss `third_party:jira` (both): no_sdk_mapping
- miss `third_party:confluence` (both): no_sdk_mapping
- miss `third_party:google_workspace` (sdk): no_sdk_mapping
- miss `third_party:pagerduty` (sdk): no_sdk_mapping
- miss `third_party:zoom` (raw_http): raw_http_missed
- miss `third_party:duo` (sdk): no_sdk_mapping
- false positive `third_party:gmail`
- false positive `third_party:google_calendar`
- false positive `third_party:google_docs`
- false positive `third_party:google_drive`

### huginn

- miss `third_party:slack` (sdk): no_sdk_mapping
- miss `third_party:twilio` (sdk): no_sdk_mapping
- miss `third_party:telegram` (raw_http): raw_http_missed
- miss `third_party:pushover` (raw_http): raw_http_missed
- miss `third_party:pushbullet` (raw_http): raw_http_missed
- miss `third_party:hipchat` (sdk): no_sdk_mapping
- miss `third_party:dropbox` (raw_http): raw_http_missed
- miss `third_party:aws` (sdk): no_sdk_mapping
- miss `third_party:openai` (raw_http): raw_http_missed, label uncertain
- miss `third_party:wit_ai` (raw_http): raw_http_missed
- miss `third_party:google_calendar` (sdk): no_sdk_mapping
- miss `third_party:google_translate` (sdk): no_sdk_mapping
- miss `third_party:gmail` (raw_http): raw_http_missed, label uncertain
- miss `third_party:evernote` (sdk): no_sdk_mapping
- miss `third_party:tumblr` (raw_http): raw_http_missed
- miss `third_party:weibo` (raw_http): raw_http_missed
- miss `third_party:raindrop` (raw_http): provenance_wrong
- miss `third_party:pirate_weather` (sdk): no_sdk_mapping
- miss `third_party:aftership` (raw_http): raw_http_missed
- miss `third_party:nextbus` (raw_http): raw_http_missed
- miss `third_party:stubhub` (raw_http): raw_http_missed
- miss `third_party:jira` (raw_http): raw_http_missed, label uncertain
- false positive `third_party:google_identity`

### koel

- miss `third_party:lastfm` (raw_http): raw_http_missed
- miss `third_party:listenbrainz` (raw_http): raw_http_missed
- miss `third_party:musicbrainz` (raw_http): raw_http_missed
- miss `third_party:wikimedia` (raw_http): raw_http_missed
- miss `third_party:itunes` (raw_http): raw_http_missed
- miss `third_party:ticketmaster` (raw_http): raw_http_missed
- miss `third_party:youtube` (raw_http): raw_http_missed
- miss `third_party:ipinfo` (raw_http): raw_http_missed
- miss `third_party:spotify` (sdk): no_sdk_mapping
- miss `third_party:lemonsqueezy` (raw_http): raw_http_missed, label uncertain
- miss `third_party:gravatar` (raw_http): raw_http_missed, label uncertain
- miss `third_party:dropbox` (both): no_sdk_mapping
- miss `third_party:openai` (sdk): no_sdk_mapping, label uncertain
- miss `third_party:anthropic` (sdk): no_sdk_mapping, label uncertain
- miss `third_party:google_gemini` (sdk): no_sdk_mapping, label uncertain
- miss `third_party:deepseek` (sdk): no_sdk_mapping, label uncertain
- miss `third_party:groq` (sdk): no_sdk_mapping, label uncertain
- miss `third_party:mistral` (sdk): no_sdk_mapping, label uncertain
- miss `third_party:openrouter` (sdk): no_sdk_mapping, label uncertain
- miss `third_party:xai` (sdk): no_sdk_mapping, label uncertain
- miss `third_party:google_auth` (sdk): no_sdk_mapping
- miss `third_party:algolia` (sdk): no_sdk_mapping, label uncertain
- miss `third_party:pusher` (sdk): no_sdk_mapping, label uncertain

### readthedocs

- miss `third_party:gitlab` (raw_http): raw_http_missed
- miss `third_party:bitbucket` (raw_http): raw_http_missed
- miss `third_party:mailerlite` (raw_http): raw_http_missed
- miss `third_party:slack` (raw_http): raw_http_missed
- miss `third_party:newrelic` (sdk): no_sdk_mapping, label uncertain
- miss `third_party:gravatar` (sdk): no_sdk_mapping, label uncertain
- miss `third_party:plausible` (raw_http): raw_http_missed, label uncertain

### taxonomy

- miss `third_party:postmark` (sdk): no_sdk_mapping
- miss `third_party:vercel` (sdk): no_sdk_mapping
- false positive `third_party:shadcn`
