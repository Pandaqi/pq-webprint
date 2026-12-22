# Agent guide

Short rules for an agent that edits book configs or runs the pipeline.

## Do

1. Work from the project root. Install the pipeline once with `python -m pip install -e "<path-to-pq-webprint>/python"`. The pipeline lives in the `pq-webprint` repository under `python/`, not in this project.
2. Check a config with `bookpipe validate <config>`. Inspect the plan with `bookpipe plan <config>`. Test store work with `bookpipe fill <config> --dry-run`.
3. Keep public book data in the public config. Keep store-only data in the store profile (`store/<id>.printconfig`). Move changed values into config, then run `bookpipe build <config>`.
4. Keep a `bookpipe.project.json` at the project root. It anchors the shared `.publish-profile/` browser login, so all books in the project share one store login.
5. Use `--dry-run` before any live fill. A live fill stops before every final Publish, Release or Submit button. A human clicks that button.
6. Use `--lang`, `--platform` and `--edition` to narrow a run. Use `--force` only to repeat an edition that is already at the review page. On Draft2Digital, `--force` reopens an existing draft at its details step and updates it in place. It does not make a second draft.
7. Report what you ran and what you did not test. Never claim a live store change unless it happened.
8. Chapter decorations: use chapter frontmatter (`epitaph:`, `signoff:`) for one-off items. Use `content.epitaph` or `content.signoff` with `mode: "all"` for repeated patterns. Check the `bookpipe build` output for placement above or below the heading, image size and spacing.

## Do not

- Do not use desktop or computer-use tools on store pages. `bookpipe fill` drives the store browser through Playwright.
  - For a new D2D title, `fill` opens the bookshelf and starts a new ebook. It fills the create form: cover art, audience, age range, language, series, search terms and BISAC. Then it starts the print book by itself.
  - If a live run stops, fix the selector or pipeline code and rerun the same command.
- Do not edit `manifest.json` or `publish.json` by hand. The build refuses an edited `publish.json` and names the changed paths. Move them into config.
- Do not store credentials, cookies, browser profiles or `store/` secrets in a public config or Git.
- Do not try to turn off store guards. `bookpipe` never clicks Publish, Release or Submit. It never edits a published D2D book (`0 change tokens`). It never makes a second KDP bookshelf entry for a book and language.
- Do not pass `--create` for KDP unless the title is genuinely new and the config sets `publish.kdp.allowCreateNew` or the human asked for it. A duplicate KDP title cannot be deleted.
- Do not put project or series names, art, store text or categories into `python/bookpipe/`. Put them in a plugin, theme or config.
- Do not run live store fills while only testing a change. Use `--dry-run`.

## Usual flow

```bash
bookpipe validate path/to/book.printconfig
bookpipe build    path/to/book.printconfig
bookpipe fill     path/to/book.printconfig --dry-run
bookpipe fill     path/to/book.printconfig --platform all
```

The same `.printconfig` also works with the TypeScript package (`pq-webprint validate|plan|build|cover <config>`).

- Shared keys, hook selection and the feature comparison: `../docs/guide/config.md`.
- Cover design and sidecars (`.coverconfig`, `.wrapconfig`, `.storeconfig`): `../docs/guide/covers.md`.
- Store page rules and the D2D create flow: `docs/publishing-lessons.md`.

If a store asks for a login, log in in the Chrome window that the tool opened. The run waits up to `--login-timeout` seconds and continues by itself.

If a live run stops before all editions finish, fix the selector or pipeline code and run the same command again. Do not finish the form by hand.

- Finished D2D editions in `.publish-state.json` are skipped. KDP reopens its existing drafts.
- A D2D config needs `store.readingAge` so the create form can pick the age range.
- A D2D config needs a mapped `categoryPaths.d2d` table for BISAC subjects.
- A description template uses `{{name}}` tokens. Set each book's unique text in `store.descriptionBlurb`. Share the rest in the store profile.
