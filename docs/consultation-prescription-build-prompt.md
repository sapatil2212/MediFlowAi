# Build Prompt: Doctor Consultation, AI Prescription and Video Consult

Paste everything below the line into the other project's AI coding agent (or hand it to its developers). It describes the consultation and prescription module of BookMyTime (this repo) closely enough to rebuild it with the same approach. Section 14 lists known gaps in our implementation; decide per item whether the new app copies our behaviour or fixes it.

Reference files in this repo, if the other team can read them:

| Area | File |
| --- | --- |
| Consultation UI (queue, form, AI buttons, PDF, print, email) | `src/routes/dashboards/medical.tsx` |
| Server functions (patients, chart, SOAP, prescription, AI, email) | `src/lib/auth.ts` (sections "SOAP NOTES" and "PRESCRIPTIONS") |
| Tables | `src/lib/db.ts` (Patient, SoapNote, Prescription, Video*) |
| Role / plan gating | `src/lib/staff-permissions.ts`, `src/lib/feature-access.ts` |
| Video consult logic | `src/lib/video-consultation.ts` (pure), `src/lib/video.server.ts`, `src/lib/video.ts`, `src/lib/video-peer.ts`, `src/lib/video-turn.server.ts` |
| Video UI | `src/components/video/*` (`DoctorVideoConsultPanel`, `PatientConsultPage`, `VideoCallShell`, `CallDocumentationDrawer`) |

---

## PROMPT

You are adding a **doctor consultation and prescription module** to a multi-tenant clinic SaaS. Build it with the approach below. Keep every database query scoped by `tenantId`. Treat all AI output as a draft the doctor reviews before saving.

### 1. Scope

Build these features:

1. **Consultation queue**: today's appointments for the clinic (or the logged-in doctor), with filters, status changes, export, and a "Start Consultation" action per row.
2. **Consultation workspace** for one appointment: patient card, previous history, vitals, chief complaint, diagnosis, medications (Rx table), lab tests, advice, follow-up, fee, private notes.
3. **AI features** (all through one LLM gateway, JSON output):
   - **AI Assist**: chief complaint + vitals → diagnosis (with ICD-10), medications, advice.
   - **Voice Rx**: a dictation modal; the doctor speaks the whole consultation; AI fills complaint, diagnosis, medications and advice; the doctor reviews and clicks Apply.
   - **Smart Voice per field**: a mic button on each section (complaint, diagnosis, medications, advice); speech is analysed by AI and only that field is filled or appended.
   - **AI Scribe (SOAP)**: record a doctor–patient conversation; AI writes a SOAP note for a chosen specialty and language; "Sync to EHR" saves it to a patient.
4. **Save**: one click saves a SOAP note, a prescription (if any medicines), auto-creates the patient record if needed, and marks the appointment Completed.
5. **Outputs**: download PDF prescription (letterhead), print view, email to patient (HTML). The same three actions work for any past prescription in the patient chart.
6. **Patient chart**: demographics, consultations (SOAP notes), prescriptions (with re-export), appointments.
7. **Video consultation** (healthcare tenants, paid plans): browser-native WebRTC, patient join link with no login, waiting room, consent, in-call SOAP drawer, WhatsApp/email link delivery.
8. **Patient notification**: when the appointment becomes Completed, the existing notification system sends the "consultation completed" WhatsApp template.

### 2. Roles and plan gating

One shared policy module decides both what the UI renders and what the server allows, so they never disagree.

| Feature | Owner (admin) | Doctor | Reception | Branch (location) |
| --- | --- | --- | --- | --- |
| Clinical records: SOAP, prescriptions, AI scribe, AI assist, Voice Rx, prescription email | operate | operate | none | operate |
| Video consultation | operate | operate | none | none |

- Server rule: every clinical server function calls `verifySession()` then `assertCanPerform(user.role, "clinical_records")`, which throws "You do not have permission to perform this action."
- A doctor-role user only sees appointments where `Appointment.doctorId = user.doctorId`.
- Plan gating: clinical records ("scribe") are on every plan. Video is Premium and Enterprise only **and** only for the healthcare profession.
- Basic plan: at most 500 patient records per tenant (enforced in create patient).

