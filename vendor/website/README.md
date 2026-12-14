# Website Content Management

Open **Social Desk → 7. Website Content Management**. Make an article, announcement or company update for a named section on an authorised website. Paste finished copy without asking for a rewrite, type a brief, or dictate the content and destination using your host's voice input. Typed commands and their spoken transcripts follow the same rules.

A company can map several exact sections such as Education, Food, Entertainment, News and Information on one site, or configure separate sites. Resolve the site first, then the section. Add optional `aliases` in each section of the trusted executor configuration, e.g. `"education":{"category_id":21,"direct_publish":false,"aliases":["Education","آموزش"]}`. The executor matches the canonical key or an exact normalised alias; unknown or duplicate names stop before upload. Only the canonical key is sent to the publisher, and the site's actual permission or collection map remains unchanged.

> For Cedar Training’s Education section, write a short Canadian English announcement about the March 3 registration opening, create an illustrative header image and save it as a draft. Do not publish.

> Publish a Food update on Cedar Kitchen's website about this week's verified hours, using my attached photo and short alt text.

The first prompt defaults to a draft. The second is sufficient by itself only when the authenticated customer has a verified connection and the site owner has explicitly enabled direct publishing for that section. An unconnected ChatGPT session can prepare the article and image but cannot upload or publish them. Do not substitute a generic Wordpress login or Buffer.

## Website Inbox

[Open the WordPress pilot setup guide](inbox.md) for the local Connect Website button, lists of previous articles by section, and safe editing. No website is connected by installing the ChatGPT plugin alone. Existing Wix Blog and custom CMS creation paths are not affected; inbox listing and editing are currently WordPress-only.

## Connect Website

The visitor-facing workflow is the same for any connected site. Before a customer can publish, an authenticated administrator provisions **one** of these routes for that site and chooses which sections can publish directly. The operator configures one trusted execution profile per customer/site; the installed ChatGPT skill by itself isn't a hosted connector, sign-in screen or credential store.

- **WordPress:** use the existing WordPress bridge below.
- **Wix Blog:** use the Wix route below for existing Wix Blog categories with the Wix Blog app installed. Wix CMS collections are not Blog categories; use a dedicated custom bridge for them.
- **Custom Website:** use the [CMS bridge contract](custom-bridge.md) when the owner controls a server-side endpoint and publisher. A public homepage, static site with no connected publishing backend, or admin password alone is not an integration. Use draft/export until there is a compatible connection.

## Wix Blog pilot

Have the owner configure their approved Wix site ID, author member ID and category IDs. Use a separately scoped Wix key in the trusted executor's secret store with the required Blog read/manage and, only if used, site media permissions. Wix API access is not natively restricted by blog category: the protected site-specific executor enforces the allowed categories and must retain control of the credential. If tighter separation is needed, use an owner-hosted restricted custom bridge instead. Do not ask customers to provide passwords or keys in chat.

Set `SOCIAL_DESK_WEB_PROVIDER=wix-blog`, `SOCIAL_DESK_WEB_SITE` (the actual canonical public HTTPS website/base path), `SOCIAL_DESK_WEB_SITE_ID`, `SOCIAL_DESK_WIX_MEMBER_ID`, `SOCIAL_DESK_WIX_KEY`, `SOCIAL_DESK_WIX_LEDGER_DIR` (existing durable private writable directory), and `SOCIAL_DESK_WEB_SECTIONS` (JSON, e.g. `{"education":{"category_id":"<existing-Wix-category-UUID>","direct_publish":false}}`). Use the same `node publish.mjs article.json [--image header.png]` entry point. The runner creates a draft first and checks its category and optional cover. If a requested cover is not ready, it does not publish. Site administrators should verify the post appears in the expected category view, test draft behavior, then explicitly enable direct publish for that category. Run `--publish` only on the user's express instruction. The Wix runner holds uncertain operations for dashboard review rather than creating duplicates. Keep and reuse the operation ID; do not change the ID to bypass an uncertain write.

