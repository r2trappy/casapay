# CasaRentPay operations guide

This is the day-to-day runbook. It covers approvals, flagged payments, payouts, key rotation, logs and the expiry job, rent reminder emails, and incidents. Two related runbooks go into more detail:

- [refunds-and-disputes.md](refunds-and-disputes.md): refunds, split refunds and chargebacks
- [settlement-failures.md](settlement-failures.md): a landlord says they were not paid, failed settlements, and old subaccounts

Production project: Supabase project ref `uxigwsuhfcqdxdascpor`. Edge Functions live at `https://uxigwsuhfcqdxdascpor.functions.supabase.co/<function-name>`.

## 1. Approving and rejecting landlords

A landlord cannot receive rent until you approve them. `paystack-initiate-payment` refuses a charge unless the landlord is `approved`, not deleted, has `payout_status = 'active'` and has a Paystack subaccount. Otherwise the tenant sees that the landlord is not approved, or has not set up payouts yet.

### Who can review

Only accounts whose row in `public.profiles` has `role = 'admin'`. When an admin signs in, the app opens the admin screens. No migration creates admins. To add one, set the role on that person's `profiles` row in the Supabase SQL editor and record who you added and why.

### What a landlord submits

- Ghana Card number, front photo and back photo
- a selfie
- proof of ownership or authority to let
- their legal first and last name, exactly as on the Ghana Card
- a payout mobile money network (MTN, Vodafone or AirtelTigo) and number

Their `kyc_status` moves to `pending` and they appear under **Landlord approvals**.

### How to review

1. Open **Landlord approvals** and press **Refresh**.
2. Press **View documents (logged)**. Each view is written to the admin audit log. The links expire after 5 minutes, so press it again if they stop opening.
3. The Ghana Card number is masked. Press **Show full number (logged)** only if you need it, for example to compare it with the card photo. That is also logged.
4. Check that:
   - the Ghana Card photos are readable and match the number
   - the selfie is the same person as the card photo
   - the ownership or authority document names this person or business and the property
   - the Paystack name for the payout number matches the legal name. Paystack looks the name up from the mobile money network. The card shows **Name does not match** when it differs from the legal name the landlord typed.
5. Decide:
   - **Approve.** The server checks the payout number with Paystack again. If the wallet name does not match the legal name, you must type a reason of at least 10 characters (for example "Wallet is in maiden name, matches card photo"). It then creates the landlord's Paystack subaccount, records the approval and sets `payout_status` to `active`. The landlord can receive rent from that moment.
   - **Check the number again.** Use this when the Paystack lookup failed or is old. It only refreshes the Paystack name.
   - **Reject.** You must type a reason. The landlord sees it, so write what they need to fix ("Selfie is blurred, please retake it in good light"). They can correct it and submit again.

### What happens after a decision

- `landlords.kyc_status` becomes `approved` or `rejected`, with `kyc_reviewed_at` and `kyc_reviewed_by` set.
- A row goes into `landlord_verification_audit`, and document views and card reveals go into `admin_audit_log`. These are the audit trail, so never edit or delete them. The database blocks changes to `admin_audit_log`.
- The landlord is emailed through Resend. If the email fails, the decision still stands. Check the `review-landlord` logs (section 5).
- If approval fails with "Paystack could not create the payout account", nothing was approved. Fix the cause (usually the number or network) and approve again.
- In the rare case that approval succeeded but the logs say "Could not activate payouts - set payout_status manually", check that the landlord's `paystack_subaccount_code` is set, then set `payout_status = 'active'` and `payout_activated_at = now()` on that landlord.

### Verify the new subaccount at Paystack

Every approval creates a new Paystack subaccount. Paystack holds the first payout to a new or updated subaccount that is not verified yet. Paystack calls this an indefinite verification delay. The hold stays until someone verifies the subaccount, so verify it by hand straight after you approve.

1. Open the Paystack dashboard and go to **Subaccounts**.
2. Select the new subaccount. Its description reads "CasaRentPay landlord" and the landlord id.
3. Click **Verify Subaccounts**.
4. Paystack also emails the account owner when a subaccount is created or updated. Keep that email with the approval record.

