# Publishing lessons

Rules learned while running the Draft2Digital and KDP flows. Keep this list
current when a store changes a page or a run exposes a gap. The store code
lives in `python/bookpipe/stores/` and the selectors live in
`stores/selectors.json`.

## How to run a store fill

- Run `bookpipe fill <config> --platform d2d --all` (or `--platform all`).
  `bookpipe` drives the separate debug Chrome through Playwright. Never use
  desktop/computer-use tools to click store pages. The script creates a new
  D2D ebook, starts the print book and fills every step by itself.
- The selector file groups selectors under `"kdp"` and `"d2d"`. `fill.py`
  passes only the chosen platform map to that platform's driver. Before this
  fix, the whole file was passed to the D2D driver, so every D2D selector
  looked up at top level returned `None` and the create form could not start.
  A custom flat selector file still works as a fallback.
- Test a store change with `bookpipe fill <config> --dry-run --force`, then
  run the same command without `--dry-run`. Finished D2D editions are kept in
  `.publish-state.json` and skipped unless `--force` is given.
- Never click the final Publish, Release or Submit button. The flow stops at
  the review page and prints a screenshot path.

## Project file and login

- Put `bookpipe.project.json` at the project root, like the sibling
  Levenssaga project does. The project root anchors `.publish-profile/`, so
  all books in the project share one logged-in store browser profile.
- Without a project file, each book config folder becomes its own project
  root. Every book then gets its own `.publish-profile/` and asks for a login
  again. Add `.publish-profile/` to `.gitignore`; never commit browser
  profiles or cookies.
- Login expires after some days. `bookpipe fill` waits up to
  `--login-timeout` seconds and saves store cookies for 30 days with
  `login.save()` after the login. Cookies are extended on every run. Do not
  start a second script to save the login.
- Adding a project file moves the shared profile to that folder. Move the old
  `.publish-profile/` from the previous root (for example the last book folder)
  to the new project root, so the existing store login stays in use.

## Draft2Digital: new book flow

- The bookshelf button is **ADD NEW BOOK**. It opens `/book/m/new`, where
  `#ebook-link` starts an ebook draft at `/book/m/<id>/ebook` and `#print-link`
  starts a print book from the dashboard. `bookpipe` creates these by itself.
- The create page `/book/m/<id>/ebook` uses custom controls, not native
  inputs. `handle_d2d_create` must fill all of them before clicking
  `button#start-ebook-button` (**START EBOOK**):
  - cover art tile `#front-cover-upload-1` ("I have front cover art") and
    upload the cover image;
  - audience tile `#target-audience-age-0` (general audience);
  - age range combobox `#age-range` from `store.readingAge`; D2D options are
    `0-2`, `3-5`, `6-8`, `9-12`, `13 and Up` (`min: 9` maps to `9-12`);
  - language combobox `#language` (label, e.g. `English`);
  - series combobox `#series`, then volume `#volumeNumber` (disabled until a
    series is chosen);
  - prioritized search terms: type each term into `#searchTerms` and press
    Enter, or the term stays in the box and is lost;
  - BISAC subjects: tick each mapped code and check it back; D2D accepts up
    to five.
- After **START EBOOK** the ebook flow is `/book/e/<id>` details, `/layout`,
  `/preview`, then `/publish`. The pipeline fills details, uploads the EPUB
  and cover, ticks the preview approval, sets the ebook price and ticks every
  enabled store on the publish review page.
- The paperback flow starts from the book dashboard: open Print Book, click
  **Start Your Print Book**, then details (upload interior PDF), cover (upload
  the D2D wraparound), price, and approve. It shares the same metadata as the
  ebook.

## Draft2Digital: updating an existing draft

- `bookpipe fill <config> --platform d2d --force` updates existing drafts in
  place. `--force` is required because finished editions are recorded in
  `.publish-state.json` and skipped otherwise.
- Existing drafts always resume at their first editable page. The ebook opens
  at `/book/e/<id>` details; the print book opens at `/book/p/<id>/details`.
  `choose_edition` does not stop on the last page the previous run reached.
- The dashboard Print Book tab is `div#tab-print`; clicking it opens
  `#print` with step links such as `/book/p/<id>/details`. Its print id is read
  from those links, so no print id needs to be stored in the config.
- A forced run updates the shared metadata dialog (series, volume, search
  terms, BISACs), the description and release date on both details pages, the
  print interior PDF on details, the wraparound on cover, the print price and
  rights, and the ebook price and store checkboxes on the final review page.
  It still stops before the final Publish, Release or Submit button.
