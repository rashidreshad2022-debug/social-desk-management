# Social Desk Management

Standalone, customer-owned edition of Social Desk, built and maintained with Claude. It is separate from the original `social-desk` repository (ChatGPT edition), which is not changed from here.

## Social Desk Dashboard — Phase 1

A customer-owned web workspace. Each customer opens a one-time activation link, creates their own account and company, and works in the browser on desktop or phone. They never use the seller's ChatGPT, Gmail, Buffer or GitHub.

**Working now:** login, multiple companies, roles and invitations, and **Quotes & Invoices** (Chat + Dashboard, PDF with logo).
**Also working now:** **Team Work Center** (Quick Assign by typing or speaking, a board per person, comments, due dates); **Email Desk** (Gmail; see below); a Home page with weekly / monthly / yearly reports (2016 to the current year, new years appear automatically), the 7 tools, and Settings & connections.

**Posts & Scheduling (live):** say or type what a post is about, adding “with a poster” or “with a reel” (Dari: «با عکس», «ویدیو»). Social Desk writes the caption and hashtags (with Claude when `ANTHROPIC_API_KEY` is set, otherwise from your words) and designs a poster (PNG: square, 4:5, 9:16 or wide) and a short vertical video (about 10–15 seconds, MP4 or WebM) in the browser (`public/studio.js`). You choose channels and time, send for review and approve the exact version; any later edit cancels the approval. Posters and videos carry a picture made to match the post. First choice is the company's own **Photo library** (Posts & Scheduling → Photo library): owners, admins and managers add real photos of the office, team, shop, products or work done (kept in this server's database, never sent elsewhere except to Claude when it is switched on). Claude looks at each photo once and writes what it shows (people can correct the words), and for every post it picks the photo that fits best; “New picture” goes through the next best ones. Without Claude, the words people type decide. Next comes a new real-looking picture made by an image model from Claude's description (see `SD_IMAGE_PROVIDER`; FLUX on Cloudflare is recommended), then a real photo from Pexels (free stock photos, free for commercial use) found with search words Claude picks from the post, when `PEXELS_API_KEY` is set (one free key for the whole installation; customers need nothing; only the search words are sent). Pictures are real-looking photos unless the request asks for a cartoon («کارتونی», “cartoon”); only the picture description is sent to the image model. Claude draws a picture only when a cartoon is asked for; drawings never stand in for photos. People can also put their own photo on the poster. When the request asks for an article, a carousel, slides, a chart, statistics or images (for example “write an article about the job market in Canada with 3 images”), Claude also writes the article and designs 1 to 5 images for it (`public/visuals.js`): a cover with the key number, a bar chart, one-idea slides, a quote card and a closing card with a button, in the company's colours and logo, in portrait, square, wide or story size, each downloadable as PNG. No photo service or subscription is used; every number shows its source on the image and the page asks people to check numbers before posting. Eight ready-made designs show the post in different layouts and colours to pick with one click. When the request asks for a video it is made at once; browsers that cannot record (for example the Claude phone app) say so and the poster still works. Social Desk does not post by itself: download the poster or video, copy the caption and post it, then record the link with “I posted it”.

**Planned:** Website Content (Phase 2); Marketplace and Video (Phase 3). These are shown in the menu as *Planned*. They are not mock features.

## Requirements

- Node.js 22.5 or newer. No npm packages are needed.
- Python 3.11+ with `reportlab` and `Pillow`. Add `pymupdf` if you want the optional signature fields on PDFs.
- For **Video Editing**: `ffmpeg` and `ffprobe` (for example `sudo apt-get install ffmpeg`, or `brew install ffmpeg`). Optional: a local speech-to-text program for words, ums, repeated words and subtitles (see Video Editing below).
- Nothing else: the PDF renderer is included in `vendor/billing/` (copied from the original Social Desk). `SD_BILLING_DIR` can point elsewhere.

## Run locally (fictional data)