### 3. Data model

Raw SQL (MariaDB/MySQL). Port to your migration tool.

```sql
CREATE TABLE Patient (
  id VARCHAR(255) PRIMARY KEY,
  tenantId VARCHAR(255) NOT NULL,
  patientNo VARCHAR(50) NOT NULL,          -- "P-001", per tenant
  name VARCHAR(255) NOT NULL,
  age INT, gender VARCHAR(20), phone VARCHAR(50), email VARCHAR(255),
  address TEXT, chiefComplaint TEXT, notes TEXT,
  dob VARCHAR(50) NULL, bloodGroup VARCHAR(20) NULL,
  createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_tenant (tenantId),
  UNIQUE KEY tenant_patno (tenantId, patientNo)
);

CREATE TABLE SoapNote (
  id VARCHAR(255) PRIMARY KEY,
  tenantId VARCHAR(255) NOT NULL,
  patientId VARCHAR(255) NOT NULL,
  appointmentId VARCHAR(255) NULL,
  specialty VARCHAR(100),
  subjective TEXT, objective TEXT, assessment TEXT, plan TEXT,
  rawTranscript TEXT,
  createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_patient (patientId), INDEX idx_tenant (tenantId)
);

CREATE TABLE Prescription (
  id VARCHAR(255) PRIMARY KEY,
  tenantId VARCHAR(255) NOT NULL,
  patientId VARCHAR(255) NOT NULL,
  medications JSON NOT NULL,               -- array of Medication (below)
  notes TEXT,                              -- the doctor's advice
  createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_patient (patientId), INDEX idx_tenant (tenantId)
);
```

Medication object (used everywhere: AI output, form rows, DB JSON, PDF, print, email):

```ts
type Medication = {
  name: string;         // "Paracetamol"
  dosage: string;       // "650mg"
  frequency: string;    // "TID" / "Three times daily"
  route: string;        // "Oral"
  duration: string;     // "5 days"
  instructions: string; // "Take after food"
};
```

Rules:

- Patient number: `P-` + zero-padded `MAX(numeric part) + 1` within the tenant (not "newest row", which reuses numbers after deletes).
- Deleting a patient deletes their SoapNote and Prescription rows in the same transaction, scoped by tenant. Bulk delete (max 500) follows the same rule.
- Every write that takes a `patientId` first checks it belongs to the tenant (`assertPatientRefInTenant`): the id must be a Patient of the tenant, or an Appointment id of the tenant (walk-in patients without a Patient row). Otherwise throw "Patient not found or unauthorized".
- If an `appointmentId` is given to a SOAP save, it must be an appointment of the tenant.

### 4. Consultation queue (list)

Tab "Consultations" with two sub-tabs:

- **Appointments**: appointments whose reason does not contain "follow".
- **Follow-ups**: appointments whose reason contains "follow" (case-insensitive).

Controls: search (patient or doctor name), date picker (defaults to today), "Show All Appointments" checkbox (ignores date), status select (All / Pending / Confirmed / Completed / Cancelled ...), Clear, Export (PDF, Word, Excel of the filtered list), row checkboxes for export. Counter chips for upcoming, completed and cancelled.

Columns: Patient info, Date & time, Chief complaint, Status (inline dropdown to change status), Action (Start Consultation).

**Start Consultation** does:

1. Set the selected appointment.
2. Resolve the patient id: `apt.patientId` if it matches a loaded patient, else match by name, phone or email.
3. Reset the form: chief complaint = `apt.reason`, everything else empty, fee = 1500, vitals to defaults (BP 120/80, pulse 72, temp 98.6, weight 70, height 170, SpO2 98, RR 16). See section 14 about these defaults.
4. Load the patient chart (`getPatientChart`) for the history panel.

### 5. Consultation workspace layout

Header toolbar: back button, "Prescription", patient name + patient ID. Actions: **AI Assist**, **Voice Rx**, **Download PDF**, **Email**, **Save**.

Three-column grid (one column on mobile):

