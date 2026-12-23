# Publishing lessons

Rules learned while running the Draft2Digital and KDP flows. Keep this list current when a store changes a page or a run exposes a gap.

The store code lives in `python/bookpipe/stores/`. Selectors live in `stores/selectors.json`.

## How to run a store fill

- Run `bookpipe fill <config> --platform d2d --all` or `--platform all`.
- `bookpipe` drives the separate debug Chrome through Playwright. Never use desktop or computer-use tools to click store pages.
- The script creates a new D2D ebook, starts the print book and fills every step by itself.
- The selector file groups selectors under `"kdp"` and `"d2d"`. `fill.py` passes only the chosen platform map to that platform's driver.
- A custom flat selector file still works as a fallback.
- Test a store change with `bookpipe fill <config> --dry-run --force`, then run the same command without `--dry-run`.
- Finished D2D editions are kept in `.publish-state.json` and skipped unless `--force` is given.
- Never click the final Publish, Release or Submit button. The flow stops at the review page and prints a screenshot path.

## Project file and login

- Put `bookpipe.project.json` at the project root. The project root anchors `.publish-profile/`, so all books in the project share one logged-in store browser profile.
- Without a project file, each book config folder becomes its own project root. Every book then gets its own `.publish-profile/` and asks for a login again.
- Add `.publish-profile/` to `.gitignore`. Never commit browser profiles or cookies.
- Login expires after some days. `bookpipe fill` waits up to `--login-timeout` seconds and saves store cookies for 30 days with `login.save()` after the login.
- Cookies are extended on every run. Do not start a second script to save the login.
- Adding a project file moves the shared profile to that folder. Move the old `.publish-profile/` from the previous root (for example the last book folder) to the new project root. Then the existing store login stays in use.

## Draft2Digital: new book flow

- The bookshelf button is **ADD NEW BOOK**. It opens `/book/m/new`.
- `#ebook-link` starts an ebook draft at `/book/m/<id>/ebook`. `#print-link` starts a print book from the dashboard.
- `bookpipe` creates these by itself.
- The create page `/book/m/<id>/ebook` uses custom controls, not native inputs. `handle_d2d_create` must fill all of them before clicking `button#start-ebook-button` (**START EBOOK**).
- Cover art tile: click `#front-cover-upload-1` ("I have front cover art"). Then upload the cover image.
- Audience tile: `#target-audience-age-0` for a general audience.
- Language combobox `#language` with a label such as `English`.
- Series combobox `#series`, then volume `#volumeNumber`. Volume stays disabled until a series is chosen.
- Prioritized search terms: type each term into `#searchTerms` and press Enter. Otherwise the term stays in the box and is lost.
- BISAC subjects: tick each mapped code and check it back. D2D accepts up to five.
- Age range combobox `#age-range` from `store.readingAge`. D2D options are `0-2`, `3-5`, `6-8`, `9-12` and `13 and Up`. With both ends set, the band closest to the midpoint wins (`9-12` and a wider KDP range such as `8-17` both map to `9-12`); with a minimum only, the first band that reaches it wins.
- The age range can render only after BISAC subjects are chosen. Fill it last and wait up to about five seconds for it to become visible. If it stays absent, continue without an age range.
- A create form can resume after a partial run. `handle_d2d_create` checks the cover file name (`#upload-front-cover-fileName`) or selected cover radio, the audience radio, and the displayed language and series before it clicks or chooses again.
- Volume, search terms and BISAC selection are safe to repeat.
- After **START EBOOK** is clicked, `run_flow` checks whether the URL changed or the button disappeared.
- If the form stays open, `run_flow` reads visible alerts, error elements and short body lines with words such as required, invalid, must, please or cannot. It stops with that D2D validation text.
- The bookshelf can return a server error or time out. `_go_to_books` retries three times with a short backoff on connection errors, HTTP 5xx and "Bad Gateway". Then it waits for `a.viewbook-link` entries or the create button before searching. A persistent failure raises a D2D server error message.
- After **START EBOOK**, the ebook flow is `/book/e/<id>` details, `/layout`, `/preview`, then `/publish`.
- The pipeline fills details and uploads the EPUB and cover. It ticks the preview approval. On the publish review page it sets the ebook price and ticks every enabled store.
- The paperback flow starts from the book dashboard. Open Print Book and click **Start Your Print Book**. Then fill details (upload interior PDF), cover (upload the D2D wraparound), price and approve. It shares the same metadata as the ebook.