Only the first payout is affected. After you verify, that payout is made the next day.

If a landlord needs the money urgently, email Paystack support. Give the business ID shown at the top left of the dashboard and the subaccount code.

Watch the first payout of every new landlord. See "Watch the first payout of a new landlord" in section 3.

### When the payout number will not resolve

Common causes are a typo, the wrong network, or a number not registered for mobile money. Reject with a reason asking the landlord to check the number and network and resubmit. Do not approve someone whose payout name you could not confirm.

### Payout detail changes

A landlord who is already approved changes their payout number in the app under Payouts. The request appears under **Payout details to review**, and both of you get an email. It can only be approved after a 24-hour safety hold. If the landlord did not ask for the change, reject it and contact them on a number you already know. Approving it creates a new subaccount, which is used for payments from then on. See [settlement-failures.md](settlement-failures.md) for why the old subaccount stays active.

After you approve a payout change, verify the new subaccount at Paystack the same way as for a new landlord:

1. Go to **Subaccounts** in the Paystack dashboard.
2. Select the new subaccount and click **Verify Subaccounts**.

Until you do, Paystack holds the first payout to the new subaccount. Payments the tenant makes after the approval go to the new subaccount, so the landlord's first payout after a change can be late if you skip this. Watch that first payout as well.

## 2. Flagged payments

### What a flagged payment is

A payment is **flagged** when Paystack says it succeeded but something does not match. Every success is checked again with Paystack's Verify API, and the amount and currency in the webhook body are never trusted. The `flag_reason` tells you which check failed:

| `flag_reason` starts with     | Meaning                                                                                                                                    |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `Amount mismatch`             | Paystack collected more or less than the expected amount (compared exactly, in pesewas)                                                    |
| `Currency mismatch`           | the currency was not `GHS`, or none was reported                                                                                           |
| `Paystack returned reference` | Paystack answered for a different reference                                                                                                |
| `Subaccount mismatch`         | the money was split to a different landlord subaccount from the one on the payment                                                         |
| `duplicate_paid_month`        | marking it paid would take the room's month over the rent, usually a second payment from a parallel attempt. The database blocks this too. |

When a payment is flagged:

- `flagged_at` and `flag_reason` are set and `status` is left as it was (usually `pending`)
- one email goes to `ADMIN_NOTIFY_EMAIL` with the payment id, reference, expected amount and reason
- the payment counts as neither paid nor pending. It does not reduce what the tenant owes, does not block them from paying again, and the 5-minute expiry job skips it. It waits for you.

The tenant's payment history keeps showing it as pending until you resolve it.

### What to do

1. Open **Payments to review** in the admin screen. It lists flagged payments, failed payments, and payments pending for more than 15 minutes. You can also use SQL:

   ```sql
   select id, tenant_id, room_id, amount, status, paid_for_month, provider_transaction_id,
          subaccount_code, flag_reason, flagged_at, created_at
   from public.payments
   where flagged_at is not null and status = 'pending'
   order by flagged_at;
   ```

2. In the Paystack dashboard, go to **Transactions**, search for the `provider_transaction_id` and note what was actually collected, the currency, and where the split went.
3. Choose one of these, and always add a note so the reason stays on the row:
   - **Money was collected but should not be kept** (wrong amount, wrong currency, wrong subaccount, or a month paid twice): refund it by following [refunds-and-disputes.md](refunds-and-disputes.md), then mark the row failed. A failed row keeps its `flagged_at` as a record.

     ```sql
     update public.payments
     set status = 'failed', note = coalesce(note || ' | ', '') || 'Flag resolved <date>: refunded, Paystack refund ref <ref>, <why>'
     where id = '<payment id>' and flagged_at is not null;
     ```

   - **Accept what was collected:** only when it went to the right landlord in GHS and does not take the month over the rent, for example a small underpayment you choose to count. Set `amount` to what Paystack actually collected (in cedis), mark it paid and clear `flagged_at`. If the month would go over the rent, the database rejects the update with code `CR002`. Refund it instead.

     ```sql
     update public.payments
     set status = 'paid', paid_at = now(), amount = <amount actually collected in cedis>, flagged_at = null,
         note = coalesce(note || ' | ', '') || 'Flag resolved <date>: accepted as collected, was: ' || flag_reason
     where id = '<payment id>' and flagged_at is not null;
     ```

     You must clear `flagged_at`. The server only counts unflagged rows when it works out what a tenant still owes. A row that is `paid` but still flagged counts in the app but not on the server, so the tenant could be charged again. `flag_reason` stays on the row as the record. Receipt emails may not go out for a payment you accept by hand, so tell the tenant and landlord yourself.

   - **Nothing was collected** (Paystack shows failed or abandoned): mark it failed as in the first option, with no refund.

