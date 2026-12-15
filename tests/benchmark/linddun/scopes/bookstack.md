# Scope: bookstack

- Repository: https://github.com/BookStackApp/BookStack
- Pinned commit: `bb541b772bb873079c7fcd67ad96daa71812a1d0` (checked out at `~/projects/bookstack/`; verify with `git -C ~/projects/bookstack rev-parse HEAD`)
- Language and framework: PHP, Laravel
- Your draft folder: `/tmp/linddun-drafts/bookstack/<A or B>/` (your prompt says which)
- Development set packet (`tests/benchmark/heldout/linddun/`).

## LINDDUN: read every line of these files and label the elements they show

- `app/Access/LoginService.php`
- `app/Access/RegistrationService.php`
- `app/Access/SocialAuthService.php`
- `app/Access/EmailConfirmationService.php`
- `app/Access/UserInviteService.php`
- `app/Access/Controllers/LoginController.php`
- `app/Access/Controllers/RegisterController.php`
- `app/Access/Oidc/OidcService.php`
- `app/Activity/Tools/ActivityLogger.php`
- `app/Activity/DispatchWebhookJob.php`
- `app/Users/UserRepo.php`
- `app/Uploads/UserAvatars.php`
- `app/Http/HttpRequestService.php`
- `docker-compose.yml`
- `app/Config/database.php`
- `app/Config/filesystems.php`
- `app/Config/mail.php`

You may open other files of the repository to understand what a call does (for example which table a repository method writes, or which vendor a client class calls), but evidence must cite lines in the files above only.