References: [Wix draft](https://dev.wix.com/docs/api-reference/business-solutions/blog/draft-posts/create-draft-post), [publish](https://dev.wix.com/docs/api-reference/business-solutions/blog/draft-posts/publish-draft-post), [readback](https://dev.wix.com/docs/api-reference/business-solutions/blog/posts-stats/get-post), [media upload](https://dev.wix.com/docs/api-reference/assets/media/media-manager/files/upload-api).

## WordPress pilot (operator setup)

This is an opt-in bridge for single-site WordPress installations that allow custom plugins, use HTTPS, support Application Passwords, and have working native image processing and the required category archives. Education, Food and News are configured existing **WordPress post categories**, not arbitrary pages, blocks or custom collections. Start in staging. This route applies only to WordPress. No live customer connection is bundled.

1. A site administrator installs `social-desk-website-bridge.php` as a plugin and keeps `social-desk-inbox.php` beside it in the same plugin directory. Create a dedicated **Subscriber** for this integration; do not grant this user publishing, media, editing or administration privileges. Create a fresh revocable WordPress Application Password for this service identity. Record its UUID (metadata, not the secret). See [WordPress Application Passwords](https://developer.wordpress.org/advanced-administration/security/application-passwords/).
2. Configure the user's numeric ID, the exact Application Password UUID, and the allowed categories in the server's `wp-config.php`, before WordPress loads. The following are staging placeholders:

   ```php
   define('SOCIAL_DESK_USER_ID', 12);
   define('SOCIAL_DESK_APP_PASSWORD_UUID', 'replace-with-actual-application-password-uuid');
   define('SOCIAL_DESK_SECTIONS', [
       'education' => ['category_id' => 21, 'direct_publish' => false],
       'food' => ['category_id' => 33, 'direct_publish' => false],
   ]);
   ```

3. Configure the trusted executor with `SOCIAL_DESK_WP_SITE` (canonical site base HTTPS URL, no /wp-admin), `SOCIAL_DESK_WP_USER`, `SOCIAL_DESK_WP_APP_PASSWORD` (secret store only), and `SOCIAL_DESK_WP_SECTIONS` (matching category mapping as JSON). Treat these as fixed operator settings for one site, not prompt fields. Do not embed credentials in the package or expose the CLI as a public multi-tenant endpoint. A managed deployment must authenticate each customer and bind access to their site and section configuration separately.
4. Generate or select the image in the publishing session first and export it as a local PNG or JPEG with alt text, or omit it if optional. Supply a JSON file with `section`, `title`, `body` (plain text), optional `alt` and boolean `imageRequired`. Run:

   ```sh
   node publish.mjs article.json --image header.png
   ```

   Confirm that WordPress shows a draft, the correct category and featured image. Draft posts are not public; assume uploaded media files may still be reachable by URL. Never upload confidential media; use a private staging site when reviewing it.

5. Only after staging tests, explicitly enable direct publishing on both sides for the sections the owner chooses. An authenticated user who expressly asks to publish can then trigger the same workflow with `--publish`, with no second confirmation. A successful run confirms status, category and image and checks the public same-site URL without using the publishing credential. It does not verify the site's theme displays the article on the category archive; check this during staging.
6. Save the operation ID printed *before* sending. For ambiguous outcomes do not make a new operation ID or recreate the post. Retry with the identical JSON/image/mode and `--operation-id UUID`, or check WordPress as owner. Failed partially executed requests remain held for review and can leave a draft or uploaded media; inspect those before any manual cleanup. Keep operation records and back up the site.

Only new posts can be created by the bridge. Menu/layout editing, existing content edits, deleting content, media fetched from links, user management, and arbitrary settings are outside its scope. The owner can disable direct publish, revoke the application password, or deactivate the bridge. After verified publication, use its URL for optional channel drafts; external posting still uses the existing Buffer workflow and permissions. Track review/expiry in the customer's chosen calendar or tracker only when connected and approved. A social channel scheduler or hosted website audit dashboard is not included.

Run `node --test publish.test.mjs` for client-side tests with fake WordPress responses. These do not replace the staging acceptance tests of app-password auth, cross-section rejection, draft visibility, media and public links.
