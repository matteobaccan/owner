# Swift Delivery marketplace setup

The storefront remains a static Astro page on GitHub Pages. Supabase supplies
accounts, the catalog, orders, image storage and server-side functions; Paystack
handles Ghana cedi payments. The browser only receives the Supabase public
anonymous key. The Paystack secret and Supabase service-role key stay in
Supabase Edge Function secrets.

## 1. Create and configure Supabase

Create a Supabase project and keep its project URL, project reference and public
anonymous key. Apply the schema from the repository root of this site:

```sh
npx supabase login
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase db push
```

The migration creates the marketplace tables, row-level security policies,
product-image bucket, stock reservations, 15% commission accounting, and
administrator-only operations. It does not create sample shops or products:
only real, approved vendors should appear in the live catalog.

Configure Supabase Auth:

- Enable email/password sign-in and email confirmation.
- Add `https://matteobaccan.github.io/owner/swift-delivery/` to the allowed
  redirect URLs; for local development add
  `http://localhost:4321/owner/swift-delivery/`.
- Configure a production SMTP sender before inviting real customers or vendors.
  The built-in email sender is rate-limited and is not a production mail service.

Create one Swift Delivery administrator account through the storefront. Then
promote that account from the Supabase SQL editor using its exact verified
email:

```sql
update public.profiles
set role = 'admin'
where email = 'YOUR_VERIFIED_ADMIN_EMAIL';
```

The admin account can approve or decline shop applications, quote delivery,
update dispatch status, record external vendor transfers, and reconcile
late-payment refunds.

## 2. Configure Paystack and Edge Functions

Use an approved Paystack Ghana account. Start with its test secret key, complete
a test checkout, and only switch to the live secret after Paystack has approved
the account and the webhook has been verified.

Set function secrets without committing them:

```sh
npx supabase secrets set \
  PAYSTACK_SECRET_KEY=YOUR_PAYSTACK_SECRET_KEY \
  SITE_URL=https://matteobaccan.github.io/owner/ \
  SITE_ORIGIN=https://matteobaccan.github.io \
  LOCAL_SITE_ORIGIN=http://localhost:4321
```

Deploy the checkout, payment verification and webhook functions:

```sh
npx supabase functions deploy initialize-payment
npx supabase functions deploy verify-payment
npx supabase functions deploy paystack-webhook
```

In the Paystack dashboard, configure the webhook URL:

```text
https://YOUR_PROJECT_REF.supabase.co/functions/v1/paystack-webhook
```

The webhook validates Paystack's HMAC-SHA512 signature and independently
verifies each successful transaction. Prices and stock are re-read from the
database during checkout; browser-supplied prices are never trusted.

## 3. Connect the GitHub Pages build

In the repository's GitHub Actions **Variables**, add:

- `PUBLIC_SUPABASE_URL` — the Supabase project URL.
- `PUBLIC_SUPABASE_ANON_KEY` — the Supabase publishable/anonymous key. This key
  is expected to be public; row-level security is the access boundary.

The site workflow injects these values only into the static build. Without
them, `/owner/swift-delivery/` stays in sample-preview mode and cannot create
accounts or orders. Do not put `PAYSTACK_SECRET_KEY` or the Supabase
service-role key in GitHub Pages variables, the browser bundle or this repo.

## 4. Launch checks and operating model

Before accepting live customers:

1. Deploy to a preview and test customer sign-up, email confirmation, stock
   reservation, successful and failed test payments, late-payment refunds,
   product image upload, shop approval, dispatch updates and manual payouts.
2. Verify the Paystack dashboard webhook delivery and test that retrying the
   same event does not create another payment or refund.
3. Add real vendor listings and verify their stock, prices, Ghana region,
   contact details and payout instructions out of band.
4. Publish customer support, privacy, terms, cancellation/refund and delivery
   policies, and confirm the marketplace's legal and tax obligations.

Swift Delivery retains 15% of each product subtotal. Vendors are paid manually
outside the app; administrators record each transfer reference afterward.
Delivery fees are quoted after product payment and collected separately by the
operations team. The app records the quote and dispatch state but does not
connect to a courier, send transactional email/SMS, or collect the delivery fee
through Paystack. Those are deliberate manual launch operations, not automatic
services.

The Edge Functions and frontend require their provider configuration before
they can accept real orders. A live Paystack account, configured Supabase
project/SMTP sender, repository Actions variables, approved merchants, and
published customer policies are operational launch prerequisites.