## Draft2Digital: updating an existing draft

- `bookpipe fill <config> --platform d2d --force` updates existing drafts in place.
- `--force` is required because finished editions are recorded in `.publish-state.json` and skipped otherwise.
- Existing drafts always resume at their first editable page. The ebook opens at `/book/e/<id>` details. The print book opens at `/book/p/<id>/details`.
- `choose_edition` does not stop on the last page the previous run reached.
- The dashboard Print Book tab is `div#tab-print`. Clicking it opens `#print` with step links such as `/book/p/<id>/details`. Its print id is read from those links, so no print id needs to be stored in the config.
- A forced run updates several things:
  - The shared metadata dialog (series, volume, search terms, BISACs).
  - The description and release date on both details pages.
  - The print interior PDF on details.
  - The wraparound on cover.
  - The print price and rights.
  - The ebook price and store checkboxes on the final review page.
- It still stops before the final Publish, Release or Submit button.
- Old search terms are removed before new ones are added. List previous terms in `stores.d2d.oldSearchTerms` in `bookpipe.project.json`.
- `verify_d2d_wrap` can return after D2D auto-advances from `/cover` to `/price`. `run_flow` checks whether the URL changed after an upload and continues on the new step. So it never clicks Save and Continue on the price page before filling the price.
- When the page count changes, the interior PDF and the wraparound have a new size. Rebuild the bundle first so `check_d2d_wrap` sees the matching wrap and the print details step uploads the new interior.

## Draft2Digital: field and page rules

- **The description is CKEditor.** Setting `innerHTML` alone does not update the editor model. Focus the editor, press Ctrl+A, then send a paste event with `DataTransfer` `text/html` (`web.PASTE_EDITOR`).
- **The release date input has no id or name.** On the ebook details and print details pages it is a text input with placeholder `YYYY-MM-DD`. The `release_date` selectors include `input[placeholder='YYYY-MM-DD']`.
- **The print cover page has its own locked cover-description editors.** Do not run the generic description fill on `/cover`. It can touch the print-cover description instead of the book description.
- **The print price page uses custom controls.**
  - The rights choices are `div[role=radio]` elements. `#rights-confirm-radio-0` means "I am the original creator of this content".
  - The two acknowledgements are custom checkboxes `#publish_approved` and `#change_limit_approved`. They render after load. Check them for real, not with a blind click.
  - The save request sends `"content_rights": "ORIGINAL"` with those two flags.
  - D2D does not show the saved radio state again when the draft is reopened. Verify the selection before saving.
- **Paper is Cream and the wrap upload locks it.** D2D selects Cream by default on print details. After the custom wraparound is uploaded, D2D does not allow changing paper. Do not go back to change paper. `check_d2d_wrap` and `verify_d2d_wrap` reject a wrap with the wrong size or paper.
- **The wraparound check can auto-advance.** After D2D confirms "Currently using your uploaded print wrap around cover", it may move from `/cover` to `/price` by itself. Accept that when the URL left `/cover`. Still fail on any size warning.
- **Tick every enabled store on the ebook publish step.** The page has these groups: Digital Stores, Subscription Services, Kobo Plus territories and Library Services.
  - Tick each enabled leaf checkbox and read it back.
  - Leave disabled ones off. Do not click a half-on group header.
- **Shared metadata covers both formats.**
  - BISAC subjects, series, volume number, cover and search terms live in "Edit shared metadata and cover" or **EDIT SHARED METADATA**.
  - They apply to the ebook and print book together.
  - The only Submit the pipeline clicks is inside that dialog. It never edits a published book (`0 change tokens`).
