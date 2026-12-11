# Backup and restore

The hostel's records live in two places:

| What | Where | How to back it up |
|---|---|---|
| Residents, rooms, beds, stays, rent, payments, deposits, settings, import history, audit log | Firestore | **Settings → Download full backup** (one JSON file) |
| Resident photos and ID documents | Cloud Storage | Copy the bucket with `gcloud` (below) |

Firebase keeps its own copies against hardware failure, but it does not protect against a wrong import, a deleted project or a lost account. Keep your own backups.

## Routine

- **Every week, and before every Excel import:** download the full backup and keep it in two places, for example a laptop folder and Google Drive.
- **Every month:** also copy the Storage bucket.
- **Every three months:** test a restore (below). A backup that has never been restored is not yet a backup.

Backup files contain residents' personal details. Store them where only the hostel's administrators can open them.

## Data backup (Firestore)

1. Sign in and open **Settings**.
2. Click **Download full backup**. The file is named `hostel-backup-YYYY-MM-DD.json`.

The file holds every document from every collection, with a count per collection at the top. Downloading it reads each document once; for a hostel of 200 residents that is a few thousand reads, well inside the free daily allowance of 50,000.

## File backup (Storage)

Photos and documents are stored under `residents/<resident id>/` in the bucket. To copy them, open [Google Cloud Shell](https://shell.cloud.google.com) (signed in as the project owner) and run:

```bash
gcloud storage cp -r gs://your-project-id.firebasestorage.app/residents ./hostel-files-$(date +%F)
zip -r hostel-files-$(date +%F).zip hostel-files-$(date +%F)
```

Then download the zip from Cloud Shell (⋮ menu → Download). If you have the Google Cloud CLI installed on your own computer, the same `gcloud storage cp` command works there.

## Restore

The app restores only into a project that has **no floors, residents or payments**. That keeps a restore from mixing with live data, and it makes the restore test safe.

### Test a restore (every three months)

1. Create a second Firebase project, for example `your-hostel-staging`, set up as in the README steps 1 to 3 with the same admin email.
2. Build and deploy this folder to the staging project. Use a separate `.env.production.local` with the staging config, or switch it temporarily.
3. Sign in to the staging site → **Settings** → **Restore from backup…** → choose the backup file.
4. The confirmation shows the backup's date and document counts. Click **Restore**.
5. Check:
   - the dashboard's bed, occupancy and outstanding figures match the live site;
   - a few residents' statements match;
   - **Audit Log** shows a `backup.restore` entry at the top.
6. Delete the staging project when you are done, or keep it for the next test.

To restore Storage files into the staging bucket:

```bash
gcloud storage cp -r ./hostel-files-YYYY-MM-DD/residents gs://your-hostel-staging.firebasestorage.app/
```

### Recover after real data loss

If the live project is lost or its data is unusable:

1. Create a fresh Firebase project (README steps 1 to 4), or empty the damaged one.
2. Deploy, sign in and restore the most recent backup as above.
3. Copy the Storage files back into the new bucket.
4. Re-enter anything recorded after the backup was taken. Receipts printed since then show which payments to re-enter.

Restore keeps every document's ID, so receipt numbers, resident IDs, and links between records stay the same. Receipt and resident counters continue from where the backup left off.
