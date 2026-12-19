# When a landlord payout fails or never arrives

Use this when a landlord says "a tenant paid but I did not receive my money", or when Paystack reports that a settlement failed.

## How the money normally moves

1. The tenant pays through CasaRentPay. Paystack collects the payment.
2. Paystack splits it: CasaRentPay's platform fee goes to our main account, and the rest (less Paystack's fee) goes to the landlord's subaccount.
3. Paystack pays the landlord's subaccount out to their mobile money number on the next working day.

"Paid" in CasaRentPay means the tenant's payment succeeded. It does not mean the landlord already has the money. The landlord is only paid the next working day, and weekends and public holidays add a delay.

## Step 1: Wait the right amount of time

Do not treat a payout as failed until one full working day has passed after the payment. Count Saturdays, Sundays and Ghana public holidays as non-working days.

## Step 2: Find the payment in CasaRentPay

1. Sign in to the CasaRentPay admin screen. Check "Payments to review" for anything flagged, failed or stuck.
2. For a normal paid payment, ask the landlord for the tenant's name, the month and the amount. You can also find it in the Supabase SQL editor:

```
select p.id, p.created_at, p.amount, p.status, p.provider_transaction_id,
       p.subaccount_code, p.platform_share, p.paystack_fee, p.landlord_share
from payments p
where p.status = 'paid'
order by p.created_at desc
limit 20;
```

3. Write down two things: the `provider_transaction_id` (the Paystack reference) and the `subaccount_code` (it starts with ACCT_).

## Step 3: Find it in the Paystack dashboard

1. Open the Paystack dashboard and go to Transactions. Search for the reference. Open the transaction. It should show the split: how much went to the subaccount and how much stayed with us.
2. Go to Settlements. Find the settlement for the subaccount code. Paystack lists settlements per subaccount, with a status such as pending, success or failed, and the date.
3. To see the subaccount itself, find the Subaccounts page in the dashboard (the menu name can change, so use the dashboard search if you cannot see it). Check that the subaccount is active and that the bank (MTN, Vodafone or AirtelTigo) and the number are the ones the landlord gave us.

## Step 4: Work out what went wrong

- **Settlement is still pending and it has been less than one working day.** Nothing is wrong. Tell the landlord the date Paystack shows.
- **Settlement failed, or Paystack shows a wrong or inactive number.** The mobile money number may be wrong, not registered for mobile money, or the wallet may be blocked or closed. Go to Step 5.
- **MoMo limits.** A wallet can reject a payout that goes over its balance limit or its daily limit. Ask the landlord to check their wallet limits with their network, and to try a larger or upgraded wallet if needed.
- **Subaccount not verified or not active.** Paystack may hold settlements until the subaccount details are confirmed. Contact Paystack support with the subaccount code and ask what is blocking it.
- **Paystack settlement delay.** If the settlement is not failed but is late, contact Paystack support with the transaction reference and the settlement date.
- **The payment was flagged by CasaRentPay.** A flagged payment did not match what we expected (amount, currency or subaccount) and was left unpaid. Do not tell the tenant it is complete. Check it in Paystack first.

## Step 5: Contact the landlord

Use the landlord's email, or call them. Ask:

1. Which number and network should receive the money?
2. Is that wallet active, and can it receive money from a business?
3. Is the name on the wallet the same as the legal name on their CasaRentPay verification?

Never ask for a PIN, password or full card details.

## Step 6: Change the payout details safely

Always do this through the app so there is a record and a 24 hour safety hold. Never edit payout details directly in the database or in the Paystack dashboard.

1. The landlord signs in, opens Payouts, and enters the new network and number.
2. CasaRentPay checks the number with Paystack and shows the account name. The landlord confirms.
3. You and the landlord both get an email. The change waits 24 hours before it can be approved.
4. After the hold, approve it in the admin screen under "Payout details to review". A new subaccount is created and used for future payments.
5. If the landlord did not ask for the change, reject it and contact the landlord on a number you already know.

A payout change only affects future payments. Money that already failed has to be re-sent by Paystack. Ask Paystack support to retry the failed settlement to the corrected account, giving them the settlement reference. Do not pay the landlord from a personal account.

## Step 7: What to tell the tenant

The tenant has paid and does not owe anything again. Say this in plain words:

"Your payment went through and your landlord has been told. There was a delay in paying it out to your landlord. You do not need to pay again."

Never ask a tenant to pay a second time because of a payout problem.

## Step 8: Keep a record

Write down the payment id, the Paystack reference, the settlement reference, what went wrong, who you contacted and the date it was fixed. Keep it where you keep your other business records.
