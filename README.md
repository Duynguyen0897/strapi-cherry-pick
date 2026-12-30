# strapi-cherry-pick

Push **single entries** from one Strapi 5 server to another. See what changed first, and undo it if it was wrong.

`strapi transfer` moves the whole database, or replaces whole content types. This tool is for the other case: five articles changed on staging, and only two should go live.

![Two entries selected, with a line-by-line diff](docs/screenshot.png)

## Try it without a Strapi server

```bash
npx github:Duynguyen0897/strapi-cherry-pick --demo
```

Open the address it prints. The demo uses two fake servers in memory.

## Use it

```bash
npx github:Duynguyen0897/strapi-cherry-pick
```

1. Enter the URL and an API token for both servers.
2. Pick a content type and the field that matches entries, usually `slug`.
3. Read the diff, tick entries, push.

There is nothing to install in Strapi. The app runs on your computer (Node 20 or newer) and has no runtime dependencies.

You can set `SOURCE_URL`, `SOURCE_TOKEN`, `TARGET_URL` and `TARGET_TOKEN` instead of typing them.

**Tokens:** create them in Settings > API Tokens. This version was tested with full-access tokens. A narrower token must be able to read the content types, components and entries on both servers, and create, update and delete entries on the target.

## What it does to keep production safe

- Saves a backup file before each write.
- Never deletes entries, except when you undo an entry it created.
- Stops if the entry changed after you compared it.
- Stops if the target has unpublished draft changes, because pushing would publish them.
- Undo skips entries that someone edited after the push.

It is still version 0.1. Try it on a copy of production first, and keep your normal database backups.

## What it does not copy yet

| Content                                               | What happens                                                        |
| ----------------------------------------------------- | ------------------------------------------------------------------- |
| Media, relations, dynamic zones                       | Not copied. You must confirm before pushing an entry that has them. |
| Components with nested components, media or relations | Same as above                                                       |
| Files linked in text (`/uploads/...`)                 | The text is copied, the file is not. You get a warning.             |
| Other locales                                         | Only the default locale                                             |
| Unpublished drafts, single types                      | Not listed                                                          |

Strapi does not let the API choose a `documentId`, so new entries get a new one on the target. That is why entries are matched by a field such as `slug`.

Pushed entries are published right away. Backups are plain JSON in `./cherry-pick-backups` and contain your content, so do not commit them.

## Tested with

Strapi 5.68.0 with SQLite. Reports for other versions and databases are welcome in the issues.

## Development

```bash
npm install
npm test
npm run lint
npm run demo
```

MIT license. This is a community project and is not affiliated with Strapi.
