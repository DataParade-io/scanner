# Scope: saas-starter

- Repository: https://github.com/nextjs/saas-starter
- Pinned commit: `6e33e58b1e553a41fe22e6b941a7229a002de361` (checked out at `~/projects/saas-starter/`; verify with `git -C ~/projects/saas-starter rev-parse HEAD`)
- Language and framework: TypeScript, Next.js (App Router)
- Your draft folder: `/tmp/drafts/saas-starter/<A or B>/` (your prompt says which)

## Data flows: read every line of these files and label every flow in them

- `lib/db/queries.ts`
- `app/(login)/actions.ts`
- `lib/payments/stripe.ts`
- `lib/payments/actions.ts`
- `app/api/stripe/checkout/route.ts`
- `app/api/stripe/webhook/route.ts`
- `app/api/user/route.ts`
- `app/api/team/route.ts`
- `lib/auth/session.ts`
- `lib/auth/middleware.ts`
- `middleware.ts`
- `lib/db/drizzle.ts`

You may open other files of the repository to understand what a call does (for example to see which table a repository method writes, or which vendor a client class calls), but rows must cite lines in the files above only.

## Boundaries: read these files in full

- `lib/db/queries.ts`
- `app/(login)/actions.ts`
- `lib/payments/stripe.ts`
- `lib/payments/actions.ts`
- `app/api/stripe/checkout/route.ts`
- `app/api/stripe/webhook/route.ts`
- `app/api/user/route.ts`
- `app/api/team/route.ts`
- `lib/auth/session.ts`
- `lib/auth/middleware.ts`
- `middleware.ts`
- `lib/db/drizzle.ts`
- `lib/db/setup.ts`
- `.env.example`
- `package.json`
- `lib/db/schema.ts`

## STRIDE: read these files in full

- `lib/db/queries.ts`
- `app/(login)/actions.ts`
- `lib/payments/stripe.ts`
- `lib/payments/actions.ts`
- `app/api/stripe/checkout/route.ts`
- `app/api/stripe/webhook/route.ts`
- `app/api/user/route.ts`
- `app/api/team/route.ts`
- `lib/auth/session.ts`
- `lib/auth/middleware.ts`
- `middleware.ts`
- `lib/db/drizzle.ts`
- `lib/db/schema.ts`