**Left column**
- Patient card: avatar initial, name, patient ID, phone, appointment date, time slot, token number, type (OPD / video ...), doctor, department.
- Patient history: previous SOAP notes for this patient (code `RX-<first 4 of id>`, date, chief complaint = subjective, diagnosis = assessment, advice = plan). Empty state: "No previous history".
- Vitals: Blood pressure, Pulse (bpm), Temp (°F), Weight (kg), Height (cm), SpO2 (%), Resp rate (/min). Plain text inputs.

**Right two columns**
- **Chief Complaint**: textarea, Smart Voice button, quick chips that append text: Fever and chills, Headache, Cough and cold, Chest pain, Abdominal pain, Back pain, Sore throat, Vomiting.
- **Diagnosis**: textarea ("Primary diagnosis..."), Smart Voice button.
- **Medications (Rx)**: editable table with columns Drug name, Dosage, Frequency, Route, Duration, Instructions, delete button; "Add Medication" appends an empty row; Smart Voice button appends AI-parsed rows (dropping empty rows first).
- **Lab Tests**: rows of {test name, instructions} (e.g. "Complete Blood Count (CBC)", "Fasting required"), add/remove.
- **Advice**: textarea ("Diet, lifestyle, precautions..."), Smart Voice button.
- **Follow-up**: date + notes.
- **Consultation Fee**: number, default 1500, "Doctor can modify the fee".
- **Doctor's Private Notes**: "Internal notes (not shown on prescription)".
- Footer Save button.

### 6. Speech capture

Use the browser **Web Speech API** (`window.SpeechRecognition || window.webkitSpeechRecognition`). No audio is uploaded or stored; only text goes to the server.

```ts
const rec = new SpeechRecognition();
rec.continuous = true;
rec.interimResults = true;
rec.lang = { English: "en-US", Spanish: "es-ES", French: "fr-FR", Hindi: "hi-IN" }[language] ?? "en-US";
rec.onresult = (e) => {
  let final = "", interim = "";
  for (let i = e.resultIndex; i < e.results.length; i++) {
    if (e.results[i].isFinal) final += e.results[i][0].transcript + " ";
    else interim += e.results[i][0].transcript;
  }
  if (final) onFinal(final);       // append to the target buffer
  onInterim?.(interim);            // live grey text
};
rec.start();
```

- Keep one recognizer at a time in a ref; starting a new field stops the previous one.
- Show "Listening (mm:ss) — tap to fill" with a timer while recording.
- If the API is missing (Firefox), log a warning and do nothing; typing still works.

### 7. AI features

#### 7.1 Gateway

- Provider: **Google Gemini** `generateContent`, `POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`, key in the `x-goog-api-key` header from `GEMINI_API_KEY` (server env only, never sent to the browser). All calls go through `src/lib/gemini.ts` (`geminiGenerate`).
- Request: `{ systemInstruction: {parts:[{text:"You output only clean JSON."}]}, contents: [{role:"user", parts:[{text: prompt}]}], generationConfig: { responseMimeType: "application/json", maxOutputTokens, thinkingConfig: {thinkingLevel:"low"} } }`.
- Model fallback list, tried in order when a model is unavailable, rate-limited or returns nothing:
  `gemini-3.8-flash`, `gemini-3.5-flash`, `gemini-flash-latest`. A bad key or bad request (400/401/403) fails at once.
- Parse robustly with `cleanAndExtractJson` (`src/lib/ai-json.ts`): strip ```` ``` ```` fences, take the first `{` to the last `}`, repair a cut-off reply, then `JSON.parse`. Default every missing field (`""` or `[]`); force `medications` to an array.
- Every AI server function: `verifySession` → `assertCanPerform("clinical_records")` → validate input → call AI. Errors return a readable message (`geminiUserMessage`: missing/invalid key, quota reached, or "try again").

#### 7.2 AI Assist (complaint + vitals → draft Rx)

Server: `aiAssistConsultation({ chiefComplaint, vitals? })`. Chief complaint is required. The client builds vitals text: `BP: 120/80, Pulse: 72 bpm, Temp: 98.6°F, Wt: 70 kg, Ht: 170 cm, SpO2: 98%, RR: 16/min`. `max_tokens: 1000`. Result **replaces** diagnosis, medications and advice in the form.

Prompt:

```
You are a medical AI assistant helping a clinician write a consultation and prescription.
Given the patient's Chief Complaint:
"<chiefComplaint>"
And Vitals:
"<vitals or N/A>"

