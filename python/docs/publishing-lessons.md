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
- Age range combobox `#age-range` from `store.readingAge`. D2D options are `0-2`, `3-5`, `6-8`, `9-12` and `13 and Up`. `min: 9` maps to `9-12`.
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
