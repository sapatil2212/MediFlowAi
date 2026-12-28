# WhatsApp Cloud API Integration: Porting Guide

This guide describes how BookMyTime (this repo) connects to the official Meta WhatsApp Cloud API, manages and submits message templates, tracks Meta's approval in real time, and sends notifications to tenants' customers. It is written so another project can build the same capability. File paths refer to this repo so you can read the reference implementation.

Who approves templates: **Meta does, never the app.** The app automates everything around approval. It submits templates for review, receives Meta's decision through a webhook (with a scheduled sync as a backstop), and once a template is `APPROVED` + `UTILITY` it wires the template to its notification route without manual work.

---

## 1. Architecture at a glance

### Tenancy model

BookMyTime uses **one shared sender**: a single WhatsApp Business Account (WABA) and phone number, configured once by the Super Admin, sends for every tenant. Tenants never see or enter Meta credentials. Templates use variables (business name, customer name, date, and so on) so one approved template serves every tenant in a business category.

If the other project needs each tenant to send from its own number, it needs Meta Embedded Signup and per-tenant credential rows. That is not covered here. Everything else in this guide still applies.

### Flow

```mermaid
sequenceDiagram
    participant SA as Super Admin UI
    participant App as App server
    participant DB as Database
    participant Meta as Meta Graph API
    participant WH as Webhook endpoint
    participant C as Customer

    SA->>App: Save credentials (phone ID, WABA ID, token, app secret, verify token)
    App->>Meta: GET /{phoneNumberId} (pre-flight check with new token)
    Meta-->>App: verified_name, display number, quality
    App->>DB: Upsert WaCloudConfig (secrets AES-256-GCM encrypted)
    Meta->>WH: GET hub.challenge (webhook verification)
    WH-->>Meta: 200 + challenge
    SA->>App: Send test message
    App->>Meta: POST /{phoneNumberId}/messages (type=text)
    SA->>App: Submit catalog templates
    App->>Meta: POST /{wabaId}/message_templates (category UTILITY)
    Meta-->>App: { id, status: PENDING }
    Meta->>WH: message_template_status_update (APPROVED / REJECTED)
    WH->>DB: Update template status (signed, idempotent)
    App->>Meta: Scheduled GET /{wabaId}/message_templates (backstop sync)
    App->>DB: Auto-activate routes for APPROVED + UTILITY templates
    Note over App: Booking created in a tenant workspace
    App->>DB: Insert NotificationEvent (outbox)
    App->>Meta: POST /{phoneNumberId}/messages (type=template)
    Meta-->>App: wamid (accepted, not delivered)
    Meta->>C: WhatsApp message
    Meta->>WH: statuses: sent → delivered → read / failed
    WH->>DB: Update WaMessageLog + NotificationEvent
```

### Module map (reference implementation)

| Concern | File |
| --- | --- |
| Graph API client (send, templates, health reads) | `src/lib/whatsapp-cloud.ts` |
| Secret encryption | `src/lib/wa-crypto.ts` |
| Super Admin credentials / test send / message log | `src/lib/wa-cloud-admin.ts` |
| Admin-gated server functions | `src/lib/admin.ts`, `src/lib/wa-template-api.ts` |
| Webhook (verify, signature, statuses, inbound, template events) | `src/lib/whatsapp-webhook.ts`, mounted in `src/server.ts` |
| Template model, validation, create payload builder | `src/lib/wa-template-model.ts` |
| Template CRUD, submit, edit, delete, mappings | `src/lib/wa-templates.ts`, `src/lib/wa-template-repo.ts` |
| Sync with Meta + webhook template change applier | `src/lib/wa-template-sync.ts` |
| Template catalog (what to submit, per business category) | `src/lib/notify-catalog.ts` |
| Catalog plan / bulk submit / auto-activation | `src/lib/notify-template-catalog.ts` |
| Runtime send gate (is a template ready for this event?) | `src/lib/wa-template-notify.ts` |
| Event outbox (business events → notification jobs) | `src/lib/notify-engine.ts` |
| Worker (claim, verify, gate, send, retry) | `src/lib/notify-dispatcher.ts` |
| Single template send + message log | `src/lib/whatsapp-router.ts` |
| Consent (opt-in / STOP / START) | `src/lib/notify-consent.ts` |
| Error classification + retry policy | `src/lib/wa-error-classify.ts` |
| Periodic maintenance (sync, activation, alerts, retention) | `src/lib/notify-maintenance.ts`, called from `src/lib/reminder-scheduler.ts` |
| Account health (WABA, phone, token scopes) | `src/lib/wa-template-health.ts` |
| Tenant-facing settings and logs | `src/lib/notify-tenant.ts` |
| Super Admin UI | `src/components/admin/WaCloudAdminPanel.tsx`, `src/components/admin/wa-notify/*`, `src/components/admin/wa-templates/*` |
| Schema (runtime DDL) | `src/lib/db.ts` (WaCloud* tables), `src/lib/notify-ddl.ts` (Notification* tables) |

---

## 2. Meta-side prerequisites

Do these in Meta Business Manager and the Meta for Developers dashboard before writing any code.

1. **Meta Business portfolio**, business-verified where Meta requires it.
2. **Meta app** of type Business, with the **WhatsApp** product added.
3. **WABA** (WhatsApp Business Account). Its ID is the "Messaging Account ID". It owns templates, billing and webhook subscriptions.
4. **Phone number** added to the WABA, registered, display name approved, and able to send. Note its **Phone Number ID** (a different number from the WABA ID; mixing them up is the most common setup mistake).
5. **System user** in Business Settings, assigned to the app and the WABA, with a **permanent access token** that has both scopes:
   - `whatsapp_business_management` (templates, account reads)
   - `whatsapp_business_messaging` (sending)
6. **App secret** from App settings → Basic. It verifies webhook signatures.
7. **Verify token**: any random string you choose. Meta echoes it during webhook verification.
8. **Webhook** (WhatsApp → Configuration): callback URL `https://<your-domain>/api/whatsapp/webhook`, the verify token above, and subscribe to these fields:
   - `messages` (delivery statuses and inbound messages)
   - `message_template_status_update` (approval / rejection / pause, the real-time approval signal)
   - `message_template_quality_update`
   - `template_category_update`
   - `message_template_components_update`
