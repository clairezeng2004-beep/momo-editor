# Momo Editor

Momo Editor turns Markdown into styled image cards. The editor works without an account and saves guest drafts and custom templates in the current browser. Use the same browser and site address to reopen those drafts. Signing in switches to the cloud draft list.

## Run locally

Use Node.js 22 and npm.

```sh
npm ci --legacy-peer-deps
npm run dev
npm test
npm run build
```

## Deploy on Vercel

Import this repository as a Vite project. The repository's Vercel configuration handles the build and direct links to the editor, sign-in, guide and colour playground.

## Cloud accounts and drafts

The frontend reads `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. The repository contains the original public client configuration. Keep the original Supabase project to retain its users and cloud drafts. If moving to another Supabase project, use its URL and publishable key as Vercel environment variables, apply the migrations under `supabase/migrations`, and migrate account and draft data separately.

In Supabase Auth, set the Vercel production origin as the Site URL or add it to the allowed redirect URLs. Configure Google and Apple in Supabase Auth to enable their sign-in buttons. For each provider, use the callback URL supplied by Supabase in the provider's settings.