Generate a primary diagnosis (including common ICD-10 codes if applicable), a list of recommended medications, and clinical advice.
Format the output in raw JSON format with the exact structure below:
{
  "diagnosis": "Primary diagnosis with ICD-10 codes (e.g., Acute pharyngitis (J02.9))",
  "medications": [
    { "name": "...", "dosage": "...", "frequency": "...", "route": "...", "duration": "...", "instructions": "..." }
  ],
  "advice": "Diet, lifestyle, precautions, and instructions"
}

Only return a valid JSON object matching this structure. Do not wrap the JSON in markdown code blocks or add any other text outside the JSON object.
```

#### 7.3 Voice Rx (full dictation → whole form)

Server: `voiceRxAnalyze({ transcript })`. Used by both the Voice Rx modal and Smart Voice.

Prompt:

```
You are a medical AI assistant helping a clinician parse an audio dictation or dialogue transcript into a structured prescription form.
Here is the recorded transcript of patient-doctor interaction or doctor's prescription dictation:
"<transcript>"

Analyze this transcript and extract or generate:
1. "chiefComplaint": The patient's chief complaints and symptoms. If not explicitly stated, infer them from the clinical context.
2. "diagnosis": The primary diagnosis (including common ICD-10 codes if applicable). If not explicitly stated, infer the most likely diagnosis from the complaints/symptoms.
3. "medications": A list of prescribed medications.
   - CRITICAL CLINICAL REQUIREMENT: If medications, dosages, frequencies, routes, durations, or instructions are not explicitly or fully dictated in the transcript, but a diagnosis, symptom, or chief complaint is present, you MUST use your medical knowledge to recommend and generate a complete list of standard, clinically appropriate medications (with name, dosage, frequency, route, duration, and instructions) suitable for the diagnosed condition. Do not leave this list empty or incomplete if a clinical condition or symptoms are described.
   - For each medication, output: "name", "dosage", "frequency", "route", "duration", "instructions"
4. "advice": Advice, instructions, diet or lifestyle recommendations. If not explicitly dictated, generate standard advice appropriate for the diagnosed condition.

Format the output in raw JSON format with the exact structure below:
{ "chiefComplaint": "...", "diagnosis": "...", "medications": [ { ...Medication } ], "advice": "..." }

Only return a valid JSON object matching this structure. Do not wrap the JSON in markdown code blocks or add any other text outside the JSON object.
```

**Voice Rx modal** ("Voice Rx AI Dictation"):
1. Opens and starts listening immediately; shows "Listening Live", the running transcript, and interim text.
2. Buttons: Stop, Resume Capture, Discard & Exit, **Analyze with AI**.
3. Analyze stops the mic, rejects an empty transcript, calls `voiceRxAnalyze`, and shows a preview: complaint, diagnosis, medicine list, advice.
4. **Apply to Prescription** copies the non-empty results into the form (replacing those fields and the medicine list) and closes the modal.

**Smart Voice per field**:
1. Click the mic on a field: start listening into a buffer (not into the field).
2. Click again: stop, send the buffer to `voiceRxAnalyze`, show "Analyzing...".
3. Take only the matching key: complaint/diagnosis/advice are appended to existing text (space-separated); medications are appended as rows.
4. If that key came back empty: "Couldn't extract details for this field."

This is what turns free speech like "Paracetamol for 5 days, two times a day" into a structured row.

#### 7.4 AI Scribe (SOAP note)

Separate "AI Scribe" tab. Specialty selector (Family Medicine, Cardiology, Pediatrics, Psychiatry), language selector (English, Spanish, French, Hindi), patient selector.

Flow: Start → listening (live transcript) → Stop → "transcribing" (AI) → completed preview of S/O/A/P → **Sync to EHR** saves a SoapNote with the raw transcript, then refreshes the chart if open.

Server: `generateSoapNote({ transcript, specialty, language })`, model `google/gemini-2.5-flash`, system message "You are an accurate, secure clinical note generator. You output only clean JSON." Prompt:

```
You are an expert AI clinical scribe. Synthesize the following doctor-patient encounter transcript into a professional, structured SOAP note for the specialty "<specialty>" in the language "<language>".
Provide the response in raw JSON format with the following keys:
- subjective: A detailed subjective description of the patient's narrative, chief complaint, history of present illness (HPI), etc.
- objective: Objective findings including physical exams, vitals, general appearance, etc.
- assessment: Clinical assessment, differential diagnosis, and findings.
- plan: Treatment plan, medications, referrals, patient education, and follow-ups.