4. Many flags at once are an incident (section 8). They usually mean something changed at Paystack or in our charge code.

## 3. Payouts to landlords

Payouts are live through Paystack subaccounts. The old manual withdrawal requests are gone.

- When a landlord is approved, a Paystack subaccount is created for their verified mobile money number (section 1).
- Each rent charge is sent with that subaccount. Paystack splits it when it is collected: the platform fee (`PLATFORM_FEE_PERCENT`, intended to be 1.5%) goes to CasaRentPay, and the rest goes to the landlord's subaccount. `PAYSTACK_FEE_BEARER` decides whose side Paystack's own fee comes from. The payment row records `subaccount_code` and `platform_fee`, and after verification `paystack_fee`, `platform_share` and `landlord_share`.
- Paystack pays the landlord's share to their mobile money number on the next working day. "Paid" in the app means the tenant's payment succeeded, not that the landlord already has the money.
- After a payment is confirmed, the landlord gets a "Rent received" email and the tenant gets a receipt.

Paystack holds the first payout to a new or updated subaccount until it is verified. Verify it by hand after every landlord approval and every approved payout change (section 1).

If a landlord says they were not paid, follow [settlement-failures.md](settlement-failures.md). For refunds, including who pays for what on a split payment, follow [refunds-and-disputes.md](refunds-and-disputes.md). Never pay a landlord or refund a tenant from a personal account.

The live fee is whatever the `PLATFORM_FEE_PERCENT` Edge Function secret holds. Check it in the Supabase dashboard under **Edge Functions → Secrets**, or compare `platform_fee` with `amount` on a recent row in `public.payments`. `PLATFORM_FEE_PERCENT` must be between 0 and 50, and `PAYSTACK_FEE_BEARER` must be `account` or `subaccount`. If either is set wrongly, every payment attempt fails with "Payments are temporarily unavailable", and the logs say which setting is invalid.

### Watch the first payout of a new landlord

For every new landlord, and after every approved payout change:

1. Note the date of their first paid rent payment.
2. Confirm the subaccount was verified (section 1).
3. The next working day, open **Payouts** in the Paystack dashboard and check that this payout is paid.
4. If it is not paid, follow [settlement-failures.md](settlement-failures.md).
5. Ask the landlord to confirm the money reached their wallet.

### Settlement facts

- Paystack pays on the next working day.
- A payout that falls on a weekend or a public holiday is processed the next working day.
- Mobile money has no minimum payout in Ghana. A bank account has a minimum of GHS 50.
- Paystack's status page names MTN and Telecel as disbursement networks. Telecel is the network the app lists as Vodafone.
- AirtelTigo payouts are **not confirmed**. Before you onboard a landlord on AirtelTigo, test with a real AirtelTigo number. If the payout fails, that landlord uses MTN, Telecel or a bank account.
- The daily cut-off time for payouts is **not confirmed**. Paystack does not publish it.

### Weekday check during the pilot

Each weekday morning:

1. Open the Paystack dashboard and go to **Payouts**.
2. Confirm the previous day's payouts show as paid.
3. Open status.paystack.com and look for MTN or Telecel maintenance overnight. Maintenance can delay payouts.
4. If there is maintenance, tell the landlords who are waiting for payouts.

Paystack does not document a notification for a failed settlement. **Not confirmed**: do not assume you will be told. This check is how you find out. If a payout shows failed or is missing, follow [settlement-failures.md](settlement-failures.md).

### Refunds, in order

Full steps and wording are in [refunds-and-disputes.md](refunds-and-disputes.md). The order is:

