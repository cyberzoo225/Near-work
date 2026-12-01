# Nearwork

Nearwork is a multilingual recruitment directory. Job seekers register and share a PDF CV, skills, and a short profile. Employers can register and search location totals for free. An active Employer Pro subscription unlocks profiles, email contact, and protected CV downloads.

## Run locally

Use Node.js 22.13 or newer. From this folder run `npm start`, then open `http://localhost:3000`. Data persists in the local `data/` directory. The repository also builds a Cloudflare Worker with `npm run build`. The hosted worker uses D1 for account data and R2 for CVs.

## Enable Employer Pro

Set `STRIPE_SECRET_KEY` as a server-side secret to enable checkout. Use a Stripe test-mode key to exercise the flow before enabling live billing. Configure Stripe’s Customer Portal so employers can manage and cancel subscriptions. The server creates a recurring USD 49.99 price with a three-month interval and checks the subscription status directly with Stripe whenever an employer requests private candidate data. Candidate details stay locked until Stripe returns an active subscription. Set `PUBLIC_URL` to the HTTPS origin when deploying behind a reverse proxy.

The database starts empty. Searches support a city or an exact City, Country pair and normalize letter case, accents, and spacing. Search suggestions use locations entered by candidates. Candidate CV files are limited to PDF, up to 5 MB.

## Updating the site

Free search shows city, skills, and an optional job title from candidates who enable their search preview. Candidates can enable, edit, or hide the preview from their account. Existing profiles start with the free preview disabled. Free keyword searches match only visible previews. Pro searches can match skills and job titles across the full directory.

Keep applied SQL migrations unchanged. Append new SQL files and matching journal entries in `drizzle/`. Local startup and Sites deployment apply pending migrations. Existing accounts can still sign in after the phone field migration. New registrations require a phone number and store when the user accepted the current terms. Update `termsVersion` in `worker.js` if you revise the terms. Edit localized About, Terms, and Privacy copy in `public/policies.js`.

Run `node qa.mjs` in the Site source checkout to check registration, sign-in, location counts, CV downloads, and Pro authorization using a simulated Stripe response. Verify real checkout using Stripe test mode before switching to a live key. Before public launch, customize the policy copy with the operator’s identity, contact details, and applicable privacy and billing terms.

