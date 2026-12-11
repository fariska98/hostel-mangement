# Hostel Management System

A web app for running one hostel: rooms and beds, residents, monthly rent, deposits, receipts and reports. It replaces the Excel workbook.

- One administrator signs in with email and password. Residents do not log in.
- Works on phones, tablets and desktops.
- Built with Next.js, TypeScript, Tailwind and shadcn/ui, on Firebase (Auth, Firestore, Storage, Hosting).
- The app is exported as static files, so there is no server to run or pay for.

## What it does

| Area | Features |
|---|---|
| Rooms & Beds | Floors, rooms, categories (Dormitory, 2-sharing, 3-sharing, plus your own), bed capacity, bed status (Available / Occupied / Maintenance), a visual floor → room → bed layout. A bed can never be given to two residents (checked inside a database transaction). |
| Residents | Profile, photo, ID documents (private), search and filters, status Active / Vacated / Archived. History is kept. |
| Admission, transfer, vacate | Admit to a free bed, transfer with an effective date (the old stay is closed and a new one opened), vacate with a date and reason, re-admit. |
| Rent | Calendar month, fixed monthly rent, no pro-rata. Monthly ledger, full / partial / multiple payments, outstanding per month, rent changes for future months. |
| Payments | Receipt numbers, printable receipts with the amount in words, payment modes from Settings. Mistakes are voided with a reason or edited with history kept; nothing is silently deleted. |
| Deposits | Opening, received, adjusted against rent, refunded, balance. Each resident's deposit is tracked separately from rent. |
| Reports | Current residents, occupancy, rent collection, resident statement, deposit balances, admission / transfer / vacate history. Filters, CSV / Excel export, print views. |
| Excel import | Column mapping, duplicate and data checks, flagged records, original values kept, reconciliation report after each import. |
| Audit log | Every key action, with who and when. Entries cannot be edited or deleted. |
| Backup | Full JSON backup from Settings, and restore into an empty project. See [docs/BACKUP.md](docs/BACKUP.md). |

Money is stored as whole paise (integers), so totals never drift. Dates are stored as `YYYY-MM-DD` and months as `YYYY-MM`.

## Set up a live Firebase project

You need Node.js 20 or newer.

### 1. Create the project