1. **Try the Paystack dashboard first.** Go to **Transactions**, open the transaction, open the **Refunds** tab and click **New Refund**. Paystack takes refunds first from the pending payout. Starter Businesses have no Paystack balance.
2. **If the dashboard refund fails,** refund the tenant by hand from our own business mobile money wallet. Write a note on the payment. Then recover the money from the landlord. Ask them to send it back, or agree that it comes off their next payout.
3. **Or offer the tenant a credit** against next month's rent, if the tenant agrees.

Paystack's own fee is not returned on a refund (per Paystack's help centre; not yet seen on a real split refund).

The Paystack Transfers API is not an option now. It needs a Registered Business with a funded balance, and costs GHS 1 per transfer to mobile money.

What Paystack does on a split payment is **not confirmed**. Our share is small (for example GH₵0.15 on GH₵10), and it is not documented which balance is debited. The GH₵1 test refund decides it. Write the result in refunds-and-disputes.md when you know it.

### To do

- Decide who absorbs Paystack's fee on a refunded payment, since it is not returned. Not decided yet.
- After the lawyer review, add a line to the landlord terms. It should say a landlord must return a refunded amount, or agree that it is taken from their next payout. Do not write the legal text until the lawyer has reviewed it.

### Not confirmed

- What Paystack does on a refund of a split payment, and which balance is debited
- Whether AirtelTigo payouts work
- The daily payout cut-off time
- Any notification when a settlement fails

## 4. Rotating keys

Edge Function secrets live in Supabase, not in Git or Vercel. Set them with the Supabase CLI while logged in and linked to the production project. `supabase secrets list` shows names only, never values. Functions read a new secret value immediately, with no redeploy.

### Paystack secret key

The secret key is used for charges, Verify, payout lookups, creating subaccounts and checking every webhook signature. Rotating it does not affect existing subaccounts.

During a rotation there is a short window where webhooks signed with the new key are rejected (401) until the new key is set. Paystack retries failed webhooks, and the 5-minute expiry job re-checks pending payments, so no payment is lost. Do it at a quiet time anyway.

1. In the Paystack dashboard, go to **Settings → API Keys & Webhooks** and generate a new live secret key.
2. Set it straight away:

   ```bash
   supabase secrets set PAYSTACK_SECRET_KEY=sk_live_...
   ```

3. Check it works. Press **Check the number again** on any landlord in the approval queue (the Paystack name should load), or make a small real payment.
4. On the same Paystack page, confirm the webhook URL is still `https://uxigwsuhfcqdxdascpor.functions.supabase.co/paystack-webhook`.
5. Remove the old key from anywhere it was copied, such as a password manager or a local `.env`.

The app itself holds no Paystack key, so Vercel needs no change.

### Resend API key

1. In Resend, go to **API Keys** and create a new key with sending access, limited to the `casarentpay.app` domain if offered.
2. Set it:

   ```bash
   supabase secrets set RESEND_API_KEY=re_...
   ```

3. Check it works by triggering any email, such as a payment receipt or a landlord decision, then look for `Resend rejected email` in the logs (section 5).
4. Delete the old key in Resend.

If emails stop with `RESEND_API_KEY is not set` in the logs, the secret was removed or misspelled.

### Cron secret (for reference)

The scheduled jobs send the header `x-cron-secret`, read from the Vault secret `cron_secret_send_rent_reminders`. The functions compare it with the `CRON_SECRET` function secret. To rotate it, change both to the same new value:

```sql
select vault.update_secret(
  (select id from vault.secrets where name = 'cron_secret_send_rent_reminders'),
  '<new value>'
);
```

```bash
supabase secrets set CRON_SECRET=<new value>
```

If the two differ, every job returns 401 and does nothing.

## 5. Checking logs and the 5-minute expiry job

### Edge Function logs

In the Supabase dashboard, open **Edge Functions**, choose the function, then **Logs** (console output) or **Invocations** (each request and its status code). Useful messages:

