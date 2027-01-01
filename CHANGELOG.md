# Changelog

## 0.1.6 - 2027-01-02

- New `[templates]` table in the config file. It maps a course, a purpose or any other name to
  a flipbook id, so each can have its own design. `publish` and `batch` use the first match of
  the typed `--template` (a name or an id), the course, the purpose, then `template_id`.
  `convert`, `design` and `link-url` take a name in `--template` too. `whoami` lists the map
  and the publish result gains `template`, the id applied. A config file without the table
  works as before.

- A web page is never converted. A private Drive file answers with a sign-in page, and Heyzine
  converts that without complaint, so `convert --replace` could put it in place of a live
  flipbook. `convert` now checks the source first, as `publish` and `batch` do. A source that
  redirects is judged by where it ends, and a signed address is no longer printed in full.
- An empty flag is refused. `access-setup --mode everyone --password "$PW"` with `PW` unset
  sent no password at all. `--mode everyone` with no password flag is refused too, and so are
  a mistyped `--mode`, `--type` or `--access-type`, an `access-add` without the user or password
  that its type needs, and an `access-remove` that names nobody. One space still clears a
  subtitle.
- `design --tags` and `design --private-note` keep the register (purpose, course, source and
  the rest). They used to wipe it, and with it the check for a document that is already
  published. An empty value takes one entry out, as in `--tags "course:"` or
  `--private-note "embedded ="`. A line left out to fit the 200 characters is named, and the
  source address is never one of them.
- `batch` refuses a file with a stray quote (rows vanished), an unknown column, or a row with
  too many values. A row with no name fails alone. Empty columns at the end of a spreadsheet
  export are fine. It says when there is no inventory to check against, and names a link that
  is not live yet.
- A Drive link made by `heyzine drive-url` is recognised as the same Drive file, so `batch` finds
  the flipbook that exists.
- `whoami` counts every flipbook, not one page. An odd answer from the list is an error, not an
  empty account. A bookshelf list that cannot be read is named in the error.
- `reconcile` shows up to three near misses for a missing name.
- A custom address is shown as it is, even when `public_host` is set. A plain word such as
  `annual-report` is no longer taken for a Drive id.
- On Windows, the 1Password command is found (`op.exe`), and the warning about file permissions
  no longer shows on every run. Windows has no such permissions.
- A blocking convert stops trying again once its 15 minutes are used.
- The MCP bridge removes the key file that a crashed bridge left behind, and passes on the
  signal that ended it. Two sessions no longer install into the same folder at once.

## 0.1.5 - 2026-09-30

- `replace-pdf` tested live after Heyzine support enabled the endpoint on the reference
  account. It is synchronous (about five seconds), accepts a different source URL, and
  keeps the id, URLs, title, tags, note and design. Its source check is stricter than
  convert's - the URL must be served as `application/pdf` to a plain request, so Google
  Drive download links and hosts that block an empty User-Agent are refused. The CLI now
  adds that explanation, and the Drive alternative, to the refusal message.
- Skills, README and the plans table no longer say replace is unavailable; the publish
  skill documents when to use `replace-pdf` and when to stay on `convert --replace`.
- Setup skill gains a team members section - a key belongs to one account, the part
  after the dot is that account's client id, and resetting keys breaks every operator.
- Two audit notes added under dev-docs (2026-09-25 team member keys, 2026-09-30 replace).

## 0.1.4 - 2026-09-16

- New setting `title_suffixes` (config file or `TITLE_SUFFIXES`) - a comma list of trailing
  brand suffixes that `reconcile` ignores when matching names to titles. The suffix was
  hard coded before.
- Public release scrub - account identifiers and session records are out of the tracked
  tree and the git history (history rewritten, tags re-pointed). Skills, README and tests
  use example hosts, ids and placements.

## 0.1.3 - 2026-09-15

- Fix - Heyzine keeps at most 200 characters of private note. Over that, `flipbook-design`
  answers HTTP 500 and the async convert silently drops the title, tags, note and template,
  so the flipbook lands untitled in the default design (34 of the first 37 batch rows did).
  `buildRegister` now trims `published_by`, then `source_url`, then `source_name` until the
  note fits and reports `note_dropped`; every outgoing note is asserted before it is sent
  (`publish`, `batch`, `convert --private-note`, `design --private-note` all fail with a
  validation error instead).