```bash
cd social-desk-management
npm test                                  # 12 end-to-end tests
SD_DB_FILE=./demo.db npm start            # http://127.0.0.1:8080
SD_DB_FILE=./demo.db node cli.mjs activation --email you@example.com --workspace "Demo"
```

Open the printed link and choose a password. Then:

1. Fill in **Settings → Company profile**.
2. Use **Quotes & Invoices → Chat** or **New quote or invoice**.

## Environment variables (names only — never commit values)

| Name | Purpose | Default |
|---|---|---|
| `PORT` / `HOST` | Listen address | `8080` / `127.0.0.1` |
| `SD_DB_FILE` | SQLite database path, on persistent storage | `social-desk.db` |
| `SD_BASE_URL` | Public HTTPS address, used in invitation links | request host |
| `SD_SECURE_COOKIES` | Set `1` behind HTTPS | off |
| `SD_PYTHON` | Python executable | `python3` |
| `SD_BILLING_DIR` | Path to `billing.py` | repository path |
| `SD_SECRET_KEY` | 24+ random characters; encrypts mailbox tokens (AES-256-GCM). Needed for Email Desk. Keep it stable: changing it means reconnecting mailboxes | none |
| `SD_GOOGLE_CLIENT_ID`, `SD_GOOGLE_CLIENT_SECRET` | Google Cloud OAuth client (type *Web application*) with the Gmail API enabled | none: Email Desk says Gmail is not set up |
| `ANTHROPIC_API_KEY` | Optional. Claude writes reply drafts and "Write with AI" emails. Without it, editable templates are used | off |
| `PEXELS_API_KEY` | Optional, free (pexels.com/api). Real photos that match each post for posters and reels; the photographer is credited under the poster | off |
| `SD_IMAGE_PROVIDER`, `SD_IMAGE_API_KEY` | Optional. Makes new real-looking photos (or cartoons) for posters and reels from Claude's description. Recommended: `cloudflare` with a Cloudflare API token that may use Workers AI, plus `SD_CF_ACCOUNT_ID`; it runs the open FLUX.1 [schnell] model, paid by whoever runs Social Desk, so customers need no subscription. `openai` and `google` also work | off |
| (Connections page) | **Canva:** each company can connect its **own** Canva account (free or paid) on Connections → Canva: press “Connect Canva”, sign in to Canva and press Allow. Social Desk then asks Canva for a real-looking photo for each post (after the company's Photo library, before FLUX and Pexels); each picture is also saved in the company's Canva account. With Canva connected, the post page also offers **🎬 Real-looking video with Canva**: Claude plans a 15-second clip from the post (one real-looking place, one fictional person, four shots, an original music bed, no speech and no lettering; without Claude a plain plan is used) and Canva's AI video (its “Free film” guide on the H3 Max engine, vertical 9:16 or wide 16:9) makes it in the company's Canva account. It takes a few minutes; the page checks as often as Canva asks and then shows “Open the video in Canva” and “Download the video”. It uses the company's Canva AI allowance. Nothing is posted. It uses Canva's official MCP server (`https://mcp.canva.com/mcp`) with standard OAuth sign-in (PKCE and dynamic client registration), so no Canva developer keys are needed. Canva's tokens are stored encrypted with `SD_SECRET_KEY`; only the picture description is sent. The server must be reachable at `SD_BASE_URL` so Canva can send the owner back to `/oauth/canva/callback`. `SD_CANVA_MCP_URL` changes the Canva address (tests only) | — |
| (Connections page) | Each company can instead connect its **own** Cloudflare account on Connections → Picture service (Account ID + an API token from the “Workers AI” template). The token is stored encrypted with `SD_SECRET_KEY`, so each copy of Social Desk keeps its own key and needs nothing from anyone else. A company connection is used before the server setting | — |
| `SD_CF_ACCOUNT_ID` | Cloudflare account id (32 characters), for `SD_IMAGE_PROVIDER=cloudflare` | — |
| `SD_IMAGE_MODEL` | Optional image model (default `@cf/black-forest-labs/flux-1-schnell`, `gpt-image-1` or `gemini-2.5-flash-image`) | — |
| `SD_AI_MODEL` | Claude model for drafting | `claude-opus-5-5` |
| `SD_VIDEO_DIR` | Folder for uploaded videos and edited versions, on a disk with room (a 4-hour phone video can be 10–20 GB, and each version needs room too) | `sd-videos` next to the database |
| `SD_VIDEO_MAX_HOURS` / `SD_VIDEO_MAX_BYTES` | Longest and largest video accepted | `4` / `20000000000` |
| `SD_STT_CMD` | Optional. A local speech-to-text command; `{in}` is replaced by a 16 kHz WAV file and `{out}` by the output name. It must write `{out}.json` (whisper.cpp `-ojf`, or `{"segments":[{"start","end","text","words":[{"start","end","word"}]}]}`), or `{out}.srt` / `{out}.vtt`. Example with whisper.cpp: `whisper-cli -m /opt/models/ggml-large-v3-turbo.bin -l auto -ml 1 -ojf -of {out} {in}` | off |
| `SD_RNNOISE_MODEL` | Optional. An RNNoise model file (`.rnnn`) for stronger voice clean-up with “strong” noise removal | off |
| `SD_FFMPEG` / `SD_FFPROBE` / `SD_VIDEO_PRESET` | ffmpeg programs and the x264 speed preset | `ffmpeg` / `ffprobe` / `veryfast` |

## Marketplace

Sell an item with only photos and a price. On **Marketplace → New listing**, add photos (JPG, PNG or phone photos; the page converts and shrinks them) or up to 2 short phone videos (MP4, MOV or WebM, up to 50 MB, kept with the listing), type the price and press **Make the listing**. With `ANTHROPIC_API_KEY` set, Claude looks at the photos (and two frames from each video), reads the labels and tags, judges the condition from what is visible and writes the title, Facebook category, condition, brand and description; anything it could not read is listed under “Please check”. It never invents specifications. The pickup location is asked once and reused for every listing until someone changes it (Marketplace → Change). A person checks the listing and presses **Approve this exact listing**; any later change cancels the approval. The approved listing then shows **Post it on Facebook Marketplace**: download the photos, open Facebook's Create listing page, and copy each part (title, price, category, condition, description, location) with one click. Facebook does not let outside apps post an ordinary seller's items, so pressing Publish on Facebook is the seller's own step; afterwards “I listed it” records the link and “Mark sold” closes it. Photos and videos stay in this server's database and are sent only to Claude (photos and video frames) when it is switched on.

### Facebook's item fields

Besides title, price, category, condition, description, brand and location, each listing has Facebook's other "Item for sale" options: product tags (up to 20; Claude suggests them from the photos), "List as single item" or "List as in stock" with a quantity, meetup preferences (public meetup, door pickup, door drop-off), "Hide from friends" and an optional SKU. They are part of the approved version, so changing one after approval asks for approval again. "Mark pending" / "Mark available again" follows Facebook's pending state without a new approval. The new-listing form has "➕ Next photo" and "🎬 Next video" buttons to add photos one by one (up to 10 photos and 2 videos); Claude waits a few seconds after the last one before writing.

### Publish to Marketplace and buyer messages

- **Publish to Marketplace**: after a person approves the exact listing, the big button records the publish request. Meta gives outside apps no way to post an ordinary seller's Marketplace item, so the request waits as "waiting for the Facebook connection" and the one-minute shortcut posts it. The status says so on the page.
- **Buyer messages** (Marketplace → Buyer messages): Claude reads each buyer's message and answers only from the listing's facts.
  - Simple questions (available?, condition, what is included, general area) can be answered by themselves once the seller switches on "Answer simple questions by itself"; that switch is the seller's standing approval for those answers only, and it is off by default.
  - A discount or offer, a pickup day and time, the exact address and a phone number always wait for the seller: the Marketplace page shows "🔔 N buyer messages need your answer", the seller edits and approves the reply, and an approved pickup goes on the pickup schedule.
  - Facebook chats cannot be read or answered by outside apps for ordinary sellers, so buyer messages are pasted by hand and approved replies are copied into Messenger ("I sent it"). Without Claude, plain word rules sort the messages and everything waits for the seller.

## Video Editing

Upload a video recorded on a phone or camera — from a few seconds up to 4 hours. **Claude edits it by itself, with no work from you**: as soon as the upload is done it listens to the whole video, then makes the finished version — long pauses between sentences shortened to a natural breath (0.4 s between sentences, 0.18 s inside a sentence), um and uh removed, words and sentences said twice and false starts removed (the better, complete take stays), coughs and noises removed, the sound cleaned. Watch it on the page and download the MP4. You can still ask for changes in your own words or change it yourself, but you never have to.

- **How it finds what to cut**: the speech-to-text gives every word with its time; repeated words and sentences (up to 14 words, also when the first take stops in the middle of a word) and filler words are cut by rule; voice between two words that the speech-to-text did not write down (Whisper leaves most ums out) is cut too; Claude then reads the whole transcript like an editor and cuts restarted sentences, false starts and asides such as “wait, let me start again”.
- **A professional outside editor, with your own account (Connections → Video editor)**: connect **Auphonic** and/or **Descript** with an API key; the automatic edit then goes there and the finished video comes back to Video Editing to watch and download. Claude still decides what is removed (sentences said twice, false starts, long pauses between sentences) and sends that cut list along.
  - **Auphonic** ([auphonic.com](https://auphonic.com), free for 2 hours a month; free productions get a short Auphonic jingle; 1080p video cutting is in the free plan) works in **every language, Persian, Dari and Pashto included**, because it listens to the sound itself: it applies Claude's cuts and also cuts “um/uh” sounds and coughs, removes background noise (12 dB), evens out the voice and sets the loudness to −16 LUFS. Key: Auphonic → Account settings → API keys.
  - **Descript** ([descript.com](https://www.descript.com)) edits with its AI editor, Underlord, which understands only languages written in the Latin alphabet (English, Spanish, French, …), so Social Desk sends it only those videos; Persian and Pashto videos go to Auphonic or are edited here. Editing uses your Descript media minutes and AI credits; the result is downloaded from Descript's publish link. Token: Descript → Settings → API tokens.
  - Subtitles, a new shape, speed, a title, fades or music are made here (they need the exact times of the cuts). If the outside editor fails or the account is out of hours, the version is edited here and the note says why. Keys are stored encrypted with `SD_SECRET_KEY`. CapCut and Premiere Pro have no API that a program can drive, so they cannot be connected.
- **Speech-to-text in one command**: `npm run speech:setup` builds [whisper.cpp](https://github.com/ggml-org/whisper.cpp) and downloads the Whisper “small” model (good for Persian, Dari, Pashto, Arabic and English) into `./speech`. Social Desk finds it by itself — no setting. Use `npm run speech:setup -- base` for a smaller server or `-- large-v3-turbo` for the best quality. Without speech-to-text the automatic edit can only shorten pauses and clean the sound. Whisper finds the spoken language by itself; if your videos are always in one language, set `SD_STT_LANG` (for example `fa` for Persian/Dari, `ps` for Pashto, `en`) so a short clip is never taken for another language. `npm test` also runs a real-speech check (a sentence said twice, an um, long pauses) when speech-to-text is set up and `espeak-ng` is installed.

- **Upload**: the browser sends the file in 32 MB pieces, retrying a piece up to three times, so long videos survive a weak connection. The original is kept unchanged on the server; every version is made again from it, so later rounds lose no quality.
- **What Claude can do** (the instruction becomes an exact edit plan; without Claude, simple word rules in English and Persian/Dari read the instruction):
  - remove empty pauses and silences (a short natural breath stays);
  - remove ums and uhs, and words or sentences said twice (the first one goes) — these need the words of the video (speech-to-text below);
  - clean background noise: “light” for hum, fans and traffic; “strong” also cuts very low and very high noise such as horns and wind more firmly. Laughter, horns or music that the speech-to-text marks in brackets (`[laughter]`, `(horn honking)`) can be cut out. A noise that sounds at the same moment as the voice can be made quieter, not taken out completely;
  - cut or make silent any part you name by time (“cut 12:30 to 12:45”, “at 30:10 there is a horn, make it silent”) or by what is said;
  - subtitles in the spoken language, or translated by Claude into another language (English, Persian, Dari, Pashto, Arabic, French …): as a track that can be switched on and off, or drawn into the picture; each language is also downloadable as `.srt`.
- **Before and after**: each version shows the old length and the new one (“2:03:10 → 1:12:40, 50:30 shorter”) and how much each kind of cut removed. **⏱ Add the time of the video** writes where the player is, for changes like “at this second …”. A new change starts from the version you choose; times are on that version.
- **Editor tools on every version** (like CapCut or Premiere, no words needed):
  - **✂ Timeline**: play the version, press *Set start here* and *Set end here*, then *Cut out this part*, *Make this part silent* or *Keep only this part* (trim).
  - **📝 Edit by the text**: the version's sentences with their times; click a time to hear it, tick the sentences to remove and press *Remove the ticked lines*.
  - **🎨 Finish**: picture shape (vertical 9:16 for Reels/TikTok/Shorts, square 1:1, wide 16:9 — cut from the middle), speed (×1.1 to ×2, voice pitch kept), a title for the first 3 seconds, fade in and out, even sound level (EBU R128, −16 LUFS) and background music that loops and gets quieter whenever someone speaks. Claude also understands these in words (“make it vertical for TikTok and a bit faster”). Each new version keeps the finishing of the one it starts from.
  - **⬇ Download to your computer** on every version, plus each subtitle language as `.srt`.
- **Words from a subtitle file**: without speech-to-text, upload the video's `.srt` / `.vtt` (CapCut, YouTube Studio and Premiere export one free) under *Words of the video*. Then repeated sentences, ums, subtitles and editing by text work too. A sentence said twice is found even when the file has only line times, not word times.
- **Speech-to-text** stays on your server: install [whisper.cpp](https://github.com/ggml-org/whisper.cpp), download a model and set `SD_STT_CMD` (table above). Without it, pauses, noise clean-up and cuts by time work; the page says plainly what needs the words.
- **Speed**: one job runs at a time. On a 4-core server a 10-minute 720p video with 100 cuts is made in about 70 seconds with the `ultrafast` preset; the default `veryfast` gives smaller files and takes about twice as long. Speech-to-text of a long video can take as long as the video itself, depending on the model and the server. If the server restarts during a job, the page says so and the job is started again with one press.
- **Privacy**: the video stays on your server. Only the transcript text and your instruction go to Claude (when `ANTHROPIC_API_KEY` is set). Viewers can watch and download; owners, admins and managers can upload, edit and delete.

## Team Work Center

- **Quick Assign:** type or say one sentence, e.g. "Sara: call Atlas Travel about the invoice by Friday, urgent" or in Dari "Omid باید پرده‌ها را تا پنجشنبه نصب کند فوری". Social Desk fills in the person, task, due date and priority; nothing is saved until *Assign task*.
- **Who can do what:** owners, admins and managers assign work to anyone and edit any task. Staff see everything, create tasks for themselves, move their own tasks (To do, Doing, Blocked, Done) and comment. Viewers read only.
- **Board:** filter by person or *My tasks*; late tasks are marked. Finished tasks stay on the board for 30 days and are counted in the Home reports.

## Email Desk

- **Connect:** an owner or admin opens *Connections* and connects as many Gmail mailboxes as they want (Personal, Office 1, Office 2…). Each shows separately in Email Desk.
- **Google setup (server owner, once):** in Google Cloud create an OAuth client (*Web application*), enable the Gmail API, add the redirect URI `<SD_BASE_URL>/oauth/google/callback`, and the scope `gmail.modify`. Until Google verifies the app, add each customer's address as a test user.
- **Daily sorting:** after 7:00 in the company time zone (and with *Sort inbox now*), new inbox mail is put into *Very urgent*, *Less urgent* and *Info & marketing*. Urgent and less-urgent mail gets a reply draft; info mail gets a short summary. Sorting rules are local and explainable.
- **Smart Finder:** type or say (browser speech recognition, English or Dari) a name, period or words; it becomes a Gmail search, and each result opens the email in Gmail.
- **Delete from the Finder:** start with "delete" (or Dari حذف / پاک), e.g. "delete all emails from Design Tool". Matching emails are listed with tick boxes; after *Delete* and a confirmation they move to Gmail Trash, where Gmail keeps them for 30 days. Owners, admins and managers only; each delete is in the activity log.
- **Write with AI:** say or type who and what, e.g. "email sara at example dot com, thank her and ask for the contract by Friday". The spoken address becomes sara@example.com; Social Desk never invents an address.
- **Approval:** nothing is sent automatically. An owner, admin or manager presses *Send* and confirms; staff can prepare replies and save them to Gmail drafts. Every send is in the activity log.
- **Privacy:** tokens are encrypted at rest; disconnecting revokes Google access and deletes the sorted list. With `ANTHROPIC_API_KEY` set, the text of emails being drafted is sent to Anthropic.

## Selling to a customer (seller steps)

1. Deploy one instance. A small VPS, Render or Fly.io works. Put it behind HTTPS, set `SD_SECURE_COOKIES=1` and `SD_BASE_URL`, and mount `SD_DB_FILE` on a persistent disk.
2. Run `node cli.mjs activation --email <customer> --workspace "<their business>"`. Send them the link yourself.
3. The customer activates the link, adds their company details and logo, and invites their staff from **Settings**.
4. To pause access, run `node cli.mjs licence --email <customer> --status suspended [--expires YYYY-MM-DD]`. The data is kept, and the owner can still export it. Use `--status active` to restore access.
5. Want a separate copy per customer instead? Deploy a fresh instance with its own database. Never copy another customer's database.

## Operations

- **Health check:** `GET /healthz`.
- **Backup:** run `sqlite3 "$SD_DB_FILE" ".backup backup-$(date +%F).db"` daily. Keep copies off the server. Test a restore by pointing `SD_DB_FILE` at a copy.
- **Rollback:** stop the app, restore the last backup, and deploy the previous git tag. The schema is created with `IF NOT EXISTS`, and `schema_version` records the version.
- **Logs:** only unexpected errors are printed. Passwords, tokens and PDFs are never logged.

## Independent-account checklist (before the first sale)

- [ ] On a staging deploy, activate with an email you do not use for the seller account.
- [ ] Create a quote on a Mac browser. Sign out. Open the same quote on an iPhone browser.
- [ ] Issue an invoice and open the PDF on both devices. Check that the logo, totals and number are correct.
- [ ] Add a second company and confirm that its numbering starts at 0001.
- [ ] Invite a viewer. Check that they can read but not edit, and cannot open the other company's links.
- [ ] Revoke an unused invitation and confirm the link stops working.
- [ ] Suspend the licence and confirm the app is blocked while export still works. Then reactivate.
- [ ] Back up the database, restore the copy and confirm the records are all there.

## Security notes

- Data is kept per company on the server. Each server query is checked against the user's company membership. A record from another company returns 404.
- Passwords are hashed with scrypt. Sessions last 12 hours and use HttpOnly + SameSite=Strict cookies. Every change needs a CSRF token. After 5 failed sign-ins, the account is locked for 5 minutes.
- Nothing is sent or published by this phase. Invitation links are displayed for you to share yourself.
- This phase does not claim legal e-signing, payment collection, tax advice or Canadian data residency.
