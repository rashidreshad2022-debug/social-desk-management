# Social Desk Management — Claude plugin edition

The product runs **inside each customer's own Claude account**. There is no server to host.

## What the customer does (one time)

1. In Claude, open **Customize → Plugins → Add → Upload plugin** and choose `social-desk-management.zip`. (Or **Add marketplace** with this repository, if it is shared with them.) Plugins work on the Pro, Max, Team and Enterprise plans.
2. In a chat, type **/social-desk**, or say "Install Social Desk Management". Claude creates the app in their account.
3. Open the app and paste the **activation code** they received for their email address.
4. Optionally, in the Claude desktop app, choose **Install as app** to get a desktop icon.

From then on, everything uses the customer's own Claude account:
- **AI drafting** uses their Claude usage.
- **Voice** uses Claude's dictation, in every section.
- **Gmail drafts** go into their own Gmail, through their Gmail connection.
- **Records** stay in their own copy of the app.

## Activation codes (seller)

Each code is signed with your private key and holds one email address. The app accepts a code only when the workspace owner is signed in to Claude with that same email, so a forwarded code is refused. Codes can carry an expiry date.

```bash
node claude-plugin/tools/licence.mjs issue --key /path/to/social-desk-private-key.json \
  --email owner@client.ca --customer "Client Inc." --expires 2027-12-31
```

- **Keep the private key secret and backed up.** It is not in this repository. If you lose it, you cannot make new codes for the current app version. If it leaks, anyone can make codes. In either case, run `licence.mjs init` again with a new key and ship a new app version.
- **Limits, stated honestly:**
  - The check runs inside the customer's copy of the app. It stops forwarded codes, but someone who edits the app's code could remove it. Strong copy protection would need a licence server.
  - The same customer can install it again in the same Claude account; their code still works there.

## What runs where

| Work | Where |
|---|---|
| All seven sections: drafts, approval, records, reports, voice, AI help | The app page in the customer's Claude |
| Branded invoice PDF with signature fields | Chat (`billing.py`) |
| Video rendering | Chat (FFmpeg in Claude's environment) |
| WordPress publishing | Chat, with the customer's WordPress connector or the bridge plugin |
| Gmail | The app creates a draft in their Gmail; they send it themselves |
