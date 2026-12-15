# Scope: human-essentials

- Repository: https://github.com/rubyforgood/human-essentials
- Pinned commit: `8bea86f617077e1fc95682ee6daf00a4eec4166e` (checked out at `~/projects/human-essentials/`; verify with `git -C ~/projects/human-essentials rev-parse HEAD`)
- Language and framework: Ruby, Rails
- Your draft folder: `/tmp/linddun-drafts/human-essentials/<A or B>/` (your prompt says which)
- Development set packet (`tests/benchmark/heldout/linddun/`).

## LINDDUN: read every line of these files and label the elements they show

- `app/controllers/partners/children_controller.rb`
- `app/controllers/partners/families_controller.rb`
- `app/controllers/partners/authorized_family_members_controller.rb`
- `app/controllers/partners/family_requests_controller.rb`
- `app/controllers/partners/profiles_controller.rb`
- `app/services/partners/family_request_create_service.rb`
- `app/services/partners/request_create_service.rb`
- `app/services/exports/export_partners_csv_service.rb`
- `app/services/partner_create_service.rb`
- `app/services/partner_invite_service.rb`
- `app/services/user_invite_service.rb`
- `app/mailers/distribution_mailer.rb`
- `app/mailers/request_mailer.rb`
- `app/models/concerns/geocodable.rb`
- `config/database.yml`
- `config/storage.yml`
- `config/initializers/geocoder.rb`
- `config/initializers/bugsnag.rb`
- `config/initializers/recaptcha.rb`

You may open other files of the repository to understand what a call does (for example which table a repository method writes, or which vendor a client class calls), but evidence must cite lines in the files above only.