Only return a valid JSON object matching this structure. Do not wrap the JSON in markdown code blocks or add any other text outside the JSON object.

Transcript:
"<transcript>"
```

#### 7.5 Simple voice prescription (optional)

Server `generatePrescription({ transcript, language })` returns `{ medications, notes }` with the same "recommend medicines if only symptoms are given" rule, `max_tokens: 1500`. In our app it exists on the server but no screen calls it any more; Voice Rx replaced it. Build it only if you want a medicines-only dictation screen.

### 8. Save consultation (one click)

`handleSaveConsultationAndPrescription`, client-orchestrated, in this order:

1. **Resolve patient**: selected patient → scribe patient → search loaded patients by `apt.patientId`, name (case-insensitive), phone, or email → else **auto-create** a Patient from the appointment (name, phone, email, chief complaint). If still none: error "Please select or enter patient details".
2. **Save SOAP note** (`saveSoapNote`):
   - `subjective` = chief complaint (or "General Consultation")
   - `objective` = vitals text (`BP: …, Pulse: … bpm, Temp: …°F, Wt: … kg, Ht: … cm, SpO2: …%, RR: …/min`)
   - `assessment` = diagnosis (or "Clinical Assessment Completed")
   - `plan` = `Advice: …\nFollow-up: <date> (<notes>) | None\nLab Tests: <names> | None\nReferrals: … | None`
   - `specialty`, `rawTranscript` (live transcript or complaint)
3. **Save prescription** only if there is at least one medicine (`savePrescription({ patientId, medications, notes: advice })`).
4. **Mark appointment Completed** through the normal appointment update (reason = chief complaint, `patientId` = resolved id). This links the appointment to the patient and fires the "completed" notification event.
5. Toast success, reset the form, reload appointments and patients.

Server functions:

```ts
saveSoapNote({ patientId, appointmentId?, specialty?, subjective, objective, assessment, plan, rawTranscript? })
  // verifySession, assertCanPerform("clinical_records"), assertPatientRefInTenant,
  // appointment-in-tenant check, INSERT, return { success, soapNoteId }

savePrescription({ patientId, medications, notes? })
  // same guards; medications stored as JSON.stringify(Array.isArray(m) ? m : [])
  // return { success, prescriptionId }

getPatientChart({ patientId })
  // patient (or a synthesized walk-in record from the Appointment row),
  // last 20 SOAP notes, last 20 prescriptions (medications JSON parsed, [] on error),
  // last 10 appointments with doctor name; doctor role sees only their own appointments.
  // Every query includes tenantId.
```

### 9. Prescription PDF (jsPDF + jspdf-autotable)

Function `downloadPrescriptionPDF(stored?)`. With no argument it renders the live form; with a stored prescription it renders that record.

Layout (A4, mm):
- Header: clinic name (22pt bold, teal `#0C7272`), subtitle "HEALTHCARE MANAGEMENT SYSTEM PRESCRIPTION PAD"; right side doctor name (14pt) and qualifications. Teal divider line.
- Patient box (light slate fill): Patient, ID, Phone | Date, Time, Token, Type.
- **PATIENT VITALS** (live only).
- **CHIEF COMPLAINT** (live only), **PRIMARY DIAGNOSIS** (live only), wrapped with `splitTextToSize`.
- **Rx (MEDICATIONS)**: autoTable, striped, teal header, columns Drug Name, Dosage, Frequency, Route, Duration, Instructions. Continue below `lastAutoTable.finalY`.
- **RECOMMENDED LAB TESTS** (live only), numbered.
- **ADVICE & INSTRUCTIONS**.
- **FOLLOW-UP DETAILS** (live only).
- Signature line bottom-right "Authorized Signature" + doctor name; add a page if content runs into it.
- Footer: "This is an electronically generated prescription. No physical signature required."
- File name: `Prescription_<Patient_Name>_<YYYY-MM-DD>.pdf`.

