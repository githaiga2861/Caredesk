# CareDesk

One repo, one master Supabase project, three parts:

| Folder / file | What it is | Hosted on |
|---|---|---|
| `site/` | Joseph's portfolio website (websites & care systems for facilities) | **Vercel** (Root Directory = `site`) |
| `caredesk-pro.html` + `templates/` | CareDesk Pro operator command center and the client system templates | GitHub Pages |
| `outreach/` | Facility Outreach: contacts, email templates, and one-click Gmail drafts sent from jose.githaiga.njoroge@gmail.com | GitHub Pages (`/outreach/`), linked from the CareDesk Pro sidebar |

## Portfolio website on Vercel
1. In Vercel, go to **Add New → Project**, import `githaiga2861/Caredesk`.
2. Set **Root Directory** to `site`, Framework Preset **Other**, then click **Deploy**. Only the website is published there.
3. The live site is https://caredesk-site-one.vercel.app. It is already the default portfolio link in Facility Outreach, and you can change it in Settings.

To show client reviews, open `site/main.js`, find `REVIEWS`, and paste each client's own words (with their OK) into `quote`. Cards with an empty quote stay hidden.

## Facility Outreach
1. Open the master Supabase project (the one CareDesk Pro → Settings uses). In **SQL Editor**, run `outreach/sql/setup.sql`. It creates the `outreach_*` tables, loads the 53 facility contacts that have an email and 19 email templates (an introduction for each facility type on both lists, plus follow-ups), and is safe to run again.
2. In **Authentication → Users → Add user**, create your login (tick Auto Confirm).
3. Open CareDesk Pro and click **Facility Outreach** in the sidebar, or go to `/outreach/`. It reuses the Supabase connection saved in CareDesk Pro on the same browser. If none is saved, it asks for the URL and anon key once.

The outreach tables accept signed-in users only, because the master anon key ships inside every generated client system.

### Clickable "Portfolio" and "WhatsApp" links in emails
Gmail compose links can only carry plain text. With **Clickable links** ticked (the default), "Open in Gmail" opens a new email with To and Subject filled in and copies the finished email to your clipboard. Click in the message box and press **Ctrl+V**: "Portfolio" and "WhatsApp" paste as clickable words, along with any shared image. Untick it to open several drafts at once as plain text, with full web addresses.

### WhatsApp outreach
At the top of Compose, switch **Send by** to **WhatsApp**. Pick a WhatsApp template ("Hi {facility}, Joseph here…"), select recipients, click **Prepare WhatsApp messages**, then **Open next in WhatsApp**. Each message opens in WhatsApp Web, reusing one tab, with the number and text filled in. Press Enter to send. Numbers come from each contact's phone: a number marked "cell" is used first, and US numbers get +1. A facility landline only works if that number is on WhatsApp.

### Faster sending
- **Auto mode** (on by default): clicking a template selects every facility it fits and prepares the messages. Changing any filter updates them instantly.
- **Skip anyone who already got this template** and **Due for follow-up (5+ days, no reply)** keep you from double-sending and show who to follow up.
- **One-click email:** set up `outreach/gmail-sender.gs` as a free Google Apps Script web app (steps are in Compose, step 4), paste its URL and secret word in Settings, then use **Send all now via Gmail**. It sends from your own Gmail with a clickable "Portfolio". Free Gmail allows about 100 a day.
- **WhatsApp loop:** open a message, press Enter in WhatsApp, come back to the app tab, and the next message opens by itself. You can also press N. WhatsApp can't be bulk-sent for free without risking a ban, so each message still needs your Enter.