- Fix - `publish` and `batch` wait for the title to appear on `flipbook-details` (10 s
  interval, 5 min budget) before reporting, because details, list and the rendered page lag
  `processed` by minutes. The result carries `register_settled`; the batch results CSV gains
  a `register` column (`settled` or `pending`).
- Recorded in `dev-docs/api-audit-2026-09-15.md` (first real batch section) and
  `dev-docs/smoke-run-2026-09-15.md`.

## 0.1.2 - 2026-09-15

- Fix - `reconcile` no longer substring-matches an untitled or very short flipbook title.
  The 12 character floor now applies to both sides of the comparison; on the live account
  seven untitled flipbooks had turned 43 of 61 names ambiguous.
- The `review` purpose now converts with share off (download stays on). Decided 2026-09-15 -
  share stays off unless it can be pointed back at the opt-in page or article that captures
  the email address.

## 0.1.1 - 2026-09-15

- Fix - the manifest no longer names `hooks/hooks.json` under `hooks`. Claude Code loads
  that file on its own, and naming it too made the installed 0.1.0 fail to load with a
  duplicate hooks error. `claude plugin validate` does not catch this; only an install does.

## 0.1.0 - 2026-09-15

Initial build.

- Purpose defaults set on 2026-09-15 - course material converts with download
  on (many double as worksheets and checklists) and share off; lead magnets download on
  and share off, so readers pass on the opt-in page rather than the PDF.

- Ten skills - `heyzine` (overview and router), `setup`, `publish`, `lead-magnet`,
  `course-material`, `bookshelf`, `access`, `inventory`, `batch-convert`, and the
  `heyzine-api` reference (loaded automatically, not user invocable).
- A 27 command `heyzine` CLI over the REST API - `help`, `whoami`, `list`, `details`,
  `convert`, `publish`, `design`, `social`, `replace-pdf`, `delete`, `shelves`, `shelf`,
  `shelf-add`, `shelf-remove`, `shelf-social`, `access-setup`, `access-add`,
  `access-remove`, `search`, `page-text`, `oembed`, `link-url`, `drive-url`, `mcp`,
  `inventory`, `reconcile`, `batch`. JSON output on every command, ids accepted as full
  id, short id or public URL, exit codes 0 ok, 1 API or conversion error, 2 configuration
  or usage, 3 refused.
- An MCP bridge to https://heyzine.com/mcp through a pinned `mcp-remote`, installed into
  the plugin data dir by a SessionStart hook. The key is written to a 0600 header file,
  never put in argv, stripped from the child environment, and the file is removed when
  the child exits. With no key configured the bridge runs Heyzine's OAuth sign in.
- Four key methods behind one shared resolver - plugin config field, config file at
  `~/.config/heyzine-plugin/config.toml`, 1Password reference through the `op` CLI, and
  OAuth (MCP only).
- The register - `facet:value` tags (`purpose`, `course`, `link`, `source`,
  `published-by`) and a `key = value` private note (`source_drive_id`, `source_name`,
  `source_url`, `idd_to`, `embedded`, `published`, `published_by`) written on every
  publish, so the Heyzine account is the inventory. Hand written note lines survive;
  facet shaped tags and `key = value` lines passed in by hand are stripped.
- Three MCP tools surfaced that the public developers page does not document -
  `heyzine_replace_flipbook_pdf`, `heyzine_search_text` and `heyzine_page_text`. The last
  two back the CLI's `search` and `page-text` commands, which have no REST equivalent.
- The final review wave, 2026-09-15 - every request carries an abort timeout (60 s, 15 min
  for the blocking replace) and reports `timeout` without retrying; transient retries are
  narrowed to GET and the two convert endpoints, so no write is ever attempted twice;
  numeric flags and the `page-text` page argument are refused unless they are numbers;
  `access-setup`, `access-add` and `access-remove` accept `--password-stdin`; an
  unrecognised boolean cell fails its batch row instead of reading as false; source URLs
  in error messages are printed without their query string; the MCP header file is named
  per process id so parallel bridges cannot delete each other's; and four guards land -
  a convert answer with no id, a live id lookup that pages the whole account, an
  inventory cache of the wrong shape, and the `op` child process no longer inheriting
  the key or a pointer to it.
- The replace path, proven live on 2026-09-15 - `replace: true` is honoured only by the
  blocking endpoints, so `--replace` runs on REST `/rest` and ignores `--wait`. The id,
  both public URLs, the title, the tags and the private note survive a replace. Recorded
  in `dev-docs/api-audit-2026-09-15.md` and `dev-docs/smoke-run-2026-09-15.md`.
