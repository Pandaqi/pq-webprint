# Agent guide

Short rules for an agent that edits book configs or runs the pipeline.

## Do

1. Work from the project root and install the pipeline once with
   `python -m pip install -e "<path-to-pq-webprint>/python"`. The pipeline lives
   in the `pq-webprint` repository under `python/`, not in this project.
2. Check a config with `bookpipe validate <config>`, inspect the plan with
   `bookpipe plan <config>`, and test store work with
   `bookpipe fill <config> --dry-run`.
3. Keep public book data in the public config and store-only data in the store
   profile (`store/<id>.printconfig`). Move changed values into config, then
   run `bookpipe build <config>`.
4. Keep a `bookpipe.project.json` at the project root. It anchors the shared
   `.publish-profile/` browser login, so all books in the project share one
   store login instead of asking for a login per book folder.
5. Use `--dry-run` before any live fill. A live fill stops before every final
   Publish/Release/Submit button; a human clicks that button.
6. Use `--lang`, `--platform`, `--edition` to narrow a run. Use `--force` only
   to repeat an edition that is already at the review page. On Draft2Digital,
   `--force` reopens an existing draft at its details step and updates it in
   place; it does not make a second draft.
7. Report what you ran and what you did not test. Never claim a live store
   change unless it happened.

## Do not

- Do not use desktop or computer-use tools on store pages. `bookpipe fill`
  drives the store browser automatically through Playwright. For a new D2D
  title it opens the bookshelf, starts a new ebook, fills the create form
  (cover art, audience, age range, language, series, search terms, BISAC) and
  starts the print book by itself. If a live run stops, fix the selector or
  pipeline code and rerun the same command.
- Do not edit `manifest.json` or `publish.json` by hand. The build refuses an
  edited `publish.json` and names the changed paths; move them into config.
- Do not store credentials, cookies, browser profiles or `store/` secrets in
  a public config or Git.
- Do not try to turn off store guards. `bookpipe` never clicks Publish,
  Release or Submit, never edits a published D2D book (`0 change tokens`), and
  never makes a second KDP bookshelf entry for a book and language.
- Do not pass `--create` for KDP unless the title is genuinely new and the
  config sets `publish.kdp.allowCreateNew` or the human asked for it. A
  duplicate KDP title cannot be deleted.
- Do not put project or series names, art, store text or categories into
  `python/bookpipe/`. Put them in a plugin, theme or config.
- Do not run live store fills while only testing a change. Use `--dry-run`.

## Usual flow

```bash
bookpipe validate path/to/book.printconfig
bookpipe build    path/to/book.printconfig
bookpipe fill     path/to/book.printconfig --dry-run
bookpipe fill     path/to/book.printconfig --platform all
```

The same `.printconfig` also works with the TypeScript package
(`pq-webprint validate|plan|build|cover <config>`). Shared keys, hook selection
and the feature comparison are in `../docs/guide/config.md`; cover design and
sidecars (`.coverconfig`, `.wrapconfig`, `.storeconfig`) are in
`../docs/guide/covers.md`. Store page rules and the D2D create flow are in
`docs/publishing-lessons.md`.

If a store asks for a login, log in in the Chrome window that the tool opened.
The run waits up to `--login-timeout` seconds and continues by itself.

If a live run stops before all editions finish, fix the selector or pipeline
code and run the same command again. Do not try to finish the form by hand.
Finished D2D editions in `.publish-state.json` are skipped; KDP reopens its
existing drafts. A D2D config needs `store.readingAge` so the create form can
pick the age range, and a mapped `categoryPaths.d2d` table for BISAC subjects.
A description template uses `{{name}}` tokens; set each book's unique text in
`store.descriptionBlurb` and share the rest in the store profile.