| Function                    | Look for                                                                              |
| --------------------------- | ------------------------------------------------------------------------------------- |
| `paystack-webhook`          | 401 responses after a key change; `Paystack verify failed` (503, Paystack will retry) |
| any payment function        | `Payment flagged` with the payment id and reason                                      |
| `paystack-initiate-payment` | `PLATFORM_FEE_PERCENT is invalid`, `PAYSTACK_FEE_BEARER is invalid`                   |
| `expire-pending-payments`   | `Could not load pending payments`, `Reconcile failed`                                 |
| `review-landlord`           | `Subaccount creation failed`, `Could not activate payouts`, `review_landlord failed`  |
| anything that sends email   | `RESEND_API_KEY is not set`, `Resend rejected email`, `Email send failed`             |

### The expiry job

`expire-pending-payments` runs every 5 minutes (pg_cron job `expire-pending-payments-5min`). Each run takes up to 50 payments, oldest first, that are `pending`, not flagged, have a Paystack reference and are older than 15 minutes. It asks Paystack about each one:

- success that passes every check: marked **paid**, and the receipt emails are sent
- success that fails a check: **flagged** (section 2)
- failed, abandoned or reversed at Paystack: marked **failed**
- reference Paystack has never seen: marked **failed**
- still in progress at Paystack: left pending until 60 minutes old, then marked **failed**
- Paystack cannot be reached: left pending and counted as an error, then tried again next run, whatever its age

Each run returns counts, for example `{"checked":3,"paid":1,"failed":2,"flagged":0,"still_pending":0,"skipped":0,"errors":0}`. You can see them under **Invocations**.

To confirm the schedule is running:

```sql
select jobid, jobname, schedule, active from cron.job where jobname = 'expire-pending-payments-5min';

select status, return_message, start_time, end_time
from cron.job_run_details
where jobid = (select jobid from cron.job where jobname = 'expire-pending-payments-5min')
order by start_time desc limit 12;

select id, status_code, content, created
from net._http_response
order by created desc limit 12;
```

`cron.job_run_details` only shows that the HTTP request was queued. `net._http_response` shows what the function answered. A 401 there means the cron secret is out of sync. A 500 means the payments table could not be read.

If a payment has been pending and unflagged for more than an hour, the job is not running or Paystack is down:

```sql
select count(*) from public.payments
where status = 'pending' and flagged_at is null and created_at < now() - interval '1 hour';
```

To see which cron jobs really exist and which are switched on, run `select jobid, jobname, active from cron.job;`. Do not assume the job list in this guide is what is running.

## 6. Rent reminder emails

`send-rent-reminder-emails` emails tenants about rent through Resend. It is **not scheduled yet**: until the cron job in `supabase/checks/schedule_rent_reminder_emails.sql` is run by hand, nothing calls it.

When it is called it works out today's date in Accra and sends only on these days: 7, 3 and 1 days before month end, month end itself, and 2 and 4 days after (the 2nd and 4th, for the month just ended). On any other day it does nothing. Each tenant gets one email only if all of these hold:

- they have a room, an email address and are not deleted, and their room was assigned on or before that month
- the landlord is `approved`, not deleted, has `payout_status = 'active'` and a Paystack subaccount
- the month is not already paid in full. Part payments are added up in pesewas and the email asks only for what is left.

Before each send it writes a row to `public.rent_reminder_log` (one per tenant, month and reminder). If the row already exists the email is skipped, so a second run on the same day, a retry or two parallel calls cannot send the same reminder twice. If the send fails, the row is removed so the next run tries again. Only admins can read that table.

The function needs the `CRON_SECRET` and `RESEND_API_KEY` secrets (section 4).

**Warning: the paused cron job `send-rent-reminders-daily` (job id 1) calls the OLD SMS function `send-rent-reminders`. Do not switch it back on.** It texts tenants by a different method, and running it next to the email job would remind people twice. Check its state with `select jobid, jobname, active from cron.job;`.

### Dry run

A dry run sends nothing and writes nothing. It lists who would be emailed, with addresses masked (`a***@example.com`), and leaves out reminders already in the log. `at` picks the day to simulate and works only with `dryRun`. Leave `at` out to use today, which returns `"occasion": null` on days with no reminders.

