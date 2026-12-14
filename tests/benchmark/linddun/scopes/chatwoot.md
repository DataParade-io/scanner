# Scope: chatwoot

- Repository: https://github.com/chatwoot/chatwoot
- Pinned commit: `80086e5afabc15c9b3803ffbc5e2f25f9469af11` (checked out at `~/projects/chatwoot/`; verify with `git -C ~/projects/chatwoot rev-parse HEAD`)
- Language and framework: Ruby, Rails
- Your draft folder: `/tmp/linddun-drafts/chatwoot/<A or B>/` (your prompt says which)

## LINDDUN: read every line of these files and label the elements they show

- `lib/chatwoot_captcha.rb`
- `app/models/channel/twilio_sms.rb`
- `app/models/channel/telegram.rb`
- `app/services/twilio/send_on_twilio_service.rb`
- `app/services/twilio/incoming_message_service.rb`
- `app/services/telegram/send_on_telegram_service.rb`
- `app/services/telegram/incoming_message_service.rb`
- `app/services/ip_lookup_service.rb`
- `app/services/request_device_info.rb`
- `app/services/user_session_tracking_service.rb`
- `app/controllers/api/v1/accounts/contacts_controller.rb`
- `config/database.yml`
- `lib/redis/config.rb`
- `docker-compose.production.yaml`

You may open other files of the repository to understand what a call does (for example which table a repository method writes, or which vendor a client class calls), but evidence must cite lines in the files above only.
