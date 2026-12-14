# Scope: ntfy

- Repository: https://github.com/binwiederhier/ntfy
- Pinned commit: `077dc2a62bc0cd9defd63c327115331233c41e4f` (checked out at `~/projects/ntfy/`; verify with `git -C ~/projects/ntfy rev-parse HEAD`)
- Language and framework: Go, net/http
- Your draft folder: `/tmp/drafts/ntfy/<A or B>/` (your prompt says which)

## Data flows: read every line of these files and label every flow in them

- `server/server_twilio.go`
- `server/server_firebase.go`
- `server/server_payments.go`
- `server/server_webpush.go`
- `server/smtp_server.go`
- `mail/sender.go`
- `server/server_account.go`

You may open other files of the repository to understand what a call does (for example to see which table a repository method writes, or which vendor a client class calls), but rows must cite lines in the files above only.

## Boundaries: read these files in full

- `server/server_twilio.go`
- `server/server_firebase.go`
- `server/server_payments.go`
- `server/server_webpush.go`
- `server/smtp_server.go`
- `mail/sender.go`
- `server/server_account.go`
- `docker-compose.yml`
- `server/config.go`

## STRIDE: read these files in full

- `server/server_twilio.go`
- `server/server_firebase.go`
- `server/server_payments.go`
- `server/server_webpush.go`
- `server/smtp_server.go`
- `mail/sender.go`
- `server/server_account.go`
- `server/server_auth.go`
- `server/visitor.go`
- `server/server_rate_visitor.go`
- `server/server_middleware.go`
- `server/config.go`
