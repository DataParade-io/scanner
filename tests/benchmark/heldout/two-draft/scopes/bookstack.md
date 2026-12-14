# Scope: bookstack

- Repository: https://github.com/BookStackApp/BookStack
- Pinned commit: `bb541b772bb873079c7fcd67ad96daa71812a1d0` (checked out at `~/projects/BookStack/`; verify with `git -C ~/projects/BookStack rev-parse HEAD`)
- Language and framework: PHP, Laravel
- Your draft folder: `/tmp/drafts/bookstack/<A or B>/` (your prompt says which)

## Data flows: read every line of these files and label every flow in them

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

You may open other files of the repository to understand what a call does (for example to see which table a repository method writes, or which vendor a client class calls), but rows must cite lines in the files above only.

## Boundaries: read these files in full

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

## STRIDE: read these files in full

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
- `app/Access/Controllers/ThrottlesLogins.php`
- `app/Access/Mfa/MfaVerificationLimiter.php`
- `app/Http/Kernel.php`
- `app/Http/Middleware/Authenticate.php`
