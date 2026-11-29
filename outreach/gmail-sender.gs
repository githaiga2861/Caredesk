/**
 * CareDesk Facility Outreach – one-click Gmail sender (free).
 * Paste into script.google.com while signed in to the Gmail you send from.
 * Deploy → New deployment → Web app → Execute as: Me · Who has access: Anyone.
 * Then paste the web app URL and the secret below into Outreach → Settings.
 */
const SECRET = 'CHANGE-ME'; // pick any secret word and put the same word in Settings

function doPost(e) {
  try {
    const d = JSON.parse(e.postData.contents);
    if (d.secret !== SECRET) return out_({ ok: false, error: 'Wrong secret word' });
    if (!d.to || !d.subject || !d.body) return out_({ ok: false, error: 'Missing to/subject/body' });
    GmailApp.sendEmail(d.to, d.subject, d.body, { htmlBody: d.html || undefined, name: d.name || 'Joseph' });
    return out_({ ok: true, remaining: MailApp.getRemainingDailyQuota() });
  } catch (err) {
    return out_({ ok: false, error: String(err) });
  }
}

function doGet(e) {
  if ((e.parameter.secret || '') !== SECRET) return out_({ ok: false, error: 'Wrong secret word' });
  return out_({ ok: true, remaining: MailApp.getRemainingDailyQuota() });
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
