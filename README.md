# TipAway demo
Open index.html for the local prototype. Use a test password. Accounts live in browser storage, which is editable and unsuitable for sensitive data. Static preview links include a snapshot of the public profile and cannot sync tips. File links work only at the same local path.

## Shared demo
Run node server.mjs with Node.js 24 from this folder. Open http://localhost:3131 or use a trusted network address reachable by testers. Sign up with a display name, permanent username and test password. Your public URL ends in /#tip=username. Share it from the dashboard. Refresh recent tips after a guest sends a simulated tip. Use the same username and password to log in again. Server accounts are separate from standalone and prior anonymous demos.

Only a simulated bank selection is saved. No real bank data, verification, payments or payouts. Use dummy data only. Sessions expire after 24 hours or a server restart. This development server stores data in demo.sqlite. Do not expose it publicly or serve the database as a static file.

## Paystack integration · Node 24

The standalone file and default server use simulations. For hosted checkout run the server from a private working directory. Keep secrets outside the web root, source control and browser. Use a fresh database for each environment. These settings are examples for a local test.

    PAYSTACK_MODE=test
    PAYSTACK_SECRET_KEY=sk_test_REPLACE
    APP_ORIGIN=http://localhost:3131

Save these settings privately and run node --env-file=/path/to/private.env server.mjs. After signup or from Dashboard → Connect bank, select a Nigerian bank and enter a 10-digit account number. Use only Paystack test data in test mode. The standalone demo uses 0123456789 and a fictional name.

The server lists Nigerian banks and resolves the account name with Paystack. Confirmation creates a subaccount. No manual environment mapping is required. Each lookup expires after three minutes. Re-enter the number to retry. Replacing a connected account requires your TipAway password. If approval is pending, select Check status later. Existing payouts continue to the previous bank until replacement approval. Check Paystack for orphaned subaccounts if a request times out.

The server sends the account number to Paystack and retains the subaccount code and masked bank label. Avoid logging request bodies or outbound URLs. Name resolution alone does not establish ownership or meet KYC requirements. Review existing payout records before upgrading because previously saved mappings now come from the database.

Use an externally reachable HTTPS origin without a trailing slash for end-to-end tests. Configure the matching Paystack webhook URL as https://YOUR-HOST/api/paystack/webhook. Use the same origin for browsing and APP_ORIGIN. The server sets a per-transaction return URL. Enable Card and Pay with Transfer for NGN in Paystack. Supported options depend on the merchant account. Test both from a shared link with Paystack test details. Confirm each reference once in Paystack and check the dashboard after Refresh. The local mock suite does not replace these tests.

Amounts are whole naira converted to kobo. The checkout requests zero platform share and assigns Paystack fees to the subaccount. Confirm terms and fees with Paystack. Dashboard totals are gross successful charges, not bank settlement confirmations. Paystack manages settlement timing. Server-side verification checks the reference, amount, currency, mode and recipient metadata. A callback alone cannot credit a tip. A pending page can be rechecked. Never pay again while confirmation is outstanding.

Before live use obtain Paystack approval for tipping and split payments, complete recipient compliance checks, use HTTPS and a dedicated private database directory, review access controls, add abuse protection, operational reconciliation, refund/dispute handling and backups. Only then use PAYSTACK_MODE=live, live credentials, verified live subaccounts and ENABLE_LIVE=yes. This prototype does not track later refunds, chargebacks or actual settlement events.

## Local integration checks
With Python Playwright, Chromium at /usr/bin/chromium and Node 24 installed, run bash test.sh from the project directory. It runs an isolated mock server and does not contact Paystack.

## Withdrawals
Demo mode simulates withdrawals locally. Sign up, connect a sample bank, open View tip page, send yourself a demo tip, and return to the dashboard. Choose Withdraw, enter an amount or Max and confirm. Expand Withdrawal history to see each transfer and its reference. The prototype minimum is ₦100.

Paystack test mode now uses transfer recipients instead of automatic splits. Reconnect any old test bank. Previously split tips are excluded. Only new verified unsplit test charges less reported processing fees create credit. Transfers require the account password, a funded Paystack test balance and access to Transfers. The platform absorbs any separate transfer charges. Pending transfers reserve the amount. Refresh rechecks pending transfers. Signed transfer events trigger independent verification. Unknown or OTP-required transfers remain reserved until confirmed. Review unresolved references in Paystack before retrying. The mock tests exercise the API contract without contacting Paystack.

