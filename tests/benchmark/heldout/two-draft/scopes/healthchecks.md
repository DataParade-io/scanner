# Scope: healthchecks

- Repository: https://github.com/healthchecks/healthchecks
- Pinned commit: `adabf9194e3964999ec936c04c5f456e57bb3500` (checked out at `~/projects/healthchecks/`; verify with `git -C ~/projects/healthchecks rev-parse HEAD`)
- Language and framework: Python, Django
- Your draft folder: `/tmp/drafts/healthchecks/<A or B>/` (your prompt says which)

## Data flows: read every line of these files and label every flow in them

- `hc/integrations/sms/transport.py`
- `hc/integrations/call/transport.py`
- `hc/integrations/whatsapp/transport.py`
- `hc/integrations/email/transport.py`
- `hc/integrations/webhook/transport.py`
- `hc/lib/emails.py`
- `hc/lib/s3.py`
- `hc/api/management/commands/smtpd.py`
- `hc/accounts/views.py`
- `hc/api/views.py`

You may open other files of the repository to understand what a call does (for example to see which table a repository method writes, or which vendor a client class calls), but rows must cite lines in the files above only.

## Boundaries: read these files in full

- `hc/integrations/sms/transport.py`
- `hc/integrations/call/transport.py`
- `hc/integrations/whatsapp/transport.py`
- `hc/integrations/email/transport.py`
- `hc/integrations/webhook/transport.py`
- `hc/lib/emails.py`
- `hc/lib/s3.py`
- `hc/api/management/commands/smtpd.py`
- `hc/accounts/views.py`
- `hc/api/views.py`
- `docker/docker-compose.yml`
- `hc/settings.py`

## STRIDE: read these files in full

- `hc/integrations/sms/transport.py`
- `hc/integrations/call/transport.py`
- `hc/integrations/whatsapp/transport.py`
- `hc/integrations/email/transport.py`
- `hc/integrations/webhook/transport.py`
- `hc/lib/emails.py`
- `hc/lib/s3.py`
- `hc/api/management/commands/smtpd.py`
- `hc/accounts/views.py`
- `hc/api/views.py`
- `hc/settings.py`
- `hc/api/decorators.py`
- `hc/accounts/backends.py`
- `hc/lib/webauthn.py`
