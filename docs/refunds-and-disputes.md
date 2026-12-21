# Refunds and disputes on a split payment

Use this when a tenant asks for money back, paid twice, paid the wrong amount, or when a bank or the tenant's network raises a dispute (a chargeback).

## What "split" means here

Every rent payment is divided when it is paid:

- A platform fee (currently 1.5%) goes to CasaRentPay.
- Paystack's processing fee comes out of the landlord's side. Landlords are told this before payments start.
- The rest goes to the landlord's subaccount and is paid to their mobile money number the next working day.

Example for GH₵10: platform GH₵0.15, Paystack GH₵0.20, landlord GH₵9.65.

## Important: what Paystack does on a split refund is not confirmed

Paystack takes refunds first from the pending payout. Starter Businesses have no Paystack balance.

What Paystack does on a split payment is **not documented and not confirmed**. Our share is small (for example GH₵0.15 on GH₵10). It is not known which balance is debited. Paystack's help centre says its transaction charges are non-refundable, so its processing fee is not returned. This has not yet been seen on a real split refund. The GH₵1 test refund decides it. Before the first real refund:

1. Make a GH₵1 payment between your own numbers and refund it from the dashboard. Watch where the money moves.
2. Ask Paystack support: "For a split payment with a subaccount, when we refund the customer, which balance is debited?"

Write the answers at the bottom of this file so the next person does not have to ask again. Until they are written there, treat the rules below that depend on them as **not confirmed**.

## The refund ladder

Go in this order. Stop at the first one that works.

1. **Paystack dashboard.** Transactions, open the transaction, Refunds tab, New Refund.
2. **Refund by hand.** If the dashboard refund fails, refund the tenant from our own business mobile money wallet. Write a note on the payment (Step 5). Then recover the money from the landlord: ask them to send it back, or agree that it comes off their next payout. Get this in writing (Step 6).
3. **Credit.** Offer the tenant a credit against next month's rent. Do this only if the tenant agrees.

The Paystack Transfers API is not an option now. It needs a Registered Business with a funded balance, and costs GHS 1 per transfer to mobile money.

To do: after the lawyer review, add a line to the landlord terms that covers recovering a refunded amount from the landlord. Do not write legal text before the review.

## Who pays what (the rule we follow)

- **The tenant is made whole.** A valid refund returns the full amount the tenant paid.
- **If the landlord has not been paid out yet,** the refund should come out of the landlord's share. Their payout is reduced or cancelled. Paystack takes refunds first from the pending payout, but how it does this on a split payment is **not confirmed**.
- **If the landlord has already been paid out,** the refund is made first from CasaRentPay's side so the tenant is not kept waiting. Starter Businesses have no Paystack balance, so this may mean the hand refund in the ladder above. CasaRentPay then recovers that money from the landlord, by agreement, from a future payout. Tell the landlord this in writing.
- **The platform fee** is returned to the tenant along with the rest. CasaRentPay does not keep a fee on a refunded payment.
- **Paystack's processing fee** is not returned by Paystack (its help centre says transaction charges are non-refundable). Who carries it is not decided yet. Until it is decided, the working default is that CasaRentPay carries it when the problem was our fault (for example, a duplicate charge), and the landlord carries it when the landlord asked for the refund.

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
2. Open the transaction, open the **Refunds** tab and click **New Refund**. Enter the full amount, or a smaller amount for a partial refund.
3. Confirm. Paystack returns the money to the tenant's mobile money wallet. This can take several working days.
4. Note the refund reference Paystack shows. If the refund option is not shown for a mobile money payment, contact Paystack support with the transaction reference. Mobile money refunds are sometimes handled by Paystack rather than from the dashboard.

If the dashboard refund fails, use step 2 of the refund ladder above. Send the money only from our own business mobile money wallet, never from a personal account. A personal account cannot be tracked. Write a note on the payment as in Step 5.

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

Do this in writing (email), so there is a record. If you refunded by hand, say that the amount must be sent back or will come off their next payout, and ask them to agree.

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

Not confirmed yet. Fill these in after the GH₵1 test refund and the question to Paystack support.

- Which balance is debited on a split refund: not confirmed
- Is Paystack's fee returned: no, Paystack's help centre says its transaction charges are non-refundable
- Do mobile money refunds work from the dashboard: not confirmed
