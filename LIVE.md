# Switching Stripe to live

> **Done on 2026-12-09.** The shop runs on live keys and has taken,
> confirmed and refunded a real order — CHF 21.90, paid by TWINT. What
> follows is the record of how, and the recipe for whoever has to do it
> again. `SWITCH.md` is the same thing written to be followed rather than
> read, and ends with what came out differently from the plan.

Everything in the shop already works; what changes is which Stripe account
it talks to. Test and live mode share no objects at all — every product,
price, coupon and webhook has to exist twice — so this is a list of things
to create and ten variables to swap, in an order that cannot leave the shop
half-switched.

Read it once before starting. The dangerous state is not "not yet live", it
is "live keys with test price ids", which takes real money for a charge
Stripe cannot complete.

## The 15% code must not reach a gift card

`zuno-15` had no product restriction, and the checkout offers the
promotion-code field to any cart without a voucher code — including one
holding a gift card. Someone buys a CHF 100 card, types ZUNO15, pays CHF 85
and receives CHF 100 of credit, with no redemption limit on either the
coupon or the code.

**Fixed in the sandbox on 2026-10-05**, which is also the recipe for live.
A coupon's `applies_to` can only be set when the coupon is created, and
Stripe will not have two active promotion codes with the same string, so it
took four steps in this order:

```
POST   /v1/coupons                  id=zuno-15-coffee
                                    name=ZUNO 15%  percent_off=15  duration=once
                                    applies_to[products][0]=<the 200 g product>
                                    applies_to[products][1]=<the 500 g product>
DELETE /v1/coupons/zuno-15          # frees the string ZUNO15
POST   /v1/promotion_codes          promotion[type]=coupon
                                    promotion[coupon]=zuno-15-coffee
                                    code=ZUNO15
GET    /v1/coupons/zuno-15-coffee   # applies_to is there, or it was not set
```

Deleting the old coupon leaves its promotion code in place but inactive, so
the history stays readable. Stripe then applies the 15% to the coffee lines
only, and a mixed cart still works the way a customer would expect.

**Done in live mode on 2026-12-05**, where `zuno-15` had never existed, so
it took two calls: the coupon `zuno-15-coffee` with `applies_to` set to the
two coffee products, then the promotion code `ZUNO15` on it. Under this API
version `promotion_codes` wants `promotion[type]=coupon` and
`promotion[coupon]=…` rather than a bare `coupon=…`.

The last line of the recipe cannot be carried out through the connector:
this API version does not serialize `applies_to` on a coupon at all — the
sandbox coupon, where the restriction is demonstrably in place, reads back
without it too. So its absence proves nothing either way, and the one place
that shows the truth is the Dashboard: **Product catalogue → Coupons → ZUNO
15%**, which must name the two Castano products. `applies_to` cannot be
added afterwards, so if it is missing the coupon has to be built again from
the start.

## What has to exist in live mode

Created from the sandbox, field for field. `tax_behavior: inclusive`
throughout — the shelf price is what is paid.

**Two products, shippable, `unit_label: bag`, `tax_code: txcd_99999999`:**

| Name | metadata | Prices |
| --- | --- | --- |
| ZUNO Castano — 200 g | `sku=castano-200g`, `weight_g=200` | CHF 12.90 (default) · CHF 11.00 with `sku=castano-200g, tier=fnf` |
| ZUNO Castano — 500 g | `sku=castano-500g`, `weight_g=500` | CHF 24.90 (default) · CHF 20.00 with `sku=castano-500g, tier=fnf` |

Both description `Arabica 70% / Robusta 30%, roasted in Bern. Cappuccino and
espresso.`, both `url=https://worldofzuno.com/#product`.

**The shelf changed on 2026-12-29**, from CHF 14.90 and CHF 29.90. A Price
cannot be edited in Stripe, so these are new objects and the products were
pointed at them; the two old ones are deactivated and carry a `note` saying
which price replaced them. Family & Friends was deliberately left at CHF
11.00 and CHF 20.00, so the tier is now 15% and 20% off instead of 26% and
33%. Two further prices were deactivated in the same pass: the orphans of
the duplicate products created in error on 2026-12-05, whose products were
archived at the time but whose prices were not.

Seven prices are active and no more: the two above, the two Family &
Friends, and the three gift-card amounts.