- **BISAC subjects are checked back.** D2D maps categories from `publish.json` through `stores.categoryPaths.d2d`, up to five unique codes. Check each wanted code after ticking. Unknown categories are ignored. Keep the config category list mapped if all subjects matter.
- **D2D limits new titles per day.** `/book/m/new` can show "You've reached that limit for today" with a reset time in Central Time. `d2d_limit` stops with that message. Wait until the reset time and run the same command. Finished editions are skipped.
- **Save buttons.** Continue buttons are `button.save-and-continue` and `button#submit-and-rights-confirmation`. The only allowed Submit is inside "Edit Book Metadata". `guards.py` always stops final Publish, Release or Submit buttons.
- **Some final-page state is client-side only.**
  - On the ebook `/publish` step, D2D does not save the typed `#id_bookprice` value until Submit. A reload shows the price field empty, and a few enabled store toggles can load off.
  - On print `/approve`, the proof approval and distribution switches also reset on reload.
  - `run_flow` sets them in the open tab and stops there. The fill loop skips open D2D final review tabs.
  - So every edition keeps its own tab with its price, store toggles and approvals in place. Leave these tabs open for the user. Never click Submit yourself.

## Amazon KDP

- One bookshelf entry per book and language. Ebook, paperback and hardcover are added inside one entry. Never use "Create a new title".
- A draft with an ISBN cannot be deleted. Never make test drafts.
- Do not pass `--create` unless the title is genuinely new and the config sets `publish.kdp.allowCreateNew` or the user asked for it.
- **Weekly limits (2026).** KDP allows 2 new titles per format each week (creation) and 2 first-time submissions per format each week, counting drafts saved earlier. Both are separate per format (eBook, paperback, hardcover) and reset on Sunday at 00:00 UTC. Editing an existing draft does not count; `+ Create Kindle eBook` / `+ Create paperback` / `+ Create hardcover` inside an entry creates a new title of that format and counts. KDP shows the limit popup ("Title creation limit reached … resets on Sunday at 12:00 AM UTC") when the new format is saved, not when the button is clicked. The driver watches for the popup while it waits after a save, prints it, closes it and stops the run at once (`WeeklyLimit`). When a format is at its creation limit, only an existing draft of that format can be used that week. The same 2-per-format limit applies when a title is submitted for the first time.
- **Take over an old draft: `--adopt [edition=]ID`.** `bookpipe fill <config> --platform kdp --adopt W7MY85SCN5G` stores the draft id in `.kdp-state.json` and fills that draft as this book. Everything is overwritten except what KDP locks (the ISBN). A bare id gets its format from the bookshelf. The first id picks the bookshelf entry; the other formats are added inside it with `+ Create Kindle eBook` / `+ Create paperback` / `+ Create hardcover`. Ids already stored in `.kdp-state.json` are skipped without a bookshelf check, so the same command can run again later. Only unfinished drafts are adopted; a live or submitted title stops the run, and every id is checked before any is stored.
- Per-edition settings go under `languages.<lang>.store.editions.<edition>`. Any store field works. Put a `kdp` or `d2d` block inside the edition when one store needs a different value:

```json
"editions": {
    "paperback": { "kdp": { "print": { "paper": "Groundwood" } } },
    "hardcover": { "print": { "paper": "White" } }
}
```