9. **App subscribed to the WABA** (`POST /{wabaId}/subscribed_apps`, or done implicitly by the dashboard). The app reads `GET /{wabaId}/subscribed_apps` in Account Health to confirm it.

The webhook must be HTTPS and publicly reachable. For local testing through a tunnel, the dev server must allow the tunnel host.

---

## 3. Environment variables

Credentials live in a database row edited from the Super Admin UI. Environment variables act as a **per-field fallback** (the DB value wins when present).

| Variable | Required | Purpose |
| --- | --- | --- |
| `WA_CLOUD_ENC_KEY` | Yes | 32-byte key (64 hex chars or base64) for AES-256-GCM encryption of the token and app secret at rest. Keep it stable across deploys; losing it makes stored secrets unreadable. |
| `WA_CLOUD_PHONE_NUMBER_ID` | Fallback | Sender phone number node ID. |
| `WA_CLOUD_WABA_ID` | Fallback | WABA / Messaging Account ID. |
| `WA_CLOUD_ACCESS_TOKEN` | Fallback | System-user token. |
| `WA_CLOUD_APP_SECRET` | Fallback | Webhook HMAC key. |
| `WA_CLOUD_VERIFY_TOKEN` | Fallback | Webhook GET handshake token. |
| `WA_CLOUD_API_VERSION` | Optional | Graph version, e.g. `v26.0`. Code default is `v26.0`. |
| `WA_CLOUD_TEST_RECIPIENTS` | Dev only | Comma-separated allow-list. When set, the process only sends to these numbers and disables maintenance writes. **Must be unset in production.** |
| `WA_CLOUD_TEMPLATE_SYNC_MINUTES` | Optional | Legacy scheduled sync interval (30–1440). The maintenance cycle has its own cadence (section 9). |
| `APP_ORIGIN` | Optional | Public origin used as the static prefix of URL buttons (video join links). |
| `SUPER_ADMIN_EMAIL`, `EMAIL_USERNAME` | Optional | Critical alert emails. |

Generate the encryption key once:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

---

## 4. Data model

All tables are created by idempotent runtime DDL. Port them to your migration system. Key columns only:

### Credentials and runtime

**`WaCloudConfig`** (single row, `id = 'central'`)

| Column | Notes |
| --- | --- |
| `phoneNumberId`, `wabaId` | Digits only. |
| `accessTokenEnc`, `appSecretEnc` | `iv:tag:ciphertext` (base64), AES-256-GCM. Never returned to clients. |
| `tokenLast4`, `appSecretLast4` | For masked display (`••••abcd`). |
| `verifyToken` | Plain string (it is shared with Meta anyway). |
| `apiVersion` | e.g. `v26.0`. |
| `isEnabled` | Master switch for the official channel. |

**`WaCloudRuntime`** (`id = 'central'`): sync lease (`syncLeaseHolder`, `syncLeaseUntil`) so only one process syncs at a time, `lastSyncOkAt`, `lastApiOkAt`, cached `healthSnapshot`.

### Templates

**`WaCloudTemplate`**: one row per (name, language).

| Column | Notes |
| --- | --- |
| `name`, `language` | Unique together. Language is Meta's exact code (`en` and `en_US` are different templates). |
| `parameterFormat` | `POSITIONAL` (`{{1}}`) or `NAMED` (`{{customer_name}}`). |
| `headerType`, `headerText`, `bodyText`, `footerText`, `buttons` (JSON) | The authored components. |
| `variableMappings` (JSON) | Placeholder key → business field, e.g. `{"body.1":"name","body.2":"clinicName"}`. This is how a template is filled at send time. |
| `sampleValues` (JSON) | Fictional examples sent to Meta for review. |
| `source` | `LOCAL` (authored here) or `META` (imported by sync, read-only). |
| `localState` | `DRAFT`, `SUBMITTED`, `META_DELETED`. |
| `opState`, `opKind`, `opClaimedAt` | Atomic claim for create/edit/delete, `UNCERTAIN` when the outcome is unknown. |
| `metaTemplateId` | Meta's template ID (unique). |
| `metaStatus` | Meta's status verbatim: `PENDING`, `APPROVED`, `REJECTED`, `PAUSED`, `DISABLED`, ... |
| `metaCategory` | Meta's category (Meta can reclassify UTILITY → MARKETING). |
| `qualityScore`, `rejectionDetail` | From Meta. |
| `messagingAccountId` | The WABA the template belongs to. Sends are blocked if it differs from the configured WABA. |
| `lastSubmittedAt`, `lastSyncedAt`, `metaUpdatedAt` | `metaUpdatedAt` powers the out-of-order guard for webhooks. |
| `notifyKind`, `purpose`, `description`, `displayTitle` | Local metadata. |

