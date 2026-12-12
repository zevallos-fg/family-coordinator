/**
 * Cash-flow sheet → Family Co AI, with no Claude session (2026-12-12).
 *
 * Lives inside the "2026_P_n_L" Google Sheet (Extensions → Apps Script).
 * Every 2 hours it reads the cash-flow tab and posts it to the app, which runs
 * the same checks the Claude "Cash-flow sheet read" task ran (subtotals to the
 * cent, purple = reconciled) and saves a copy only when something changed.
 *
 * One-time setup:
 *   1. Paste this file over Code.gs, replacing PASTE_SECRET_HERE with the
 *      secret you were sent (once; setup() moves it into Script Properties).
 *   2. Pick "setup" in the function menu, press Run, and allow access.
 *   3. Put PASTE_SECRET_HERE back and save, so the secret is not in the code.
 *
 * The repo copy never holds the real secret.
 */
const APP_URL = "https://family-coordinator.vercel.app/api/finance/sheet-snapshot";
const SHEET_ID = "16YV0QaKDum4VFBt5qYzhLimbontoWxx3ElPWfSol8zE";
const TAB = "Cash Flow 2026 reconstructed";
const ROWS = 46;
const SETUP_SECRET = "PASTE_SECRET_HERE";

function setup() {
  const props = PropertiesService.getScriptProperties();
  if (SETUP_SECRET !== "PASTE_SECRET_HERE") props.setProperty("SHEET_SYNC_SECRET", SETUP_SECRET);
  if (!props.getProperty("SHEET_SYNC_SECRET")) throw new Error("Paste the secret into SETUP_SECRET first.");
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === "sendSnapshot")
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("sendSnapshot").timeBased().everyHours(2).create();
  sendSnapshot();
}

function sendSnapshot() {
  const secret = PropertiesService.getScriptProperties().getProperty("SHEET_SYNC_SECRET");
  if (!secret) throw new Error("Run setup() first.");
  const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName(TAB);
  if (!sheet) throw new Error("Tab not found: " + TAB);
  const lastCol = Math.max(sheet.getLastColumn(), 4);
  const width = lastCol - 3;
  const body = {
    sheet_id: SHEET_ID,
    tab: TAB,
    labels: sheet.getRange(1, 1, ROWS, 3).getDisplayValues(),
    grid: sheet.getRange(1, 4, ROWS, width).getDisplayValues(),
    bg25: sheet.getRange(25, 4, 1, width).getBackgrounds()[0],
    bg44: sheet.getRange(44, 4, 1, width).getBackgrounds()[0],
  };
  const res = UrlFetchApp.fetch(APP_URL, {
    method: "post",
    contentType: "application/json",
    headers: { "x-sheet-sync-secret": secret },
    payload: JSON.stringify(body),
    muteHttpExceptions: true,
  });
  const code = res.getResponseCode();
  console.log(code + " " + res.getContentText());
  // 422 = the sheet failed a check (a subtotal off by a cent, say): nothing saved,
  // the app keeps the last good copy. Anything else non-2xx is worth an email.
  if (code >= 300 && code !== 422) throw new Error("Sheet sync failed: " + code + " " + res.getContentText());
}
