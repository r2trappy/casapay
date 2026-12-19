# Refunds and disputes on a split payment

Use this when a tenant asks for money back, paid twice, paid the wrong amount, or when a bank or the tenant's network raises a dispute (a chargeback).

## What "split" means here

Every rent payment is divided when it is paid:

- A platform fee (currently 1.5%) goes to CasaRentPay.
- Paystack's processing fee comes out of the landlord's side. Landlords are told this before payments start.
- The rest goes to the landlord's subaccount and is paid to their mobile money number the next working day.

Example for GH₵10: platform GH₵0.15, Paystack GH₵0.20, landlord GH₵9.65.

## Important: check how Paystack handles split refunds first

It has not been confirmed from Paystack’s public pages exactly which party a refund is taken from on a split payment, or whether Paystack returns its processing fee on a refund. Before the first real refund:

1. Ask Paystack support: "For a split payment with a subaccount, when we refund the customer, which balance is debited, and is the processing fee returned?"
2. Try it once with a GH₵1 payment between your own numbers and watch where the money moves.

Write the answers at the bottom of this file so the next person does not have to ask again.

## Who pays what (the rule we follow)

- **The tenant is made whole.** A valid refund returns the full amount the tenant paid.
- **If the landlord has not been paid out yet,** the refund should come out of the landlord's share. Their payout is reduced or cancelled.
- **If the landlord has already been paid out,** the refund is taken from CasaRentPay's balance first so the tenant is not kept waiting. CasaRentPay then recovers that money from the landlord, by agreement, from a future payout. Tell the landlord this in writing.
- **The platform fee** is returned to the tenant along with the rest. CasaRentPay does not keep a fee on a refunded payment.
- **Paystack's processing fee** may not be returned by Paystack. Decide in advance who carries it. The default is that CasaRentPay carries it when the problem was our fault (for example, a duplicate charge), and the landlord carries it when the landlord asked for the refund.

## Step 1: Decide if the refund is valid

Valid reasons: paid twice for the same month, wrong amount charged, payment sent to the wrong room, or the landlord agrees the tenant should be refunded.

Not valid: the tenant simply changed their mind and the landlord does not agree. In that case the tenant and landlord settle it between themselves. CasaRentPay is not the judge of a rent disagreement.

## Step 2: Find the payment

1. Ask the tenant for the date, amount and room.
2. Find it under "Payments to review" in the admin screen, or in the Supabase SQL editor:

```
select p.id, p.created_at, p.amount, p.status, p.paid_for_month,
       p.provider_transaction_id, p.subaccount_code,
       p.platform_share, p.paystack_fee, p.landlord_share
from payments p
where p.status = 'paid'
order by p.created_at desc
limit 20;
```

3. Write down the payment id and the `provider_transaction_id` (the Paystack reference).

## Step 3: Check if the landlord has been paid out

In the Paystack dashboard open Settlements and find the subaccount (the `subaccount_code` from the payment). If the settlement that includes this payment is already marked success, the landlord has been paid.

## Step 4: Reverse it in the Paystack dashboard

1. Go to Transactions and search for the reference.
2. Open the transaction and choose the refund option. Enter the full amount, or a smaller amount for a partial refund.
3. Confirm. Paystack returns the money to the tenant's mobile money wallet. This can take several working days.
4. Note the refund reference Paystack shows. If the refund option is not shown for a mobile money payment, contact Paystack support with the transaction reference. Mobile money refunds are sometimes handled by Paystack rather than from the dashboard.

Never refund by sending money from a personal account. It cannot be tracked.

## Step 5: Record it in the database

CasaRentPay has no refund status yet. A payment can only be pending, paid or failed. Keep the record as follows.

For every refund, add a note so the history is not lost:

```
update payments
set note = coalesce(note, '') || ' | REFUND: GH₵<amount> on <date>, Paystack refund ref <reference>, reason: <reason>'
where id = '<payment id>';
```

For a full refund where the tenant should owe that month again, also set the status so the app does not show the month as paid:

```
update payments set status = 'failed' where id = '<payment id>';
```

Ask a developer to run this for you the first few times. Do not change the amounts or the shares. For a partial refund, leave the status as paid and only add the note, and tell the tenant what they still owe.

## Step 6: What to tell the landlord

"A refund of GH₵<amount> has been made to your tenant <name> for <month>. This is because <reason>. Your share of this payment is reduced by GH₵<amount>. [If you were already paid: the amount will be taken from your next payout.] You will get a message with the details."

Do this in writing (email), so there is a record.

## Step 7: What to tell the tenant

"We have started a refund of GH₵<amount> to your mobile money number. It can take up to <number> working days to appear. Your reference is <refund reference>. If it has not arrived after that time, reply to this message."

If the tenant still owes rent for the month after the refund, say so clearly.

## Disputes and chargebacks

A dispute means the tenant, their network or their bank asked Paystack to reverse the payment.

1. Paystack emails you and shows the dispute in the dashboard. There is a deadline to respond, usually a few days. Do not miss it.
2. Gather evidence: the payment record, the receipt email, the landlord's confirmation that the tenant lives in the room, and any messages with the tenant.
3. Respond in the Paystack dashboard before the deadline.
4. If you lose, Paystack takes the money back. Treat it as a refund, and follow steps 5 to 7 above.
5. Tell the landlord that a dispute was raised, and what the result was.

## Answers from Paystack support

(Fill these in after you ask them.)

- Which balance is debited on a split refund: 
- Is Paystack's fee returned: 
- Do mobile money refunds work from the dashboard: 