Live mode retains direct subaccount settlement and disables manual withdrawals. Never fund withdrawals from previously split charges. Handling live stored balances requires a separate approved funds model, identity checks, liquidity and fee controls, fraud review, refunds, reconciliation and operational handling of uncertain transfers.

## In-app notifications
The private dashboard checks for new alerts every 10 seconds while visible and on return. The bell shows the latest 40 notifications. Mark all as read clears unread alerts through the latest displayed event. New confirmed tips and completed, failed or reversed withdrawals create entries. Only events after installation are included. Live automatic Paystack settlements are separate from manual withdrawals. Email alerts are optional. SMS and background push are not configured.

## Email notifications
Keep the Node server running with persistent SQLite storage and configure a verified sender domain in Resend. Set these private server environment variables and restart the server.

    RESEND_API_KEY=re_REPLACE
    EMAIL_FROM="TipAway <alerts@your-verified-domain.example>"

Open Dashboard → Email & recovery. Enter your current password and a private address and verify the six-digit code within ten minutes in the same session. Turn off alerts there to remove the subscription and cancel queued messages. A message already in flight can still arrive. Standalone HTML only offers a preview.

The server queues new confirmed tip and withdrawal events even when the browser is closed. The worker checks every five seconds, retries transient failures with backoff for up to nine attempts, and logs exhausted notice IDs. Monitor the outbox and Resend delivery logs. A provider acceptance does not guarantee inbox delivery. Non-live messages are marked Test but still send if configured. Leave credentials unset for local demos. Keep Paystack webhooks active for offline payment updates. Automatic live bank settlements do not generate manual withdrawal events.

## Forgot password
Verify an address under Email & recovery before losing access. Existing verified alert addresses are used for recovery. Turning off alerts keeps recovery enabled. Accounts without a verified address cannot use self-service recovery.

On the server with Resend configured, choose Log in → Forgot password? and enter your username. Use the latest six-digit code and set a new password of 8–128 characters. Codes expire after ten minutes, five attempts, replacement, successful use or server restart. Successful reset revokes all existing sessions. Limits and codes are held in process memory for this single-server prototype. Standalone HTML previews the screens only.

## Personal QR codes

Open **Share link & QR** on the dashboard to download a branded PNG or share it through the device’s share menu. If file sharing is unavailable, save the PNG and share it from your files.

Before printing, sign in on your publicly reachable HTTPS site and generate the code there. The QR stores the current site address and personal tip link. Local files and localhost are for preview only. Scan once from a different phone to verify the destination.

QR generation runs locally using qrcode-generator 1.4.4 (see QR-LICENSE.txt).

## Landing page footer

Review the draft privacy policy and terms before launch. Contact Us saves the reply email, message and timestamp in the server database's enquiries table. Review messages there. No email forwarding is configured. The standalone preview cannot submit messages.

## Vercel

The hosted build runs node build.mjs. It uses api/backend.mjs and cloud-pay.mjs with a private Vercel Blob store (BLOB_READ_WRITE_TOKEN). Keep production storage credentials out of untrusted preview deployments. Preserve this store when redeploying. Hosted sign-in uses username and password with a 24-hour session. Browser demo accounts do not transfer. For production email, add RESEND_API_KEY (sensitive) and EMAIL_FROM (a sender on a Resend-verified domain) in Vercel and redeploy. Users verify their address under Email & recovery. Turning off tip alerts keeps recovery active. Reset codes expire after ten minutes or five failed attempts. Resetting signs out all sessions. Resend handles delivery. Check provider logs for bounces. Signed Paystack webhook retries can retry pending tip emails for up to 23 hours. Automatic settlements have no manual withdrawal status in this app. Run node test-cloud-email.mjs for offline tests. Review hosted contact submissions under prod/contact in private storage.

Before taking payments, confirm Paystack supports your business and split settlements. Set the live webhook to https://tipaway-six.vercel.app/api/paystack/webhook and configure PAYSTACK_SECRET_KEY as a sensitive production variable. Set ENABLE_LIVE=yes and redeploy. To pause checkout unset ENABLE_LIVE and redeploy, then reconcile outstanding charges in Paystack. The callback URL is tied to the production domain. Only verified, active subaccounts can receive tips. Paystack handles settlement automatically. Dashboard totals are gross successful charges and do not account for subsequent reversals or refunds.

Run node test-cloud.mjs for mocked payment checks. Verify the provider's subaccount, fee and transaction response fields against an approved integration before inviting payers. Monitor Blob quotas and operation counts. Each account's history is stored with its profile, so plan migration to a transactional ledger before scaling.
