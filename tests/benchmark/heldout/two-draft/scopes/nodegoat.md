# Scope: nodegoat (STRIDE only)

- Repository: https://github.com/OWASP/NodeGoat
- Pinned commit: `c5cb68a7084e4ae7dcc60e6a98768720a81841e8` (checked out at `~/projects/NodeGoat/`; verify with `git -C ~/projects/NodeGoat rev-parse HEAD`)
- Language and framework: JavaScript, Express, MongoDB
- Your draft folder: `/tmp/drafts/nodegoat/<A or B>/` (your prompt says which)

NodeGoat is OWASP's deliberately vulnerable teaching application. Its tutorial (`app/views/tutorial/*.html`) documents each vulnerability. Write only `stride.yaml` and `files_read.yaml` (no data flows, no boundaries).

Extra rule for this packet: **every** STRIDE label must add a `public_source` field that cites the tutorial page documenting that weakness or control, as `public_source: { title: "<page title>", url: "https://github.com/OWASP/NodeGoat/blob/c5cb68a7084e4ae7dcc60e6a98768720a81841e8/app/views/tutorial/<page>.html" }`. Code that is commented out is not present: a control in a comment block is absent, so the threat it would cover is `open` when a live line shows the weakness.

## STRIDE: read these files in full

- `server.js`
- `config/config.js`
- `config/env/all.js`
- `config/env/development.js`
- `app/routes/index.js`
- `app/routes/session.js`
- `app/routes/profile.js`
- `app/routes/benefits.js`
- `app/routes/allocations.js`
- `app/routes/contributions.js`
- `app/routes/memos.js`
- `app/routes/research.js`
- `app/data/user-dao.js`
- `app/data/profile-dao.js`
- `app/data/allocations-dao.js`
- `app/data/benefits-dao.js`
- `app/data/contributions-dao.js`
- `app/data/memos-dao.js`
- every file in `app/views/tutorial/` (to find the public source for each label)
