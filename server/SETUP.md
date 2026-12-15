# Setting up the storage service

bomcheck saves every submission through a small Google Apps Script web app ([Code.gs](Code.gs)) that runs under your Google account and writes to your Google Drive. Setting it up takes about 15 minutes, all in the browser, with no keys or passwords to manage. You do it once; afterwards you only edit the list of group IDs.

## 1. Create the script

1. Choose the Google account that will hold the data. A personal Gmail account works. A university account may not allow step 4 ("Who has access: Anyone"); if that option is missing there, use a personal account.
2. Open <https://script.google.com> and click **New project**. Rename it (top left) to `bomcheck submissions`.
3. Delete everything in `Code.gs`, paste the whole content of [Code.gs](Code.gs) from this repository, and save (Ctrl+S or Cmd+S).
4. Click **Project Settings** (the gear on the left) and set **Time zone** to Rome (GMT+01:00). Folder names and times in the spreadsheet use this time zone.

## 2. Create the folders and the spreadsheet

1. Back in the editor, choose `setup` in the function menu at the top and click **Run**.
2. Google asks for permission: **Review permissions** → choose your account → "Google hasn't verified this app" → **Advanced** → **Go to bomcheck submissions (unsafe)** → **Allow**. This warning appears for every script you write yourself; the script can only do what Code.gs does.
3. The execution log shows three links. In your Drive you now have:
   - `bomcheck submissions`: the study data, one folder per group. It also contains the index spreadsheet `bomcheck submissions (index)`.
   - `bomcheck demo submissions`: submissions made with a demo ID (`DEMO_0`, `DEMO_1`, …), kept apart from the study data.

## 3. Add the group IDs

Open the spreadsheet and go to the **Groups** sheet. Write one group ID per row in column A, from row 2, as you hand them out (for example `BLUE_1`, `BLUE_2`, `RED_1`, …). Column B is for your notes and is not read. Case, spaces and hyphens do not matter.

You can add or remove IDs at any time; the change applies to the next submission, without redeploying. Keep the list private: a group can submit only under an ID it knows.

## 4. Publish the web app

1. In the editor, click **Deploy** → **New deployment**. Next to "Select type", click the gear and choose **Web app**.
2. Description: `bomcheck`. **Execute as: Me**. **Who has access: Anyone**.
3. Click **Deploy** and copy the **Web app URL**. It ends in `/exec`.
4. Open that URL in a browser. You should see:
   ```
   {"ok":true,"service":"bomcheck-submissions","version":"4","ready":true}
   ```

## 5. Connect the page

In the repository, put the URL in `app/public/config.json`:

```json
{
  "submitUrl": "https://script.google.com/macros/s/…/exec"
}
```

Commit and push. The `deploy-app` workflow publishes the page with the new address in a minute or two. The URL is not a secret: anyone who opens the page can see it, and the service only accepts the course's group IDs.

## 6. Test it before the students do

Use demo IDs for all tests: every `DEMO_N` (`DEMO_0`, `DEMO_1`, …) is accepted without being in the Groups sheet, is stored apart from the study data, and has its own numbering. The real groups' numbering then starts at 1.

1. On the published page, submit a BOM with group name `DEMO` and number `0` (any file from `examples/` works). You should get "Saved as submission #1 for DEMO_0", a new folder in `bomcheck demo submissions/DEMO_0/`, and a row in the **Demo** sheet.
2. **Large conversation test.** Google does not document the largest request a web app accepts. Submit again with a demo ID, answering "Yes" to "Did you use the LLM", and paste a conversation of about 9–10 MB (for example, a long text repeated), and with a large BOM if you have one (up to 10 MB). The page compresses submissions, so this is usually well under the limit, but check that it is saved. If it fails with "unexpected page" or "could not be reached", lower `MAX_CONVERSATION_BYTES` (and if needed `MAX_BOM_BYTES`) in both Code.gs and `app/src/submit.ts`.
3. Try an ID that is not in the Groups sheet: the page must say it is not a group of this course, and nothing must be stored.