```sql
select net.http_post(
  url := 'https://uxigwsuhfcqdxdascpor.functions.supabase.co/send-rent-reminder-emails',
  headers := jsonb_build_object(
    'Content-Type', 'application/json',
    'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret_send_rent_reminders')
  ),
  body := '{"dryRun": true, "at": "2026-12-24T09:00:00Z"}'::jsonb
) as request_id;
```

Wait a few seconds, then read the answer:

```sql
select id, status_code, content::jsonb, created
from net._http_response
order by created desc
limit 5;
```

A dry run answers `{"occasion":{...},"dryRun":true,"planned":3,"skipped_already_sent":0,"emails":[{"to":"a***@example.com","subject":"..."}]}`. A real run answers `{"occasion":{...},"planned":3,"sent":3,"failed":0,"skipped_already_sent":0}`. `sent` counts only emails Resend accepted, and `failed` are ones that were not sent and will be retried on the next run. A 401 means the cron secret is out of sync, and a 500 with "row cap" in the Edge Function logs means more than 999 tenants or payments were returned, so nothing was sent. That needs a code change before it can run.

To see what has been sent:

```sql
select tenant_id, paid_for_month, occasion, created_at
from public.rent_reminder_log
order by created_at desc limit 50;
```

## 7. Daily reconciliation

### What it does

Every morning, `reconcile-payments` compares the previous day (Accra time) as Paystack saw it with what our `payments` table says. It never changes a payment. It only reads payments and rooms, and asks Paystack questions.

After each run it:

- saves one row to `reconciliation_runs`
- sends one email to `ADMIN_NOTIFY_EMAIL`

You always get an email. "All matched" means it ran and found nothing. If no email arrives by about 06:15 UTC, the job did not run, so check it as in section 5.

### When it runs

Daily at 06:00 UTC (06:00 in Accra) as the pg_cron job `reconcile-payments-daily`. It checks the previous full day, from midnight to midnight in Accra.

### Run it by hand for one day

In the Supabase SQL editor (change the date):

```sql
select net.http_post(
  url := 'https://uxigwsuhfcqdxdascpor.functions.supabase.co/reconcile-payments',
  headers := jsonb_build_object(
    'Content-Type', 'application/json',
    'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret_send_rent_reminders')
  ),
  body := jsonb_build_object('date', '2026-12-19'),
  timeout_milliseconds := 120000
) as request_id;
```

Wait about 30 seconds, then read the answer using the `request_id` it returned:

```sql
select status_code, content::jsonb as result, error_msg, created
from net._http_response
where id = <request_id>;
```

The date must be a finished day in Accra. Today and future dates are refused.

### Reading a result

- **`status_code` 200** with `"issue_count": 0`: all matched.
- **200** with a number of issues: read the email. Each issue is one block, with the payment id, the reference, the amounts and what to do.
- **502**: Paystack could not be reached. You get a "FAILED" email. Run it again by hand later.
- **500**: our database could not be read. You get a "FAILED" email. Check the function logs.
- **401**: the cron secret is out of sync (section 4).

Past runs:

```sql
select run_at, window_from, paystack_count, db_count, issue_count, error
from public.reconciliation_runs
order by run_at desc
limit 14;
```

`issues` on each row holds the full list.

### What to do for each issue

**Paid at Paystack, missing in our database.** Paystack took money with a reference we have no record of. Look it up in the Paystack dashboard. If it is not rent for a room in the app, refund it (refunds-and-disputes.md).

**Paid at Paystack, not marked paid in our database.**
- If it is **flagged**, resolve the flag as in section 2.
- If it is flagged `duplicate_paid_month`, the month was already paid, so refund this payment.
- If it is **pending and not flagged**, the webhook or the 5-minute job has not caught up yet. Check again tomorrow, and look at the `expire-pending-payments` logs.
- If it is **failed**, Paystack has the money but we gave up on it. Decide whether to accept it or refund it (section 2).

**Marked paid in our database, not successful at Paystack.** Do not count this money. Check the reference in Paystack. If it was reversed or never succeeded, mark the payment failed with a note and tell the landlord.

**Amount does not match Paystack / Currency is not GHS.** Something was marked paid with different money from what we expected. Check the transaction in Paystack, refund anything that should not have been taken, and correct the record with a note.