Stored records only contain medicines and advice, so live-only sections are omitted rather than printed with values from whatever consultation is open. Stored records use their own patient and `createdAt` (type "Chart Record", token "N/A").

### 10. Print view

Opens a new window with a self-contained HTML page and calls `window.print()` on load. Header with doctor name/qualifications and clinic name, patient strip (name, ID, age/gender, date), large "Rₓ" symbol, medicines table, "Clinical Directions" box, footer with signature box. If the pop-up is blocked, show "allow popups". Requires a patient to be selected.

### 11. Email to patient

Server `sendPrescriptionEmail({ patientEmail, patientName, doctorName?, clinicName?, chiefComplaint?, diagnosis?, medications, advice? })`:

1. `verifySession`, `assertCanPerform("clinical_records")`.
2. Normalize and validate the email.
3. **HTML-escape every client field** (names, complaint, diagnosis, advice with `\n` → `<br/>`, every medicine field). Without this the endpoint is an open branded HTML mail relay.
4. Clinic name for the sender comes from the tenant's ClinicProfile, never from the request. Strip `" \r \n < >` from the display name.
5. Send via SMTP (nodemailer): subject `Your Prescription & Consultation Summary — <Clinic>`, optional BCC from env.

Email body: teal gradient header with clinic name and "Official Clinical Prescription & Consultation Summary"; box with patient, doctor, date, diagnosis; sections Chief Complaint, Primary Diagnosis, Rx table (Drug, Dosage, Frequency, Duration, Instructions), green "Doctor's Advice & Instructions" box; footer "Prescription electronically generated by <doctor> at <clinic>".

For a stored prescription, send empty complaint and diagnosis so the live form never leaks into a past record. The UI shows a spinner only on the card being emailed.

### 12. Patient chart