- Old search terms are removed before new ones are added. List previous terms
  in `stores.d2d.oldSearchTerms` in `bookpipe.project.json`.
- `verify_d2d_wrap` can return after D2D auto-advances from `/cover` to
  `/price`. `run_flow` checks whether the URL changed after an upload and
  continues on the new step, so it never clicks Save and Continue on the price
  page before filling the price.
- When the page count changes, the interior PDF and the wraparound have a new
  size. Rebuild the bundle first so `check_d2d_wrap` sees the matching wrap and
  the print details step uploads the new interior.

## Draft2Digital: field and page rules

- **The description is CKEditor.** Setting `innerHTML` alone does not update
  the editor model. Focus the editor, press Ctrl+A, then send a paste event
  with `DataTransfer` `text/html` (`web.PASTE_EDITOR`).
- **The release date input has no id or name.** On the ebook details and
  print details pages it is a text input with placeholder `YYYY-MM-DD`.
  The `release_date` selectors include `input[placeholder='YYYY-MM-DD']`.
- **The print cover page has its own locked cover-description editors.**
  Do not run the generic description fill on `/cover`; it can touch the
  print-cover description instead of the book description.
- **Print price page uses custom controls.** The rights choices are
  `div[role=radio]` elements (`#rights-confirm-radio-0` is "I am the original
  creator of this content") and the two acknowledgements are custom
  checkboxes `#publish_approved` and `#change_limit_approved`. They render
  after load and must be checked for real, not just clicked blindly. The save
  request sends `"content_rights": "ORIGINAL"` together with those two flags.
  D2D does not show the saved radio state again when the draft is reopened;
  verify the selection before the save.
- **Paper is Cream and the wrap upload locks it.** D2D selects Cream by
  default on print details. After the custom wraparound is uploaded, D2D does
  not allow changing paper. Do not go back to change paper. `check_d2d_wrap`
  and `verify_d2d_wrap` reject a wrap with the wrong size or paper.
- **The wraparound check can auto-advance.** After D2D confirms "Currently
  using your uploaded print wrap around cover", it may move from `/cover` to
  `/price` by itself. Accept that when the URL left `/cover`; still fail on
  any size warning.
- **Tick every enabled store on the ebook publish step.** The page has
  Digital Stores, Subscription Services, Kobo Plus territories and Library
  Services. Tick each enabled leaf checkbox and read them all back; leave
  disabled ones off. Do not click a half-on group header.
- **Shared metadata covers both formats.** BISAC subjects, series, volume
  number, cover and search terms live in "Edit shared metadata and cover" /
  **EDIT SHARED METADATA** and apply to the ebook and print book together.
  The only Submit the pipeline clicks is inside that dialog. It never edits a
  published book (`0 change tokens`).
- **BISAC subjects are checked back.** D2D maps categories from `publish.json`
  through `stores.categoryPaths.d2d`, up to five unique codes. Check each
  wanted code after ticking. Unknown categories are ignored; keep the config
  category list mapped if all subjects matter.
- **D2D limits new titles per day.** `/book/m/new` can show "You've reached
  that limit for today" with a reset time in Central Time. `d2d_limit` stops
  with that message. Wait until the reset time and run the same command;
  finished editions are skipped.
- **Save buttons.** Continue buttons are `button.save-and-continue` and
  `button#submit-and-rights-confirmation`. The only allowed Submit is inside
  "Edit Book Metadata". Final Publish/Release/Submit buttons are always
  stopped by `guards.py`.
- **Some final-page state is client-side only.** On the ebook `/publish` step,
  the typed `#id_bookprice` value is not saved by D2D until Submit; a reload
  shows the price field empty, and a few enabled store toggles can load off.
  On print `/approve`, the proof approval and distribution switches also reset
    on reload. `run_flow` sets them in the open tab and stops there. The fill loop
  skips open D2D final review tabs, so every edition keeps its own tab with its
  price, store toggles and approvals in place. Leave these tabs open for the
  user and never click Submit yourself.

## Amazon KDP

- One bookshelf entry per book and language: ebook, paperback and hardcover
  are added inside one entry, never with "Create a new title". A draft with an
  ISBN cannot be deleted, so never make test drafts.
- Do not pass `--create` unless the title is genuinely new and the config sets
  `publish.kdp.allowCreateNew` or the user asked for it.