The Family & Friends prices hang off the **same two products**, as a second
price each. They are prices rather than a discount because the two sizes are
reduced by different amounts (−14.73% and −19.68%) and a Checkout Session
takes at most one coupon.

**One gift card product, `shippable: false`, `metadata kind=giftcard,
sku=gift`,** description `Stored value for the ZUNO shop. Delivered by email
as a code; no postage, nothing to ship.`, `url=https://worldofzuno.com/#gift`
— with three prices:

| Price | metadata |
| --- | --- |
| CHF 25.00 | `kind=giftcard, sku=gift-25` |
| CHF 50.00 | `kind=giftcard, sku=gift-50` |
| CHF 100.00 | `kind=giftcard, sku=gift-100` |

The chosen-amount option has no price of its own: the amount is sent inline
against the product, clamped server-side to CHF 15–200, and the card is
issued from what Stripe says was **paid**.

**The coupon and its code**, as above, plus a promotion code `ZUNO15` on it.

**Nothing for postage.** The shipping rate is built inline per session from
`shipping_rate_data`, so there is no live object to create and no second
place for the CHF 7.00 and the CHF 45 threshold to drift.

**The payment methods.** Card, Apple Pay and TWINT are a payment-method
configuration on the account, not something the code asks for. Live mode has
its own, and it did not match: TWINT and PayPal were both off there while the
sandbox offered them, which would have cost every Swiss customer the way they
usually pay. TWINT is on now; PayPal and Amazon Pay are deliberately off.

**Link is still on, and has to be switched off by hand.** The Stripe
connector exposes no write operation for a payment-method configuration, only
`GET`, so this is the one item that cannot be done from here: **Dashboard →
Settings → Payments → Payment methods**, turn Link off on configuration
`pmc_1ULOPyCX36OCH36sXCm9itak`. The Terms now list the three above and
nothing else, so until that switch the checkout offers one method more than
the Terms admit. Check the Dashboard again before the first real customer,
and keep that list and the Terms in step.

Since 2026-12-09 that last sentence is not left to anybody's memory.
`netlify/functions/payment-methods.mjs` asks Stripe once a day what the
checkout would actually offer and mails an alarm when it is not the list in
the Terms, staying silent when the two agree. Its `PROMISED` constant and
the Terms are tied together by a test that reads the page, so the two
cannot drift apart without going red. It only reads: switching a method
back on is a decision about the business, and the outage that prompted it
was Stripe declining the account for its category, where flipping the
setting back would have been arguing with a review rather than answering
it.

## What is in live mode now

Created, read back and confirmed on 2026-12-05 in `acct_1ULOPSCX36OCH36s`.

| Object | Live id |
| --- | --- |
| Castano 200 g | `prod_VM6kkghrlO7v5l` |
| Castano 500 g | `prod_VM6kCsI6RO31bJ` |
| Gift card | `prod_VNGsiJYIan0sUZ` |
| Coupon | `zuno-15-coffee`, 15% once, coffee only |
| Promotion code | `promo_1UjPkDCX36OCH36s1zPY6FLt` = `ZUNO15` |
| Webhook endpoint | `we_1UjPfoCX36OCH36s43OwSRqL` |

The prices are in the variables table below.

### Two things in there are rubbish and have to stay that way

The products and prices above date from 2026-12-02. On 2026-12-05 a second,
complete set was created on top of them in the belief that the account was
empty — the listing had not been read first. They are duplicates of the same
three products at the same prices, which in a Dashboard showing two of
everything is a way to wire the shop to the wrong half of its own catalogue.
They are archived, their prices deactivated, and their `sku` metadata
cleared so nothing can match them by SKU; each carries a `note` pointing at
the id to use instead:

```
prod_VkvSUUXfEM5Ecx  →  use prod_VM6kkghrlO7v5l
prod_VkvSWeMJg90CL8  →  use prod_VM6kCsI6RO31bJ
prod_VkvW0AjoztDZ06  →  use prod_VNGsiJYIan0sUZ
```

Two of their prices, `price_1UjPbqCX36OCH36slmwhfuiK` and
`price_1UjPc0CX36OCH36sM1YmCT5X`, are still `active` because Stripe will not
deactivate a price that is a product's `default_price`. The product being
archived is what stops them being usable, and neither id appears in any
variable.

