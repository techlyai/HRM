# Connecting WhatsApp

The HRMS sends these WhatsApp messages to employees:

| Message | When | Meta template name |
|---|---|---|
| Shift reminder with a one-time IN link | A few minutes before each shift | `attendance_reminder` |
| OUT reminder with a one-time link | At shift end | `attendance_out_reminder` |
| Attendance link on demand | Admin presses **Send attendance link(s)**, or the employee asks from the sign-in page | `attendance_link` |
| Leave / permission / missed punch decision | When a request is approved or rejected | `request_decision` |
| Welcome | When HR adds a new employee | `employee_welcome` |

Everything is already built. Until WhatsApp is connected, messages are written to **Admin → Messages** (development) or fail with an alert (production). Nothing in the code needs to change: you only paste keys into **Admin → WhatsApp**.

---

## Option A (easiest): MSG91

MSG91 is an Indian WhatsApp provider ("BSP"). You buy a plan from them, they help get the number approved by Meta, and you get one **auth key**. No Meta developer app, no tokens to renew.

1. Sign up at <https://msg91.com> → buy the **WhatsApp** product.
2. In the MSG91 panel → **WhatsApp → Numbers → Add number**. Follow their steps (Facebook login, business details, OTP to the number). The number must not be in use on the normal WhatsApp app.
3. **Create the 5 templates** in MSG91 → WhatsApp → **Templates**. Use exactly the names, category (**Utility**), language and body shown in **Admin → WhatsApp → step 3**. Wait for "Approved".
4. Copy your **auth key**: MSG91 panel → your profile (top right) → **Authkey**.
5. In the HRMS: **Admin → WhatsApp** → choose **MSG91** → paste the auth key and the WhatsApp number with country code (`91XXXXXXXXXX`) → **Save keys**.
6. **Send test** to your own number with one of the approved templates.

Delivery receipts: MSG91 shows delivered / read in its own panel (**WhatsApp → Logs**). The HRMS marks a message *Sent* when MSG91 accepts it.

If MSG91 support gives you a different send address for your account, put it in **Advanced → MSG91 send endpoint**.

The rest of this guide (sections 1–9) is **Option B: Meta directly**. Skip it if you use MSG91.

---

## 1. Meta Business account

1. Go to <https://business.facebook.com> and create a business account for the company (or use the existing one).
2. Recommended: **Business settings → Security centre → Start verification**. Unverified businesses can only message 250 people a day.

## 2. A phone number

- Use a number that is **not** registered on the WhatsApp or WhatsApp Business app (a new SIM or a landline that can receive an OTP by SMS or voice call).
- This number is the sender employees will see.

## 3. App in Meta for Developers

1. Go to <https://developers.facebook.com/apps> → **Create app** → type **Business** → link it to your business account.
2. On the app dashboard, add the **WhatsApp** product.
3. **WhatsApp → API Setup**:
   - **Add phone number** → enter the number from step 2, the display name (usually the company name) and verify the OTP.
   - Copy the **Phone number ID** (a long number under the number).
   - Copy the **WhatsApp Business Account ID**.
4. **App settings → Basic**: copy the **App secret**.

## 4. Permanent access token

The token shown on the API Setup page expires after 24 hours. Create a permanent one:

1. **Business settings → Users → System users → Add**. Role: **Admin**.
2. **Add assets** → Apps → your app → **Full control**. Also add the WhatsApp account → **Full control**.
3. **Generate new token** → choose your app → expiry **Never** → permissions:
   - `whatsapp_business_messaging`
   - `whatsapp_business_management`
4. Copy the token (it starts with `EAA…`). It is shown only once.

## 5. Host the app on a public address

The links in messages must open on employees' phones, so the app must run on a public **https** address (for example `https://hr.yourcompany.com`), not `localhost`. Enter it as **Public web address** in Admin → WhatsApp (or set `APP_PUBLIC_URL` in `apps/api/.env`).

## 6. Paste the keys

Admin → **WhatsApp** (Super Admin only), step 1:

| Field | Where it comes from |
|---|---|
| Phone number ID | Step 3.3 |
| WhatsApp Business Account ID | Step 3.3 |
| Permanent access token | Step 4 |
| App secret | Step 3.4 |
| Public web address | Step 5 |

Press **Save keys**. Secrets are stored encrypted (AES-256-GCM) and are never shown again or written to the audit log.

Then press **Verify connection**. It shows the number, display name, quality rating and daily limit, or Meta's error in plain words.

## 7. Create the message templates

WhatsApp only lets a business start a conversation with **approved templates**. Admin → WhatsApp, step 4, lists each template with:

- the exact **name** and **language**,
- the **body** already converted to Meta's `{{1}}`, `{{2}}` format, with a copy button,
- the **sample values** Meta asks for.

In **WhatsApp Manager → Message templates → Create template**: category **Utility**, then copy the name, language and body, fill in the samples and submit. After approval (minutes to a day), **Verify connection** shows each one as *Approved*.

If you change a message's wording under **Policies & settings → Message templates**, submit the new wording to Meta as well. The two must match, otherwise Meta rejects the message (error 132000 or 132001).

## 8. Send a test

Admin → WhatsApp, step 2: enter your own number and send:

- **hello_world**: Meta's sample template, approved on every new account. Use it to confirm the keys work.
- Any of the five templates above, once approved, filled with sample values.

While the Meta app is in development mode, first add your number under **WhatsApp → API Setup → To**.

## 9. Delivery receipts (optional)

To see **Delivered** and **Read** in Admin → Messages:

1. Meta for Developers → your app → **WhatsApp → Configuration → Webhook → Edit**.
2. Paste the **Callback URL** and **Verify token** shown in Admin → WhatsApp, step 3 → **Verify and save**.
3. **Webhook fields** → subscribe to **messages**.
4. Make sure the **App secret** is saved (step 6). Receipts that are not signed with it are refused.

---

## Using the messages

- **Automatic**: shift and OUT reminders go out on their own once a shift and office are assigned. Switch them on or off and set the timing in **Policies & settings → WhatsApp & email**.
- **One employee**: Admin → Employees → open the employee → **Send attendance link**.
- **Many employees**: Admin → Attendance → **Send attendance links** → *Not checked in yet*, *Checked in, not out*, or *Everyone working today*.
- **Tracking**: Admin → Messages shows every message, its status, retries and errors. A message that keeps failing alerts the Super Admin.

## Common errors

| Meta code | Meaning | Fix |
|---|---|---|
| 190 | Token invalid or expired | Create a permanent System User token (step 4) |
| 100 | Wrong value | Check the Phone number ID, template name and language |
| 132001 | Template missing in this language or not approved | Check WhatsApp Manager → Message templates |
| 132000 | Variable count does not match | The wording in the HRMS and in Meta differ (step 7) |
| 131030 | Number not in the test list | Add it under API Setup → To, or take the app live |
| 131047 | More than 24 hours since the customer replied | Use an approved template (all HRMS messages do) |

## Cost

Meta charges per conversation. Attendance reminders, links and decisions are **Utility** messages. In India they cost well under ₹1 each; see Meta's current pricing page for exact rates.

## Using a provider instead of Meta directly

Providers such as Interakt, AiSensy, Gupshup or Twilio wrap the same WhatsApp API with an easier dashboard. Some (for example 360dialog) accept the same request format, but most use their own API, which needs a small adapter in `apps/api/src/notifications/drivers.ts`. Tell the developer which provider you choose.