**Month paid more than the rent.**
- If a payment **logged by hand** is part of it, ask the landlord which entry is wrong and correct it with a note.
- Otherwise, refund the extra to the tenant and mark the extra payment failed with a note.
- A flagged `duplicate_paid_month` payment listed in the block is the likely cause.

**Platform share is not what the fee should give.** Open the transaction's split in Paystack and check the landlord's settlement (settlement-failures.md). Also check whether `PLATFORM_FEE_PERCENT` was changed: payments made before a fee change will show here on the day of the change.

**Could not check with Paystack.** A single lookup failed or the per-run lookup limit was reached. Check the reference in the dashboard. It is checked again whenever that day is run again.

**Warnings at the top of the email:**
- "Paystack returned more transactions than one run reads" means some were not checked. Tell a developer, since the page limit needs raising.
- "PLATFORM_FEE_PERCENT is missing or invalid" means the platform-share check was skipped.

## 8. Incident checklist

Use this when payments look wrong, many are flagged, tenants say they were charged but the app did not update, landlords say they were not paid, or a key may have leaked.

1. **Contain.** If a key may have leaked, rotate it now (section 4). If charges are going wrong, stop new charges for the affected landlords by setting their `payout_status` to `pending_approval`. Set it back to `active` once fixed. Do not delete any data.
2. **Look.**
   - Edge Function logs for `paystack-webhook`, `paystack-initiate-payment` and `expire-pending-payments`
   - **Payments to review**
   - the Paystack dashboard for the affected references and settlements
   - status.paystack.com for MTN or Telecel maintenance, which can delay payouts (section 3)
   - the SQL in sections 2 and 5
3. **Compare.** For each affected payment, compare what Paystack collected and split with the `payments` row. Paystack is the source of truth for money.
4. **Fix the records** as in section 2. Put a note on every row you change, and never delete rows.
5. **Tell people.** Contact affected tenants and landlords, and refund through Paystack ([refunds-and-disputes.md](refunds-and-disputes.md)).
6. **Write it up.** Record the date, what happened, the impact (people and GHS), the cause, what you changed and what will stop it happening again. Keep the write-up with the other docs in `docs/`.

## 9. Admin two-factor authentication

Admins must sign in with a code from an authenticator app (TOTP) as well as their password. The admin app asks for it before it requests any admin data, and once the database migration `20261221100000_admin_requires_aal2.sql` is applied, the database refuses admin access to any session that has not passed the code check.

### Enrolling

1. Sign in to the admin app. With no authenticator set up, it shows the setup screen.
2. Scan the QR code with an authenticator app, or type the secret in by hand.
3. Enter the 6 digit code and press **Verify and turn on**.
4. Open **Security** and press **Add another authenticator** to enrol a second device.

### Why two devices

If the only authenticator is lost, nobody can sign that admin in until someone removes the factor by hand. A second device means one lost phone does not lock the admin out. The Security area will not let you remove your last authenticator.

### Rollout order

Do these in this order, and never apply the migration first.

1. Deploy the web app with the 2FA screens. The database does not require 2FA yet, so admin access keeps working.
2. Each admin signs in, enrols an authenticator and adds a second device.
3. Check that every admin has finished step 2.
4. Apply `supabase/migrations/20261221100000_admin_requires_aal2.sql`. After this, `is_admin()` is true only for a session that has passed the code check, so every admin screen, function and policy needs it.

If the migration is applied before an admin has enrolled, that admin sees empty queues and refusals until they enrol. To undo it, run the previous definition of `is_admin()` from `20261215000000_manual_landlord_verification.sql`.

### If an admin loses their authenticator

Not confirmed: these steps have not been tested yet.

1. Check who is asking and that they really are that admin.
2. In the Supabase dashboard, open Authentication, then Users, find the admin and remove their MFA factor. Or in the SQL Editor, run `delete from auth.mfa_factors where user_id = '<admin user id>';`.
3. The admin signs in again and sees the setup screen. They should enrol two devices.
4. If the admin still has a second authenticator, they do not need any of this: they can use **Use a different authenticator** on the code screen.

Not confirmed: whether a session that already passed the code check keeps access after its factor is removed, until the token refreshes.