A stale promotion code `promo_1UjPgQCX36OCH36ssFFpmqyV`, also reading
`ZUNO15`, points at the deleted first coupon. It cannot be deactivated from
here — this API version has no POST for a promotion code — and two active
codes spelling `ZUNO15` means Stripe picks one of them when a customer types
it. **Deactivate it in the Dashboard before the first real customer**:
Product catalogue → Coupons → the archived one → its promotion code → turn
it off. Until then, treat `ZUNO15` as not yet working.

Nothing in live mode has taken a payment, so none of this has touched money.

## The webhook

One endpoint, `https://worldofzuno.com/.netlify/functions/stripe-webhook`,
with exactly these four events:

```
checkout.session.completed
checkout.session.async_payment_succeeded
checkout.session.async_payment_failed
checkout.session.expired
charge.refunded
charge.dispute.created
charge.dispute.closed
```

`charge.refunded` is the one that stops a refund being invisible: without
it a refunded order still reads as paid, the bags stay counted as sold,
and a gift card bought in that order stays spendable.

The two dispute events were added on 2026-12-09. A chargeback is the only
thing that happens to an order with a clock on it: the customer's bank
takes the money back and Stripe gives a window to answer with evidence,
and a window that passes unanswered is a case lost by default. Without
these the shop would have learned of one only if somebody happened to read
a Stripe mail. The handler raises the order, the amount, the reason and
the deadline, and does nothing else — it does not restock and does not
answer the dispute, because a dispute is not a refund and may yet be won.

Its signing secret is **not** the test one. Each endpoint has its own.

## The ten variables

All in Netlify, all read at cold start, so none of them takes effect until
the next deploy.

| | |
| --- | --- |
| `STRIPE_SECRET_KEY` | `rk_live_…`, from the Dashboard — see below |
| `STRIPE_PRICE_CASTANO_200G` | `price_1Urx4wCX36OCH36sgftTqZBT` |
| `STRIPE_PRICE_CASTANO_500G` | `price_1Urx5CCX36OCH36sYxmkmh60` |
| `STRIPE_PRICE_FNF_CASTANO_200G` | `price_1UiCZ5CX36OCH36sbpoUXsW5` |
| `STRIPE_PRICE_FNF_CASTANO_500G` | `price_1UiCZ9CX36OCH36sAD3dN0yl` |
| `STRIPE_PRICE_GIFT_25` | `price_1UiCZ5CX36OCH36siFVbaUI9` |
| `STRIPE_PRICE_GIFT_50` | `price_1UiCZ4CX36OCH36stNNFI2Nr` |
| `STRIPE_PRICE_GIFT_100` | `price_1UiCZ4CX36OCH36syTkVRRXX` |
| `STRIPE_PRODUCT_GIFT` | `prod_VNGsiJYIan0sUZ` — **already correct, leave it** |
| `STRIPE_WEBHOOK_SECRET` | `we_1UjPfoCX36OCH36s43OwSRqL`'s secret, from the Dashboard |

So it is nine variables to change, not ten. The live products were created
with the sandbox product ids copied across, which Stripe permits for a
product but not for a price, so `STRIPE_PRODUCT_GIFT` already holds the
right value in both modes and the shop's mode marker keeps working either
way. Confirm the value above rather than assuming it: a product id that
resolves in both accounts is easy to misread as the wrong one.

`STRIPE_PRICE_GIFT_25` is the odd one out: it is stored as four separate
context values (dev, branch-deploy, deploy-preview, production) instead of
one `all`, so it takes four edits, or one delete and one create scoped to
`all` like its neighbours.

`RESEND_WEBHOOK_SECRET` is Resend's, not Stripe's, and does not change
when Stripe does.

### The live key is `rk_live_`, not `sk_live_`

Stripe no longer hands a new account a ready-made secret key. Its dialog
asks what the key is for and which APIs it may touch, and anything short of
full access comes back as a restricted key, `rk_live_…`. The one this shop
uses may create, list and retrieve Checkout Sessions, create a coupon and
retrieve a price — the five calls the code makes — and may not move money
off the account.

`liveNow()` in `lib/giftcard.mjs` therefore reads the middle of the key,
not its front. It matched `sk_live_` alone until 2026-12-09, which would
have called this key test mode and let every gift card minted while testing
be spent as real money. If a future key is issued in a shape that is
neither `…_live_…` nor `…_test_…`, that function is the one place to change.