Drawer or page with tabs **Consultations** (SOAP cards: date, specialty pill, S/O/A/P) and **Prescriptions** (date, medicine list, buttons Download PDF / Print / Email that call the functions above with the stored record and the chart's patient). Patient records list supports search over name, patient ID, phone, email and complaint, with derived columns last visit, next visit and visit count; sort keys and filters come from a fixed whitelist and values are always bound parameters.

### 13. Video consultation

Same consultation, done remotely. Build only for healthcare tenants on paid plans.

**Architecture**
- Media is **peer-to-peer WebRTC**; nothing audio/video is stored on the server. The UI shows a persistent "not recorded" indicator.
- Signalling goes through the app's own database (a per-room mailbox polled every ≤ 2 s), no third-party video SDK.
- Fixed roles remove offer collisions: doctor = impolite offerer, patient = polite answerer. The doctor holds its offer until the patient is admitted.
- ICE servers come only from your env (`TURN_STUN_URLS`, `TURN_URLS`, `TURN_REALM`, `TURN_SHARED_SECRET`, `TURN_CREDENTIAL_TTL_SECONDS`). TURN credentials are ephemeral: `username = <expiryUnix>:<id>`, `credential = base64(HMAC-SHA1(sharedSecret, username))` (coturn REST scheme). The shared secret never reaches the browser.

**Tables**: `VideoRoom` (one per appointment or ad-hoc meeting: state, join window, tokenVersion, signalSeq, admitted participant, outcome, connected seconds, disconnect totals, notice version, meeting code, guest details, autoAdmit), `VideoJoinToken` (SHA-256 hash only, version, purpose, revokedAt, use count), `VideoParticipant` (role, status, peer state, mic/camera, quality, timings), `VideoSignal` (roomId + seq unique, kind offer/answer/ice_candidate/renegotiate, payload ≤ 64 KB), plus consent and audit tables.

**Room state machine** (pure module, unit-tested):
`scheduled → waiting (patient arrived) → active (admit) → ended (end)`; `waiting → waiting (decline)`; `scheduled|waiting → expired`; `scheduled|waiting|active → cancelled`. Terminal states have no exits.

**Join link** (the only security on the patient side):
- 32 random bytes, base64url (43 chars), stored only as SHA-256 hash, bound to one room and the patient role.
- Valid only inside the join window: 30 min before to 120 min after the appointment (env-configurable).
- Regenerating bumps `tokenVersion` atomically and revokes old tokens; terminal state revokes all.
- Failed lookups are rate-limited (10 per minute per client) and get the same answer whether unknown, malformed or revoked.
- The patient page discloses only clinic, doctor, appointment time and status.

**Patient flow** (`/consult/<token>`, no login): consent notice (versioned, recorded) → device preflight → request entry (name, age) → waiting room → in call → ended page.

**Doctor flow**: video console lists video appointments and ad-hoc meetings (instant start, share link, scheduled), connection test, waiting room with Admit / Decline, in-call shell (local + remote video, mic/camera toggles, device pickers, quality badge good/fair/poor from `getStats`, reconnect banner, end call). A side **Consultation notes** drawer saves a SOAP note with the room's `appointmentId` and `patientId` using the same `saveSoapNote`; it refuses to save when no patient is linked. A room ends automatically after 60 s of cumulative disconnection. Outcome is classified (completed, abandoned, patient no-show, doctor no-show, cancelled) and audited.

**Link delivery**: when a link is issued or reissued, emit a `video.link_issued` notification event with the link **encrypted** in the payload; the WhatsApp template has a URL button whose dynamic suffix is the token. Also email the link if the appointment has an email.

### 14. Known gaps in the reference (decide before copying)

Our implementation behaves as follows. Each point is a choice for the new app.

1. **AI invents medicines.** The Voice Rx and simple voice prescription prompts tell the model to recommend medicines when only symptoms are given. AI Assist always does. The only review step is the doctor reading the form (and "Apply" in the Voice Rx modal). Consider a visible "AI draft — review before saving" label and an explicit confirm.
2. **Vitals are pre-filled with normal values** (120/80, 72, 98.6 ...) and saved even if never measured. Consider empty defaults.
3. **Fee and private notes are not saved** anywhere; they only live in the form. Referrals have state but no UI.
4. **Follow-up date is text only** inside the SOAP plan; no follow-up appointment is booked.
5. **Prescription rows are not linked** to an appointment or doctor, and do not store diagnosis, complaint, vitals or labs. That is why stored-record PDFs omit those sections. Adding `appointmentId`, `doctorId`, `diagnosis`, `labTests JSON` columns would make re-exports complete.
6. **Print view** reads a legacy "notes" state instead of the advice field, and does not HTML-escape values. Use the advice and escape everything.
7. **Doctor qualifications** fall back to a hard-coded "M.D., General Medicine" when the profile has none; prefer leaving it blank.
8. **Patient chart fallback** for an unknown id synthesizes a patient with age 35; prefer showing "unknown".
9. **Transcript text goes into the AI prompt unescaped** (prompt injection is possible from dictated or typed text). Keep outputs as drafts and never act on them automatically.
10. **Speech** relies on the browser Web Speech API (Chrome/Edge/Safari); it may send audio to the browser vendor's service. Tell clinics, or use a server-side speech-to-text provider under your own data agreement.
11. Health data goes to an external LLM (Google Gemini API). Check your data-processing agreements and local health-data law before enabling AI features.

### 15. Acceptance checks

- A reception user gets "You do not have permission" from every clinical server function and does not see the Scribe tab.
- A doctor sees only their own appointments in the queue and chart.
- Start Consultation pre-fills the complaint from the booking reason and shows prior SOAP history.
- AI Assist with "fever and sore throat for 2 days" fills diagnosis, at least one medicine row and advice.
- Voice Rx: dictate, Analyze, Apply fills all four sections; Discard leaves the form unchanged.
- Smart Voice on Medications appends rows without removing existing ones.
- Save on an appointment with no patient record creates the patient, a SOAP note, a prescription, and sets the appointment to Completed; the chart shows both records.
- PDF of a stored prescription contains no vitals, complaint or diagnosis from the currently open consultation.
- Email with `<script>` in any field arrives with the text escaped.
- Saving with a `patientId` from another tenant fails with "Patient not found or unauthorized".
- Video: an expired or regenerated link shows the generic invalid page; the patient waits until admitted; the notes drawer saves a SOAP note linked to the appointment.