## Updating the script later

Replace the content of Code.gs in the editor with the new version and save, then **Deploy** → **Manage deployments** → the pencil icon → **Version: New version** → **Deploy**. The URL stays the same. (A *New deployment* would create a new URL, which you would then have to put in `config.json`.) Opening the URL shows the service's version, so you can check that the update is live.

When the columns of the spreadsheet change, the script rewrites the header row of the Submissions and Demo sheets by itself; rows written before keep their old layout. A page that is older than the script (still in a student's browser cache) is told to reload.

### From service version 3 to version 4 (page 0.4.0)

The form changed: the group ID is typed as a name (the colour) and a number, the question "What did you change" and the LLM name and version are gone, and "How was this version produced?" became "Did you use the LLM to produce this version?" (Yes/No). The sheet now has 19 columns.

1. Update the script as above. The URL must now show `"version":"4"`.
2. Publish the page from this repository (push it); it must show bomcheck 0.4.0 at the bottom. Until then, the old page is told to reload.
3. Submit once with `DEMO` and any number to check. The header row of the Submissions and Demo sheets is rewritten by that first submission (or by running `setup`); rows written before keep the old layout, so delete your earlier test rows.

The Groups sheet does not change: it still lists IDs such as `SAFFRON_8`.

### From the first version (service version 1)

1. Update the script as above. The URL must now show `"version":"4"`.
2. Publish the page from this repository (push it); it must show bomcheck 0.4.0 at the bottom.
3. Delete your test submissions, so the study data starts clean:
   - in Drive, the test folders inside `bomcheck submissions` (for example `DEMO_1`, which version 1 treated as a normal group) and, if you like, the contents of `bomcheck demo submissions`;
   - the matching rows of the **Submissions** and **Demo** sheets (the header row is updated by the next submission, or by running `setup` again);
   - in **Project Settings** → **Script Properties**, the `SEQ:` property of every group you used in tests, so its numbering starts at 1;
   - `DEMO_1` (or any other `DEMO_N`) from the **Groups** sheet: demo IDs no longer need to be listed.

## Working with the data

- **One group's history**: in the spreadsheet, filter the **Submissions** sheet by the Group column. Rows are in the order received; the Folder column opens each submission's files.
- **Downloading everything**: in Drive, right-click `bomcheck submissions` → **Download** (a ZIP).
- **Incomplete saves**: a folder whose name ends in `(not saved)` has no row in the sheet; the page told the students it was not saved, and they sent it again under a new number.
- **Submission numbers** are kept per group in **Project Settings** → **Script Properties** (`SEQ:BLUE_4`, …). Delete a property to restart that group's numbering, for example after a test.
- Submissions are always accepted; decide what counts as final from the times (for example, each group's last submission before the deadline).

## If something goes wrong

| The page says | Likely cause |
|---|---|
| bomcheck is not connected to the course server yet | `config.json` has no `submitUrl`, or the page has not been republished yet. |
| answered with an unexpected page instead of a receipt | The deployment is not "Who has access: Anyone", or the URL ends in `/dev` instead of `/exec`. |
| could not be reached | The URL is wrong, the deployment was deleted, or the student is offline. Open the URL in a browser to check. |
| … is not a group of this course | The group name and number, joined (e.g. `SAFFRON_8`), are not in the Groups sheet, or were mistyped. |
| The course server is busy | Many submissions at the same moment; trying again a few seconds later works. |
| This page is an older version of bomcheck than the course server expects | The script was updated but the student's browser still shows the old page; reloading it fixes this. If it persists, the page has not been republished yet. |
| could not save the submission (…) | A Drive or Sheets error; the text in brackets says which. The details are in the script's **Executions** page. |

Apps Script's limits for a free account (30 simultaneous executions, 6 minutes per execution) are far above what a course needs; a submission takes a few seconds.