Netlify's API cannot update a variable that already exists — it answers 422
whatever the value — so each one is deleted and created again. Doing it in
the Dashboard avoids that entirely.

`FNF_CODES`, `ADMIN_TOKEN`, `MAIL_*` and `RESEND_API_KEY` do not change.

### Scope and the secret flag — do this while you are in there

Every one of the seventeen variables is currently scoped to **builds,
functions, post-processing and runtime**, and none is marked as containing
a secret value. Nothing here needs any of them at build time: the build
command is `echo`, because `site/` is already finished. What that scope
does mean is that a `postinstall` script in any dependency — the tree holds
`next`, `three` and `@playwright/test` — runs with the Stripe secret key,
the Resend key, both signing secrets and the admin token in its
environment, and that their values are readable in plain text in the
Netlify UI and can be printed into a build log.

Set every variable to **functions and runtime** only, and tick **contains
secret values** on these five:

| | |
| --- | --- |
| `STRIPE_SECRET_KEY` | the shop's money |
| `STRIPE_WEBHOOK_SECRET` | lets somebody forge an order |
| `RESEND_API_KEY` | lets somebody send mail as ZUNO |
| `RESEND_WEBHOOK_SECRET` | lets somebody forge a bounce |
| `ADMIN_TOKEN` | the back office |

In the Dashboard: **Site configuration → Environment variables**, then for
each one **Options → Edit**, untick the scopes, tick the secret box, save.
Two minutes for all seventeen. A step-by-step version of this, with the
values filled in, is in `SWITCH.md`.

With the CLI it is one line each, and `--secret` only on the five:

```
netlify env:set STRIPE_SECRET_KEY "rk_live_…" --scope functions,runtime --secret
netlify env:set STRIPE_PRICE_CASTANO_200G "price_…" --scope functions,runtime
```

A secret value cannot be read back afterwards, which is the point — so set
it from the value you have in hand, not from a copy you intend to fetch
later.

**Do it at the same time as the rotation.** The three secrets that have
been handled loosely so far (`ADMIN_TOKEN`, `RESEND_API_KEY`,
`RESEND_WEBHOOK_SECRET`) are being replaced anyway, and a new value typed
into a correctly scoped, secret-flagged variable is one step rather than
two. The live Stripe key has never existed yet, so it starts out right.

Not done from here on purpose: Netlify's API cannot change an existing
variable, only delete it and create it again, so doing this through the
API would take the live shop's credentials away for as long as the two
calls take, and would mean writing secret values back from somewhere they
should never have been kept.

## The order, and why

1. **Create everything in live mode first.** Nothing in the shop reads it
   yet, so there is no hurry and no risk.
2. **Create the live webhook endpoint** and note its signing secret.
3. **Swap all ten variables in one sitting.** Between the first and the last
   the shop is still running on the old ones, which is why this is not done
   across a lunch break.
4. **Deploy.** Until this, nothing has changed for anybody: the running
   functions still hold the old environment.
5. **Buy something, with a real card, for real money.** Then refund it.
   There is no live equivalent of a test card, and a shop whose first real
   charge is a customer's is a shop nobody has tested.
6. **Check all four:** Stripe shows the payment; the webhook delivery shows
   200; the mail arrives; the back office lists the order and the stock has
   gone down by one.

## Proving nothing is half-switched

The failure that costs money is live keys with test price ids. It announces
itself — Stripe refuses the session with *No such price* — so the shop
cannot charge for it. Check the mode marker instead:

```bash
curl -s https://worldofzuno.com/.netlify/functions/stock-levels      # still answers
curl -so /dev/null -w '%{http_code}\n' -X POST \
     -H 'content-type: application/json' -d '{}' \
     https://worldofzuno.com/.netlify/functions/stripe-webhook        # 400 = running
```

Then in `/admin/`: the mode marker at the top right reads **live** as soon
as a live card exists, derived from the cards themselves rather than from
configuration, so nobody voids a real card thinking it is a test one.

Keep the sandbox keys somewhere. Going back is the same ten variables and a
deploy.

## What can be done for you

With the account activated and the Stripe connector pointed at it, the
products, prices, coupon, promotion code and webhook endpoint can all be
created through the API in a few minutes, from the values above. The two
things that cannot: the secret key and the signing secret have to be copied
out of the Dashboard by hand, because Stripe shows each exactly once.