- KDP hardcover has no Groundwood paper. The flow uses white when hardcover paper is set to Groundwood.
- KDP runs long checks on EPUB and print files. Let the run wait; the upload and step helpers print progress and collect page errors.
- The KDP login is saved for 30 days in the shared `.publish-profile/`. If the run says the login is missing, sign in in the Chrome window it opened; the run continues by itself.
- **One print id, shared by paperback and hardcover.** The bookshelf entry holds the eBook id (`/title-setup/kindle/<id>/details`) and one print id (`/title-setup/<edition>/<id>/details`, then `/print-setup/<edition>/<id>/content` and `/pricing`). Both print formats use the same id; `.kdp-state.json` stores both under one listing key.
- **The format row opens the existing draft.** A bookshelf format row shows `Continue setup` while the draft is unfinished. The flow clicks it and never clicks `+ Create paperback` / `+ Create hardcover` a second time.
- **Series:** the eBook Details page holds the series picker; the print Details share the link. Pick the series, choose `Main content`, confirm, then `Done` on "Your series updates have been submitted". The first `Select series` click right after the dialog opens can be lost while the dialog renders; the driver waits and retries until the search box shows. The Bookshelf then shows `Book in <series>` with `Series status: In review`, which changes to `Live` after KDP processes it (up to 72 hours). After moving to the Series Manager (`/en_US/series/<id>`), the Details page shows the series as a widget (`Series Title`, `Edit series details`, `Remove from series`) and has no `Book number` row on drafts; reading order is edited in the Series Manager, which lists only live titles.
- **Categories dialog:** the modal counts every selector row, including stale rows left behind by `Remove`. `Remove` then adding again gets stuck at 3 rows (`Add another category` disabled). Save the empty list, reopen the dialog (one clean row), then add the placements. Only enabled, visible `.a-button-dropdown` elements are blank; the disabled `Select one` left after a 2-level placement must be ignored. List items read `Books › Children's Books › ...` (print) or `Kindle Books › Children's eBooks › ...` (eBook).
- **Category tree depth differs by form.** The eBook tree has 3 levels (category, subcategory, placement). The print tree has 4 (category, subcategory, sub-subcategory, placement), so a print path cannot be copied to the eBook table or the reverse. In `Children's eBooks`, `Interactive Adventure` (under Action & Adventure) and `Interactive Adventures` (under Activities, Crafts & Games) are gamebook / choose-your-own-adventure placements; for a funny adventure novel use `Action & Adventure > Humorous` (or `Science Fiction`). Real `Children's eBooks` leaves used by Wildebyte: `Computers & Technology > Entertainment & Games`, `Action & Adventure > Humorous`, `Action & Adventure > Fantasy & Magic`, `Action & Adventure > Science Fiction`, `Ages 9-12 > Science Fiction, Fantasy & Scary Stories`.
- **Print content:** `Get a free KDP ISBN` is the default, but the free ISBN is only assigned after clicking `Assign ISBN` and confirming the dialog. Ink/paper radios are `#ink-paper-BW_WHITE`, `#ink-paper-BW_CREAM`, `#ink-paper-BW_GROUNDWOOD`. Trim size is a custom dropdown (`div[id^='select--'][id$='--value']`). Cover upload only works after selecting `input[name='cover-choice'][value='UPLOAD']`. The barcode box stays unticked: KDP adds its own barcode to covers without one.
- **Set the trim size before uploading.** The print previewer compares the cover PDF with the selected trim. Uploading a 5.5 x 8.5 wrap while the form still says 6 x 9 gives ERROR `Your expected cover size is 12.766x9.250 but the submitted file size is 11.766x8.750`. Fix the trim and preview again.
- **Print previewer:** click `Launch Previewer`; KDP then opens `/print-preview/<id>` in the same tab and takes 30-60 s to check the files. Read its ERROR and WARNING lines. While any error exists, the visible `Approve` button is disabled (a hidden enabled twin is in the DOM, so check visibility and the `a-button-disabled` class). With no errors, click the visible enabled `Approve`. If the previewer errors, exit back to Content and stop.
- **Release date lives on the Details page, not Pricing.** The eBook has an accordion `Make my Kindle eBook available for Pre-order` / `I am ready to release my book now` (hidden fields `#data-preorder-enabled`, `#data-preorder-release-date`, visible datepicker `#data-preorder-release-date-input`). Print has `Schedule my book's release` / `Release my book for sale now` (`#data-print-book-future-release-enabled`, `#release-date-picker`, `#release-date-picker-input`). Both datepickers are readonly jQuery UI pickers writing `MM/DD/YYYY`; KDP print blocks dates less than about 6 days ahead. A release date that is today or in the past cannot be scheduled: the flow leaves `Release now` and prints a note. Future dates are picked in the calendar and the picked date is read back. KDP print offers at most 90 days ahead: a farther print date is set to the last day KDP offers (for example 2027-03-23 on 2026-12-23) and the log says so, so check the release date line. eBook pre-orders reach further ahead.
- **Expanded Distribution is on the paperback pricing page only.** The header box sits at the top right of the pricing table. It is a `role=checkbox` with `aria-label="Enroll all marketplaces in Expanded Distribution program"`; its visible label text is outside the `<label>`. One click ticks every marketplace box below it (`aria-label="Enroll in Expanded Distribution program for Amazon.com"`, `...Amazon.co.uk`; other rows say `not available in this marketplace`). Hardcover pricing has only the Amazon program boxes and the eBook pricing page has none. Find the box by `aria-label`, not by label text or the "not available in this marketplace" lines. Default: on for KDP paperbacks, off for hardcover/eBook; change it with `store.expandedDistribution` or `store.editions.<edition>.expandedDistribution`. Save as Draft keeps the ticks.
- **Reading age is on every format's Details page.** The eBook selects are `#data-reading-interest-age-start-input-native` and `#data-reading-interest-age-end-input-native`; print uses `#data-print-book-reading-interest-age-start-input-native` and `-end-input-native`. Minimum options run 0 (Baby) to 15; maximum options run 7 to 17. There is no 18+ option: 17 is the top. The print form refuses a reading age with only one end, so the driver fills print only when both `min` and `max` are set. KDP's help ties Children's categories to the bands 0-2, 3-5, 6-8 and 9-12, and Teen & Young Adult to 13-17. A test draft whose reading age was set to 7-17 (unsaved) still opened the category picker with both the Children's and Teen & YA trees, but check categories after publishing a range that crosses the bands.
- **Details answers come from `store.kdp`.** Publishing rights radio: eBook `input[name='data-is-public-domain']` (`false` own copyright, `true` public domain), print `input[name='data-print-book-is-public-domain']`. Adult content: eBook `data[is_adult_content]-radio`, print `data[print_book][is_adult_content]-radio`. Print Details also have `data[view][is_lcb]-check` (low-content book) and `data[print_book][large_print]-check` (large-print book). Defaults: own copyright, not adult, both print boxes unticked; `store.kdp` sets the answers for the whole book.
- **Accessibility Features is on the eBook Content page only.** One question: "Are your images accessible?" The radios are `input[name='data[accessibility][image_reading]']` with values `unknown` (KDP's default, "I don't know"), `not_readable` (none of the informative images include alternative text and/or extended description), `partially_readable` (some do) and `readable` (all informative images include alternative text and/or extended description). `store.kdp.accessibility.images` takes `unknown`, `none`, `some` or `all`. Leaving the key unset does not touch the KDP default. Wildebyte sets `all`.
- **AI-Generated Content has two UIs.** The Kindle eBook Content page uses the `.ditto-questionnaire` rows; after Yes it shows native selects `#generative-ai-questionnaire-text`, `#generative-ai-questionnaire-images` and `#generative-ai-questionnaire-translations`. Text and translation values are `NONE`, `PARTIAL_AND_MINIMAL`, `PARTIAL_AND_EXTENSIVE`, `ENTIRE_AND_MINIMAL`, `ENTIRE_AND_EXTENSIVE`; image values are `NONE`, `FEW_AND_MINIMAL`, `FEW_AND_EXTENSIVE`, `MANY_AND_MINIMAL`, `MANY_AND_EXTENSIVE`. No confirmation checkbox appears. The print Content page uses the newer React form: `input[name='has-ai-content']` radios (value `yes`/`no`) and, after Yes, three custom comboboxes inside `.generative-ai-questionnaire` (Texts, Images, Translations) that open a `role=option` list. `store.kdp.aiContent` answers No by default, or answers Yes with levels for `texts`, `images` and `translations`.
- **DRM, royalty and KDP Select come from `store.kdp` too.** DRM: `input[name='data[is_drm]-radio']` values `true` and `false`; when DRM is off, tick `#data-non-drm-download-consent`. Royalty: `input[name='data[digital][royalty_rate]-radio']` values `70_PERCENT` and `35_PERCENT`. KDP Select: `#data-is-select` is a hidden checkbox inside `label[for=data-is-select]`; some drafts disable it (the label shows "Why is this disabled?"). Defaults: DRM off, 70%, KDP Select off (a previous enrollment is unticked).
- **Hardcover content** runs a longer KDP check after upload; the flow waits for the `processing your file` / `converting your manuscript` phrases to clear (up to 30 min).
- **Do not edit the release-date picker by typing.** It is readonly; open it and click the month's day cell. Month titles use a non-breaking space, so normalize whitespace before comparing.