1. Open the [Firebase console](https://console.firebase.google.com) and create a project. Google Analytics is not needed.
2. **Authentication** → Get started → Sign-in method → enable **Email/Password**.
3. **Authentication** → Users → **Add user**: this is the administrator's email and password.
4. **Firestore Database** → Create database → choose a location close to you (for India, `asia-south1` Mumbai) → start in **production mode**.
5. **Storage** → Get started, same location. Storage holds resident photos and ID documents. Firebase now asks for the **Blaze (pay as you go)** plan before it creates a Storage bucket in a new project. Blaze has the same free allowance as Spark (5 GB of Storage), so a single hostel stays at ₹0. Set a budget alert of, for example, ₹100 under Google Cloud → Billing → Budgets so you hear about any charge.
6. **Project settings** → General → Your apps → add a **Web app**. Copy the config values it shows.

### 2. Configure this folder

```bash
npm install
cp .env.production.example .env.production.local     # then fill in the values from step 6
npm run set-admin -- <admin uid>                      # Authentication → Users → "User UID" of the account from step 3
```

`set-admin` writes the administrator's user ID into `firestore.rules` and `storage.rules`. Only that account, signed in with a password, can read or write any data. The rules name a user ID rather than an email, so a public repository reveals nothing personal, and nobody can claim admin by registering the admin's email first.

To hand the hostel to a new administrator: create their account under Authentication → Users, run `set-admin` with their UID, then `npm run deploy:rules`.

Create `.firebaserc` with your project ID:

```json
{ "projects": { "default": "your-project-id" } }
```

### 3. Deploy

```bash
npx -y firebase-tools@13.35.1 login
npm run deploy
```

This builds the static site into `out/` and deploys Hosting, Firestore rules and indexes, and Storage rules. If Storage is not set up yet (step 1.5), deploy the rest with `npx next build && npx -y firebase-tools@13.35.1 deploy --only hosting,firestore`. The site is then live at `https://your-project-id.web.app`.

Firestore indexes take a few minutes to build after the first deploy. Until they finish, statements and payment lists may show an index error.

### 4. Allow photos to load in the browser (once)

Photos and documents are read with the signed-in user's token. The browser needs the bucket to allow your site's address:

1. Edit `cors.json` and replace `YOUR-PROJECT-ID` with your project ID.
2. Open [Google Cloud Shell](https://shell.cloud.google.com), upload `cors.json`, and run:

```bash
gcloud storage buckets update gs://your-project-id.firebasestorage.app --cors-file=cors.json
```

If you skip this, documents still open (in a new tab), but photo thumbnails may not show.

### 5. First sign-in

Open the site, sign in, and go to **Settings**: hostel name, address, receipt prefix, rent due day, room categories, resident types and payment modes. Then add floors and rooms under **Rooms & Beds**, or import the Excel workbook.

## Moving data from Excel

1. Keep a copy of the original workbook. Nothing in the import changes it.
2. **Excel Import** → **Download templates** shows the expected columns. Your own column names are fine; you map them in the wizard.
3. Import the **residents** sheet first. It creates missing rooms and beds, admits active residents to their beds, records stay history for vacated residents, and records opening deposits.
4. Then import **rent payments**, either one row per payment or one row per resident with one column per month.
5. Each import ends with a reconciliation: row counts, rent and deposit totals compared with the source, and the rows skipped and why. Download it and keep it with the workbook.
6. Residents with doubtful data (bad phone, unrecognised date, missing rent, duplicate phone, clashing bed) are imported with a **needs review** flag. The original cell values are kept on the record. Work through them from **Residents** → tick **Only records needing review**.

## Day-to-day

- **Start of month:** Rent Ledger → choose the month → **Generate ledger**. It creates one rent entry per active resident and skips those that already exist.
- **Payment:** Record payment from the dashboard, the ledger or the resident's page. The app refuses an amount larger than the balance.
- **Receipt:** opens in a printable page; print or save as PDF.
- **Wrong entry:** void it with a reason, then record it again. Date, mode, reference and remarks can be edited, and the change is kept in the payment's history.

## Cost and limits

The app is designed to stay inside Firebase's free allowance for a hostel of about 200 residents:

- Lists (rooms, beds, residents) are loaded once per session and refreshed only after a change.
- Dashboard totals use Firestore aggregate queries rather than reading every document.
- Photos are resized to 800 px and documents to 1600 px before upload; files over 5 MB are refused.
- No Cloud Functions are used, so the database rules enforce data integrity.

## Develop locally

Local development runs against the Firebase emulators, never the live project. The emulators need Java 17 or newer.

```bash
npm run emulators        # terminal 1: Auth, Firestore, Storage emulators
npm run seed:emulator    # once: creates the admin user in the Auth emulator
npm run dev              # terminal 2: http://localhost:3000
```

Sign in with `admin@example.com` and the password `admin12345`. The seed script gives this emulator account the same user ID that the rules name as admin. An amber bar at the top shows you are in emulator mode.

| Emulator | Port |
|---|---|
| Auth | 9098 |
| Firestore | 8085 |
| Storage | 9198 |
| Emulator UI | 4005 |

These differ from Firebase's defaults so they can run next to other Firebase projects. If you change them, change `src/lib/firebase.ts` and `scripts/seed-emulator.mjs` too.

`firebase-tools` is pinned to 13.35.1 because later versions need Java 21. On Windows, if the emulator fails to update its own download with an `EPERM` error, close other emulator sessions or set `FIREBASE_EMULATORS_PATH` to an empty folder.

Checks:

```bash
npm run typecheck
npm run lint
npm run build
```

## Project layout

```
src/app/(admin)/     pages behind the admin login (dashboard, rooms, residents, rent, payments, …)
src/app/login/       sign-in page
src/app/receipt/     printable receipt
src/components/      shared UI, dialogs, pickers, statement tables
src/lib/services/    data operations: inventory, residents, allocations, rent, files
src/lib/importer.ts  Excel import
src/lib/backup.ts    backup and restore
firestore.rules      database security and integrity rules
storage.rules        file access rules
```

Pages that show one record take the ID as a query parameter (`/residents/view/?id=…`) because the site is exported as static files.