Companion tables: **`WaTemplateRevision`** (snapshot per change and the exact payload submitted), **`WaTemplateActivity`** (audit: DRAFT_CREATED, SUBMITTED, EDITED, MAPPING_ENABLED, ...), **`WaTemplateSyncRun`** (each sync's scanned/updated/created counts and errors).

**`WaNotifyMapping`**: the route table. Unique on (`notifyKind`, `businessCategory`).

| Column | Notes |
| --- | --- |
| `notifyKind` | e.g. `booked`, `cancelled`, `reminderDayBefore`. |
| `businessCategory` | `clinic`, `salon`, `gym`, `coaching`, `restaurant`, `professional`, or `*` (all). A category-specific row always wins over `*`. |
| `templateId`, `language` | The template that serves this route. |
| `isEnabled` | Route on/off. |
| `optInAckAt`, `optInAckBy`, `optInAckVersion` | The admin (or the auto-activation actor) acknowledged that recipients have opted in. A route cannot send without it. |

### Messages, events and webhooks

**`WaMessageLog`**: one row per actual Graph send attempt and per inbound message. Columns: `tenantId`, `direction` (`out`/`in`), `recipient`, `kind`, `templateId`, `channel`, `status`, `metaMessageId` (wamid), `officialStatus`, `officialErrorCode`, `officialErrorMessage`, `eventId`, `sentAtMs`, `deliveredAtMs`, `readAtMs`, `failedAtMs`, `body` (only for inbound text and auto-replies).

**`WebhookEvent`**: idempotency for webhooks. Unique `eventKey`, `eventType = 'whatsapp'`, `status` (`received` / `processed` / `error`), `rawPayload`.

**`NotificationEvent`**: the outbox and job queue. Unique `eventKey` (business identity, so duplicate requests never create duplicate sends). Columns: `tenantId`, `businessCategory`, `eventType`, `notifyKind`, `appointmentId`, `recipient`, `status`, `statusReason`, `attempts`, `maxAttempts`, `scheduledForMs`, `nextAttemptAtMs`, `expiresAtMs`, lease columns (`lockedBy`, `claimToken`, `lockedUntilMs`, `sendStartedAtMs`), chosen template fields, `providerMessageId`, delivery timestamps, `payload` (JSON). Times are BIGINT epoch ms so scheduling never depends on DB or server timezone.

Others: **`NotificationConsent`** (tenantId or `*`, phone, `opted_in`/`opted_out`, source, notice version), **`TenantNotificationSettings`** (per-tenant switches and timezone), **`NotificationPlatformSettings`** (JSON settings for the engine), **`NotificationAudit`**, **`NotificationAlert`**.

---

## 5. Super Admin: connecting the API

UI: Super Admin → **WhatsApp Cloud API** tab (`WaCloudAdminPanel.tsx`) with sub-tabs **Overview, Templates, Notification Logs, Automation, Credentials, Message Log**. Every server function first calls `verifyAdminSession()` and returns `Unauthorized` otherwise.

### 5.1 Credentials form fields

| Field | Validation | Stored as |
| --- | --- | --- |
| Phone Number ID | `^\d{1,64}$` | plain |
| Messaging Account ID (WABA ID) | `^\d{1,64}$` | plain |
| API Version | `^v\d+\.\d+$` | plain |
| Verify Token | ≤ 255 chars | plain |
| Access Token | non-empty when provided | encrypted + last 4 |
| App Secret | non-empty when provided | encrypted + last 4 |
| Enable official Cloud API | boolean | `isEnabled` |

Rules:

- Secret fields are **write-only**. The load call returns `tokenConfigured`, `tokenLast4`, `appSecretConfigured`, `appSecretLast4`, never the values. Leaving a secret field blank keeps the stored value.
- Saving a secret is refused if `WA_CLOUD_ENC_KEY` is missing or invalid. The UI shows a warning banner in that case.
- **Pre-flight verification:** when the phone number ID or the token changes, the server calls `GET /{version}/{phoneNumberId}?fields=display_phone_number,verified_name,quality_rating` with the new token **before writing**. A Meta error rejects the save (nothing is written) with `Meta rejected these credentials (code X): ...`. On success the UI shows verified name, display number and quality rating.
- The panel shows the read-only webhook callback URL (`window.location.origin + /api/whatsapp/webhook`) with a copy button and the list of webhook fields to subscribe.
- It warns when `WA_CLOUD_TEST_RECIPIENTS` is active and when the API version expires within 120 days (an expiry table lives in `whatsapp-cloud.ts`).
- It shows a "booked route readiness" checklist: mapping exists, enabled, opt-in acknowledged, template approved, UTILITY, language matches, WABA matches, template contract matches.

Config resolution (`resolveCloudConfig`): read the `central` row, decrypt secrets, then per field fall back to env. If decryption fails, log without the value and treat the API as unavailable. `isCloudAvailable()` is true only when phone ID + token resolve **and** `isEnabled`.

### 5.2 Account Health

`waAccountHealth()` runs these reads in parallel (60 s cache) and stores a snapshot:

| Graph call | Purpose |
| --- | --- |
| `GET /{wabaId}?fields=id,name,account_review_status,business_verification_status,country,ownership_type` | Confirms the ID really is a WABA. |
| `GET /{phoneNumberId}?fields=display_phone_number,verified_name,quality_rating,code_verification_status,status` | Sender health. |
| `GET /{wabaId}?fields=health_status` | Can-send status. |
| `GET /{wabaId}/subscribed_apps` | App subscribed to the WABA. |
| `GET /debug_token?input_token={token}` | Token validity, expiry, and whether both required scopes are present. |

The maintenance cycle also probes `GET /{phoneNumberId}` every 6 hours and raises a critical alert on auth errors (codes 0, 10, 190, 200).

---

## 6. Testing message sends

There are two different tests. Know which one you need.

### 6.1 Connection test (free-form text)

Credentials tab → "Send a test message". Server: `testWaCloudConfig({ toPhone, message })`.

- Phone is normalized to digits; a bare 10-digit number gets `91` prepended (Indian default; change for your market). Must be 11–15 digits.
- Message ≤ 4096 chars, non-empty.
- 30-second server-side cooldown between tests. The UI asks for confirmation because it sends a real message.
- Sends:

```http
POST https://graph.facebook.com/v26.0/{phoneNumberId}/messages
Authorization: Bearer {token}
Content-Type: application/json

{
  "messaging_product": "whatsapp",
  "recipient_type": "individual",
  "to": "919876543210",
  "type": "text",
  "text": { "preview_url": true, "body": "Test message from BookMyTime" }
}
```

- **24-hour rule:** free-form text only reaches a number that messaged your business number in the last 24 hours. Outside the window Meta usually returns 200 with a wamid and then reports error `131047` through a `failed` status webhook. The UI explains this. Send "hi" to the business number from the test phone first.
- A 2xx means **accepted**, not delivered. Watch the Message Log for the webhook status.

### 6.2 Template test (business-initiated, no 24-hour window)

Template catalog → test send (`notifyTestSend({ templateId, phone })`). Only for `APPROVED` templates. It fills every placeholder with the template's stored `sampleValues` and sends a `type: "template"` message (payload in section 10.5). Logged in `WaMessageLog` as kind `adminTest` and audited with a masked number.

### 6.3 Local safety net

Set `WA_CLOUD_TEST_RECIPIENTS=91XXXXXXXXXX` on a developer machine. Then:

- `sendTextMessage` and `sendTemplateMessage` refuse any other recipient before the network call.
- The worker only claims jobs for allow-listed recipients, so a dev process pointed at a shared DB cannot consume real customers' notifications.
- Events created by that process carry `payload.testMode = true`; production workers skip them.
- Maintenance (sync, activation, backfill, purge) is disabled in that process unless `NOTIFY_MAINTENANCE_IN_TEST_MODE=1`.

---

## 7. Webhook

Endpoint: `/api/whatsapp/webhook`, handled **before** the framework router (`src/server.ts`) so it receives the raw body. It handles both GET and POST; do not gate on method upstream.

### 7.1 GET: verification handshake

Meta calls `GET ?hub.mode=subscribe&hub.verify_token=X&hub.challenge=Y`.

- If `hub.mode === "subscribe"` and the token equals the configured verify token (constant-time compare), respond `200` with the raw challenge as `text/plain`.
- Otherwise `403` with an empty body.

### 7.2 POST: signature first

1. Read the **raw** body as text.
2. Verify `X-Hub-Signature-256: sha256=<hex>` equals `HMAC-SHA256(rawBody, appSecret)` using `timingSafeEqual`. On mismatch return `401` and change nothing. Never parse before verifying.
3. Parse JSON. Unparseable body → `200 { ignored }` (so Meta stops retrying).
4. Flatten `entry[].changes[]` into typed entries:
   - **status**: each `value.statuses[]` → `{ id: wamid, status, errorCode, errorMessage, timestampMs }`
   - **inbound**: each `value.messages[]` → `{ id, from, msgType, text, displayPhone, contextId }`
   - **template**: `change.field` in the four template fields (and no statuses/messages) → `{ field, metaTemplateId, name, language, entryTime, entryId (WABA ID), value }`
5. For each entry, **claim** an idempotency row in `WebhookEvent`:
   - `eventKey`: status `wa:{wamid}:{status}`, inbound `wa-in:{msgId}`, template `wa-tpl:{field}:{templateId}:{entry.time}`
   - Insert succeeds → process. Duplicate key → skip, unless the earlier row is `error` or stuck in `received` for over 5 minutes (then reclaim and retry). Any other DB error → mark storage failed.
6. Process the entry, then set `WebhookEvent.status` to `processed` (or `error` on exception).
7. Respond `200`, or `503` if any entry could not be recorded (Meta will redeliver). Slow work (auto-reply, re-checks) runs in the background so the response is fast.

### 7.3 Status entries (delivery tracking)

- Update `WaMessageLog` by `metaMessageId` **monotonically**: `queued < sent < delivered < read`, lower or equal ranks are ignored, `failed` always applies. Implemented in SQL with `FIELD(...)` comparison.
- Record the first provider timestamp per status (`sentAtMs`, `deliveredAtMs`, ...).
- Advance the linked `NotificationEvent` (found by `providerMessageId`) with the same monotonic rule; `failed` cannot overwrite delivered/read. On `failed`, classify the Meta code and store a readable hint. Every application or rejection is audited.
- A status can arrive before the sender saved the wamid. If the wamid is unknown, re-check once after 5 seconds in the background.

Sample status payload:

```json
{
  "object": "whatsapp_business_account",
  "entry": [{
    "id": "<WABA_ID>",
    "changes": [{
      "field": "messages",
      "value": {
        "messaging_product": "whatsapp",
        "metadata": { "display_phone_number": "918185051355", "phone_number_id": "<PHONE_ID>" },
        "statuses": [{
          "id": "wamid.HBgM...",
          "status": "failed",
          "timestamp": "1762761600",
          "recipient_id": "919876543210",
          "errors": [{ "code": 131047, "title": "Re-engagement message" }]
        }]
      }
    }]
  }]
}
```

### 7.4 Inbound messages

- Store in `WaMessageLog` (`direction = 'in'`, text capped at 4096 chars). Attribute the tenant because all tenants share one number: first the quoted message (`messages[].context.id`), then the newest successful official outbound message to that sender, else `global` (`resolveInboundTenant` in `wa-auto-reply.ts`).
- Whole-message `STOP` / `UNSUBSCRIBE` / `OPT OUT` records a **platform-wide** opt-out; `START` / `SUBSCRIBE` lifts it. A one-time free-form confirmation is sent (allowed because the customer just opened the 24-hour window).
- Any other message gets one generic auto-reply ("this number cannot receive replies, contact the business directly"), at most once per sender per 6 hours.

### 7.5 Template entries (real-time approval)

Handled by `applyWebhookChange` in `wa-template-sync.ts`:

1. Ignore the change if `entry.id` is not the configured WABA ID.
2. Find the local row by `metaTemplateId`, else by name + language.
3. **Out-of-order guard:** skip if `entry.time * 1000 < metaUpdatedAt`.
4. Apply by field:
   - `message_template_status_update`: `value.event` becomes `metaStatus` (`APPROVED`, `REJECTED`, `PAUSED`, `DISABLED`, ...). `REINSTATED` / `UNARCHIVED` carry no final status, so trigger a background single-template sync instead. Store `rejection_info` / reason when present.
   - `message_template_quality_update`: `new_quality_score` → `qualityScore`.
   - `template_category_update`: when a completed recategorization arrives (`previous_category` + `new_category`), update `metaCategory`. A UTILITY template moved to MARKETING stops being sendable.
   - `message_template_components_update`: background single sync to pull the new components.
5. If an enabled route uses this template and it is no longer `APPROVED` + `UTILITY`, invalidate the runtime mapping cache so the next send is blocked immediately.

Sample template status payload:

```json
{
  "object": "whatsapp_business_account",
  "entry": [{
    "id": "<WABA_ID>",
    "time": 1762761600,
    "changes": [{
      "field": "message_template_status_update",
      "value": {
        "event": "APPROVED",
        "message_template_id": 1234567890,
        "message_template_name": "salon_booking_confirmed",
        "message_template_language": "en_US",
        "reason": "NONE"
      }
    }]
  }]
}
```

---

## 8. Templates: creation and submission to Meta

### 8.1 Two ways templates are authored

1. **Industry catalog** (`notify-catalog.ts`): a code-defined list of templates per business category and event. Each entry has `name`, `language`, `appliesTo` (categories), `kinds` (events), `bodyText`, `footerText`, `fields` (ordered variable mapping), `samples`, `purpose`, and `origin` (`approved_existing` for templates already live on the WABA and reused verbatim, `catalog_new` for ones the app submits). Optional `supersedes` replaces an older approved template without downtime (section 9.3). This is the main path and what makes the system largely automatic.
2. **Template editor** ("All templates & editor"): Super Admin drafts any UTILITY template, previews it as a WhatsApp bubble, maps each placeholder to a business field, validates, and submits. Presets can be installed as drafts.

### 8.2 Variable catalogue

A placeholder can only map to a field the app can actually resolve for that event. Fields: `name`, `clinicName` (business name), `doctorName`, `date`, `time`, `bookingCode` (first 8 chars of booking ID, upper-cased), `tokenNo`, `partySize`, `tableName`, `serviceName`, `joinToken` (URL button suffix), `absenceReason`. `KIND_RESOLVABLE_FIELDS` lists which fields each event kind can resolve. Eligibility is checked at mapping time, enable time and send time.

### 8.3 Local validation (before calling Meta)

`validateDraft` in `wa-template-model.ts`. These mirror Meta's rules so most rejections are caught locally:

- Name: `^[a-z0-9_]{1,128}$`.
- Language: a known Meta language code.
- Category on create: `UTILITY` only (this product never sends marketing).
- Header: `NONE` or `TEXT` only on create (media headers are blocked; the payload builder throws if one slips through).
- Placeholders, per component:
  - Positional: `{{1}}`, `{{2}}`, ... sequential from 1, no gaps.
  - Named: lowercase letters and underscores, unique.
  - Not at the very start or end of the text (Meta error 2388299).
  - Not adjacent with only whitespace between them.
- Every placeholder has a sample value and a variable mapping, and the mapped field is resolvable for the event.
- Footer has no variables; button rules (≤ 1 trailing variable in a URL button) and length limits are enforced.

Lessons from real submissions:

- Meta can reject synchronously with code 100 "too many variables for its length". A ~150-char body with 6 variables was rejected; ~300 chars with the same 6 variables passed. Add static text rather than dropping variables.
- Runtime parameter values must be single-line (no newlines, tabs, or 4+ consecutive spaces). Sanitize and cap user-typed values.
- Use neutral, transactional wording, a footer like "Automated message. Reply STOP to opt out.", and fictional, non-sensitive sample values. Healthcare templates carry scheduling details only.

### 8.4 Create payload

`buildCreatePayload(draft)` produces exactly what is posted:

```http
POST https://graph.facebook.com/v26.0/{wabaId}/message_templates
Authorization: Bearer {token}
Content-Type: application/json

{
  "name": "salon_booking_confirmed",
  "language": "en_US",
  "category": "UTILITY",
  "parameter_format": "POSITIONAL",
  "components": [
    {
      "type": "BODY",
      "text": "Hello {{1}},\n\nYour {{2}} appointment at {{3}} is confirmed for {{4}} at {{5}}.\n\nYour booking reference is {{6}}. ...",
      "example": { "body_text": [["Rahul", "Hair Spa", "Glow Studio", "28 October 2026", "10:30 AM", "BK7Q2M9X"]] }
    },
    { "type": "FOOTER", "text": "Automated message. Reply STOP to opt out." }
  ]
}
```

For NAMED format the example is `"body_text_named_params": [{ "param_name": "customer_name", "example": "Rahul" }]`. A TEXT header uses `header_text` / `header_text_named_params`. A URL button with a variable carries `"example": ["<full sample URL>"]`.

Meta responds `{ "id": "<templateId>", "status": "PENDING", "category": "UTILITY" }`.

### 8.5 Submit flow and the "uncertain" state

`waSubmitTemplate(id)`:

1. Reject imported (`META`) rows and rows already submitted.
2. Re-validate.
3. **Atomic claim** (`claimOp(id, "CREATE")`) so two clicks cannot double-submit.
4. Call create.
5. Outcomes:
   - **Success**: store `metaTemplateId`, `metaStatus` (as returned, normally `PENDING`), `metaCategory`, `messagingAccountId = wabaId`, `localState = SUBMITTED`; write a revision with the exact payload and an activity row. **Never mark approved locally.**
   - **Meta error** (4xx with `error`): clear the claim, keep the draft editable, return a readable error (`describeMetaError` maps codes to explanation + next action).
   - **Transport error / timeout / 5xx**: Meta may or may not have created it. Set `opState = UNCERTAIN` and do **not** retry. The admin uses **Check with Meta** (`waReconcileTemplate`, allowed 30 s after the attempt): list Meta templates, adopt a name + language match, or return the draft to editable if none exists.

Other operations:

- **Edit** (`waEditTemplate`): only `APPROVED`, `REJECTED` or `PAUSED` local templates. `POST /{templateId}` with `{ components }` (replaced wholesale). Status goes back to `PENDING`.
- **Delete on Meta** (`waDeleteMetaTemplate`): `DELETE /{wabaId}/message_templates?name=X&hsm_id=Y` (one language). Blocked for `DISABLED`.
- **Clone**: copy any readable template into a new local draft (`_copy` suffix).
- **Archive / delete draft**: only never-submitted drafts.

Allowed actions per state are computed by `allowedActions()` and shown with the reason when disabled.

### 8.6 Bulk catalog submission (one click)

Super Admin → Templates → Industry catalog → select missing rows → confirm. Server: `notifyCatalogSubmit({ names, confirm: true })` → `submitCatalogTemplates`:

- Only `catalog_new` entries. Existing names with a Meta ID are reported `already_exists`, never recreated or overwritten.
- `UNCERTAIN` rows are skipped until reconciled.
- A rejected catalog draft is refreshed from the current catalog wording before resubmitting, but only if the row is provably catalog-managed (matching description and purpose), so an admin-authored row with the same name is never overwritten.
- Each entry goes through the same `waCreateDraft` + `waSubmitTemplate` path.
- Sequential with a 400 ms pause between requests.
- **Stop codes** (auth, permission, rate limit, account restriction: `0, 3, 4, 10, 190, 200, 80007, 368, 131031`) stop the rest of the batch.
- Result per entry: `submitted`, `already_exists`, `invalid`, `failed`, `uncertain`, `skipped_not_new`, `stopped`. Audited.

---

## 9. Approved templates in real time, and automatic activation

### 9.1 How status reaches the database

Three paths keep `metaStatus` current:

| Path | Latency | Mechanism |
| --- | --- | --- |
| Webhook `message_template_status_update` | Seconds | Section 7.5. Primary signal. |
| Scheduled full sync | 30 min while any catalog template is pending or uncertain, otherwise 6 h (`pendingTemplateSyncMinutes`, `templateSyncMinutes`) | `maybeSyncTemplates` in the 5-minute maintenance cycle. Backstop for missed webhooks. |
| Manual "Sync all" / per-template sync | On demand | Same code as the scheduled sync. |

**Full sync** (`runFullSync`):

1. Acquire the DB lease in `WaCloudRuntime` (one sync at a time across processes).
2. Page `GET /{wabaId}/message_templates?fields=id,name,language,category,parameter_format,status,components,quality_score,rejected_reason,correct_category,previous_category,last_updated_time&limit=100&after=<cursor>`.
3. For each node, match by `metaTemplateId` then name + language:
   - Existing row: update `metaTemplateId`, `metaStatus`, `metaCategory`, `qualityScore`, `rejectionDetail`, `messagingAccountId`, `lastSyncedAt`. Rows bound to a different WABA are skipped.
   - No row: import as `source = META` (read-only). If the node exactly matches a known catalog template (same name, language, body, footer and variable shape), attach the catalog's variable mapping so it becomes routable. Edited or different wording stays unmapped.
4. Record a `WaTemplateSyncRun`, mark `lastSyncOkAt`, release the lease, invalidate the mapping cache.

The Templates UI reads these rows, so the dashboard shows Meta's state as soon as the webhook or sync writes it. The catalog view (`planCatalog`) computes a state per entry: `approved`, `pending`, `rejected`, `paused`, `disabled`, `reclassified` (approved but not UTILITY), `content_mismatch` (live wording differs from the catalog), `draft`, `uncertain`, `missing`.

### 9.2 Automatic route activation

With platform setting `autoActivateCatalog = true` (default), the maintenance cycle runs `activateCatalogRoutes` after each successful sync and at least hourly. It can also be triggered from the UI (`notifyCatalogActivate`).

For every catalog entry whose row is `APPROVED` + `UTILITY` **and** whose live wording matches the catalog:

- For each (category in `appliesTo`) × (kind in `kinds`):
  - No mapping yet → `waAssignMapping` (re-checks eligibility) then `waSetMappingEnabled(enabled: true, optInAck: true)`, actor `system:catalog-auto-activation`.
  - Mapping exists to a template that is no longer sendable → remap to this one.
  - Mapping exists to another sendable template → leave it (an admin's choice).
  - Mapping explicitly disabled by an admin → never re-enabled.
- Legacy `*` mappings pointing at an industry-specific template are narrowed to category-specific rows, so clinic wording ("at the clinic") never reaches a salon customer.

Changes are audited. Rejected, paused, disabled, reclassified or mismatched catalog templates raise warning alerts.

### 9.3 Replacing an approved template without downtime

Add a new catalog entry with `supersedes: "<old name>"` and keep the old entry. The old template keeps serving while the new one is `PENDING`. Once the new one is `APPROVED`, activation remaps enabled routes to it. Disabled routes stay disabled.

### 9.4 Manual mapping (editor path)

Super Admin can assign any eligible template to a (kind, category) route, acknowledge opt-in, and enable it. Eligibility (`evaluateMappingEligibility`): `metaStatus = APPROVED`, `metaCategory = UTILITY`, and every placeholder maps to a field resolvable for that kind. Enabling without the opt-in acknowledgement is refused.

---

## 10. Sending to tenants' customers

### 10.1 Business events become durable jobs

Business code calls `emitBookingEvent({ tenantId, appointmentId, type, source, consent?, payload?, conn? })` **after** the booking write (or inside its transaction via `conn` for a transactional outbox, then `kickNotifications()` after commit). It never throws, so a notification problem cannot fail a booking.

Event types: `booking.created`, `booking.confirmed`, `booking.rescheduled`, `booking.cancelled`, `booking.completed`, `booking.reminder_due`, `queue.updated`, `booking.reschedule_needed`, `booking.reinstated`, `booking.table_changed`, `video.link_issued`.

What `emitBookingEvent` does:

1. Load tenant and booking snapshots. The tenant's **business category** comes from its registered profession.
2. Record the customer's consent choice if one came with the action.
3. Maintain reminders: schedule on create/confirm/reschedule/reinstate, supersede old-time reminders on reschedule, cancel on cancel/complete.
4. Map event → notify kind (`booking.created` → `booked`, or `restaurantBooked` for restaurants, and so on). If the kind is not applicable to the category (`CATEGORY_KINDS`), stop.
5. Build a unique `eventKey` (e.g. `booking.rescheduled:{id}:{newWallClock}`), so retries of the same request are no-ops while real repeated transitions (cancel → reinstate → cancel) are distinct.
6. Insert a `NotificationEvent` with `status = pending`, due time, expiry (e.g. no "rescheduled" notice after the appointment started), and wake the worker.

Reminder jobs: day-before targets T−24h clamped to 08:00–21:00 local time; same-day targets T−2h (off by default per tenant). Times are computed in the tenant's timezone and stored as UTC epoch ms.

### 10.2 The worker

`startNotificationWorker()` runs once per process: polls every 5 s, can be kicked immediately after a booking, and `dispatchEventNow(id)` processes one event synchronously when the UI needs the result.

**Claim** (safe across processes):

```sql
UPDATE NotificationEvent
   SET status='processing', lockedBy=?, claimToken=?, lockedUntilMs=?, sendStartedAtMs=NULL,
       attempts = attempts + 1
 WHERE status IN ('pending','retry') AND nextAttemptAtMs <= ?
 ORDER BY nextAttemptAtMs ASC
 LIMIT ?;
SELECT * FROM NotificationEvent WHERE claimToken = ?;
```

Every finishing write includes `WHERE id = ? AND claimToken = ?`. A sweep every 30 s requeues expired leases if sending had not started, and marks them `ambiguous` if it had (never auto-retried, to avoid duplicate messages).

**Per event, in order** (`processEvent`):

1. Platform engine paused → hand back as `pending`.
2. Test-mode event and production worker → `skipped`.
3. Tenant missing, category disabled by Super Admin, tenant WhatsApp off, or the tenant switch for this kind off (confirmations, reschedules, cancellations, completions, reminders, queue updates) → `skipped`.
4. Re-read the booking and check the event is **still true** (`evaluateEligibility`): a cancellation notice only if the booking is still cancelled, reminders only if the time is unchanged and still in window, a queue update only if the token did not change again. Otherwise `skipped` / `superseded` / `expired`.
5. Recipient must normalize to 10–15 digits, else `failed (invalid_recipient)`.
6. **Consent** (section 11). Denied → `skipped`.
7. **Template gate** (`resolveTemplatePlanResult`), all must pass:
   - Cloud API available (configured and enabled).
   - Mapping for (kind, tenant category), falling back to `*` only if no category row exists.
   - Mapping enabled and opt-in acknowledged.
   - Template exists, `APPROVED`, `UTILITY`, owned by the configured WABA.
   - Mapping language equals the template's language exactly.
   - A catalog template is only used for categories in its `appliesTo`.
   - Every placeholder resolves to a non-empty value from the booking/tenant context, and any dynamic URL button has its suffix.
   
   Failure returns a reason (`mapping_missing`, `template_not_approved`, `variables_unresolved`, ...). `cloud_unavailable` retries with backoff and raises a critical alert; the rest mark the event `blocked` and raise a "no sendable template" alert. **There is no fallback to free-form text.**
8. Acquire a token-bucket slot (default 20 msg/s, concurrency 4), mark send started, then submit.

### 10.3 Building parameters

`buildPlan` walks the template's placeholder keys in order and resolves each mapped field with `resolveTemplateField(field, ctx)`, which formats dates/times like the rest of the app and sanitizes values to a single line. Example for `salon_booking_confirmed`:

| Placeholder | Mapped field | Value at send |
| --- | --- | --- |
| `body.1` | `name` | `Priya` |
| `body.2` | `serviceName` | `Hair Spa` |
| `body.3` | `clinicName` | `Glow Studio` (the tenant's business name) |
| `body.4` | `date` | `12 November 2026` |
| `body.5` | `time` | `4:00 PM` |
| `body.6` | `bookingCode` | `A1B2C3D4` |

### 10.4 Recording the attempt

`submitTemplatePlan` inserts a `WaMessageLog` row (`status = queued`, `eventId`, `templateId`) **before** the Graph call, then updates it with the wamid (`status = sent`) or a sanitized error. Error text is redacted (recipient, names, parameter values, tokens) before it is stored or logged.

### 10.5 Send payload

```http
POST https://graph.facebook.com/v26.0/{phoneNumberId}/messages
Authorization: Bearer {token}
Content-Type: application/json

{
  "messaging_product": "whatsapp",
  "recipient_type": "individual",
  "to": "919876543210",
  "type": "template",
  "template": {
    "name": "salon_booking_confirmed",
    "language": { "code": "en_US" },
    "components": [
      {
        "type": "body",
        "parameters": [
          { "type": "text", "text": "Priya" },
          { "type": "text", "text": "Hair Spa" },
          { "type": "text", "text": "Glow Studio" },
          { "type": "text", "text": "12 November 2026" },
          { "type": "text", "text": "4:00 PM" },
          { "type": "text", "text": "A1B2C3D4" }
        ]
      }
    ]
  }
}
```

- NAMED format adds `"parameter_name": "<token>"` to each parameter.
- A TEXT header with a variable adds `{ "type": "header", "parameters": [...] }`.
- A dynamic URL button adds `{ "type": "button", "sub_type": "url", "index": "0", "parameters": [{ "type": "text", "text": "<url-encoded suffix>" }] }`.
- Response: `{ "messages": [{ "id": "wamid...." }] }`. Store the wamid; final state comes from the webhook.

### 10.6 Result handling

| Outcome | Event status |
| --- | --- |
| Accepted (wamid) | `submitted`, then webhook moves it to `sent` → `delivered` → `read` or `failed` |
| Retryable error (e.g. 1, 2, 4, 80007, 130429, 131000, 131016, 131056, 131057, 133004, 134101, network before send) | `retry` with exponential backoff + full jitter (and code-specific minimum delays), `dead` after `maxAttempts` (default 5) |
| Ambiguous (timeout after the request may have reached Meta) | `ambiguous`, never auto-retried |
| Permanent / configuration / template / consent / provider restriction | `failed`, with class and hint; template errors trigger a background re-sync of that template; systemic errors raise alerts |

Super Admin can retry only safe terminal events that have no provider message ID.

---

## 11. Consent

- Public booking forms record an explicit choice per tenant (`opted_in` / `opted_out`) with source, notice version and booking ID. A new booking never overturns an earlier opt-out.
- Tenant owners can record a customer opt-out or renewed opt-in for their own tenant.
- `STOP` to the shared number → platform-wide opt-out (scope `*`) that blocks every tenant. `START` lifts it.
- Decision at send time: platform opt-out → deny; tenant opt-out → deny; tenant opt-in → allow; no record → allow only if the platform consent mode is `implied_by_booking` (default), deny under `explicit_only`.
- This consent covers transactional UTILITY messages about the customer's own booking only, never marketing.

---

## 12. Tenant-facing controls

Tenants (workspace owners) see their own WhatsApp notification center (`notify-tenant.ts`), bound to the session's tenant ID:

- Switches: WhatsApp on/off, confirmations, reschedules, cancellations, completions, day-before reminder, same-day reminder, queue updates; timezone override.
- Which template each event uses for their category, with state `active`, `pending_approval`, `awaiting_template` or `not_available` (no Meta IDs exposed).
- Last 50 events, last 7 days of failures, status counts.
- Customer opt-out management.

Staff roles can view (if their plan includes WhatsApp) but not change settings. Tenants never see credentials, other tenants' data, or template mutation APIs.

---

## 13. Monitoring and alerts

Super Admin sub-tabs:

- **Overview**: provider status, queue backlog, webhook health, open alerts, delivery metrics.
- **Notification Logs**: filter by tenant, category, booking, event, kind, template, status, error class, date; per-event timeline from the audit trail; safe retry.
- **Automation**: engine on/off, consent mode, auto-activate catalog, per-category switches, attempts, rate, concurrency, reminder hours, alert thresholds, retention days, sync cadences; the (category × kind) route matrix.
- **Message Log**: cross-tenant `WaMessageLog` with masked recipients, status breakdown and recent failures.

Alerts evaluated every 5 minutes (critical alerts email `SUPER_ADMIN_EMAIL`, at most every 6 h):

| Alert | Condition |
| --- | --- |
| `delivery:failure_rate` | ≥ 25 % failures in the last hour with ≥ 10 attempts |
| `queue:backlog` | ≥ 100 due events, or the oldest waited > 15 min |
| `webhook:silent` | ≥ 3 accepted sends with no status after 30 min and no webhook in 3 h |
| `tenant:failures:{id}` | ≥ 5 failures and ≥ 50 % failure rate for a tenant in 24 h |
| `template:{name}:{lang}` | Catalog template rejected, paused, disabled, reclassified or content mismatch |
| `template_missing:{category}:{kind}` | Events blocked for lack of a sendable template |
| `provider:cloud_unavailable`, `provider:credentials` | Config disabled or token invalid |
| `templates:sync_failed` | Scheduled sync error |

Retention: events, audit rows and message logs older than `retentionDays` (default 180) are purged daily.

---

## 14. Porting checklist

Follow in order. Each step has a check.

1. **Meta setup** (section 2). Check: `GET /{phoneNumberId}` and `GET /{wabaId}` succeed with the system-user token; `debug_token` shows both scopes.
2. **Env + schema**: set `WA_CLOUD_ENC_KEY`; create the tables in section 4.
3. **Graph client**: one `graphRequest` helper (fixed host, 10 s timeout, safe JSON parse, error mapping to `meta_error` vs `transport`, never logs tokens or full URLs). Add `sendTextMessage`, `sendTemplateMessage`, template create/list/get/edit/delete, health reads.
4. **Encryption** of token and app secret (AES-256-GCM, random 12-byte IV, store `iv:tag:data`).
5. **Admin credentials API + UI** with masked secrets and pre-flight verification. Check: wrong token is rejected and nothing is saved.
6. **Webhook** mounted before your router with raw-body access. Check: Meta "Verify and save" succeeds; a POST with a bad signature returns 401; a duplicate POST is processed once.
7. **Connection test**: message the business number from your phone, then send a text test. Check: `delivered` arrives in the message log via webhook.
8. **Template model + validation + payload builder**, then draft/submit/reconcile with the atomic claim and `UNCERTAIN` state.
9. **Template webhook handling + full sync** with lease and out-of-order guard. Check: submit one template, watch it go `PENDING` → `APPROVED` from the webhook without clicking Sync.
10. **Catalog** of your product's events × business categories, bulk submit, and auto-activation. Check: an approved template creates an enabled mapping automatically.
11. **Outbox + worker + gate + send**. Check with `WA_CLOUD_TEST_RECIPIENTS` set to your number: create a real booking, see the event go `pending` → `submitted` → `delivered`, and confirm the Graph request was `type: "template"`.
12. **Consent** (form choice, STOP/START), **tenant settings**, **alerts**, **retention**.
13. **Production**: remove `WA_CLOUD_TEST_RECIPIENTS`, restart, run Sync all and activation, verify webhook subscriptions, do one end-to-end booking to a consenting test recipient.

### Design rules worth keeping

- Business-initiated messages are **template-only**. Never fall back to free-form text when no template is ready; record the reason instead.
- **Accepted ≠ delivered.** Only signed status webhooks set delivered/read/failed.
- Never fabricate a Meta status locally. Meta decides approval and category.
- Make every state transition **monotonic** (delivery statuses, template webhook timestamps) and every webhook entry **idempotent**.
- Treat send timeouts as **ambiguous** and do not auto-retry them.
- Match templates by **exact** name + language (`en` ≠ `en_US`).
- Re-check that a notification is still true at dispatch time, not only when it was created.
- A notification failure must never fail or roll back the business action that triggered it.
- Keep the Graph API version explicit and track Meta's expiry dates.

---

## 15. Graph API calls used

| Purpose | Method and path |
| --- | --- |
| Send text | `POST /{phoneNumberId}/messages` (`type: text`) |
| Send template | `POST /{phoneNumberId}/messages` (`type: template`) |
| Verify phone number / credentials | `GET /{phoneNumberId}?fields=display_phone_number,verified_name,quality_rating` |
| Create template | `POST /{wabaId}/message_templates` |
| List templates (sync) | `GET /{wabaId}/message_templates?fields=...&limit=100&after=...` |
| Get one template | `GET /{templateId}?fields=...` |
| Edit template | `POST /{templateId}` with `{ components }` |
| Delete template | `DELETE /{wabaId}/message_templates?name=...&hsm_id=...` |
| WABA info | `GET /{wabaId}?fields=id,name,account_review_status,business_verification_status,country,ownership_type` |
| Phone status | `GET /{phoneNumberId}?fields=display_phone_number,verified_name,quality_rating,code_verification_status,status` |
| Health | `GET /{wabaId}?fields=health_status` |
| Subscribed apps | `GET /{wabaId}/subscribed_apps` |
| Token scopes | `GET /debug_token?input_token={token}` |

All calls go to `https://graph.facebook.com/{version}/...` with `Authorization: Bearer {token}`.
