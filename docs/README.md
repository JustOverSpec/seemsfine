# SeemsFine developer documentation

Run the guide, explore the Orders API or open your own OpenAPI 3.1 document in Scalar. The site builds from this directory alone with Bun 1.4.3. It needs neither a running API nor a Studio checkout.

## Read the guide

From `docs/`, run the following commands.

```sh
bun install --frozen-lockfile
bun run dev
```

Open the local URL printed by Vite, normally `http://localhost:5173/`. Choose **Get started** to create a standalone app or follow the Orders tutorial. Add any of these paths to the site URL to open a specific view.

| Path | What you can do |
| --- | --- |
| `?page=start` | Run Hello World in a framework checkout and follow the Orders tutorial. |
| `?page=starters` | Generate and check a standalone Solo or Multi app. |
| `?page=skills` | Choose a coding agent skill and verify the salon example. |
| `?page=actions` | Register a named HTTP operation. |
| `?page=mcp` | Choose and call MCP tools. |
| `?page=cli` | Discover and call the single-chair salon API with the Rust CLI. |
| `?page=packages` | Look up the documented revision and every public package export. |
| `?page=api` | Compare Orders requests and responses, then download the OpenAPI document. |
| `?page=api-browser` | Run Orders and the browser together and verify real requests. |
| `api.html?example=orders` | Explore the bundled Orders document in Scalar. |
| `api.html` | Fetch your own adjacent `openapi.json` or choose **Open file**. |

Point coding agents to `llms.txt` at the guide root. The [index](public/llms.txt) links directly to the Markdown articles and the Orders OpenAPI document in both development and static builds. Each `?page=slug` article corresponds to `pages/slug.md`. **Download Markdown** saves the same source from the rendered article. Follow query links in the running site and find diagram assets in [public/diagrams](public/diagrams/).

## Build and serve the site

Run `bun run build` from `docs/`. Serve the contents of `dist/` over HTTP at the root or under a directory prefix. Use `bun --bun vite preview` to inspect the build locally.

**Protect the site and API before exposing them.** The guide adds no access checks. The browser can reveal the entire loaded specification. Review documents before making them available and restrict direct access to the API.

### Keep using the standalone browser

The browser moved from `index.html` to `api.html`. Update bookmarks and existing browser links. Keep `index.html` as the directory index so the Home and Browser guide links work. Keep the full build together and put your own `openapi.json` beside `api.html` after building. The build excludes the development copy at `docs/openapi.json`.

The browser fetches the adjacent document on each fresh load. **Open file** replaces it for this visit. The Orders example uses a separate [bundled document](public/orders.openapi.json). To refresh it, run `bun examples/08-openapi.ts > docs/public/orders.openapi.json` from the repository root with framework dependencies installed, then format the file with the project’s Biome.

**Send makes a real HTTP request.** Check the URL before sending credentials or changing records. **Base URL** sets the API address for relative servers such as `/`. Absolute servers, including Multi tenant and deployment hosts, keep their own addresses. Cross-origin servers must allow the browser’s origin through CORS. Requests go directly to the server.

## Edit and check the documentation

Edit the Markdown in [pages](pages/). Give each article one title, a short lead and level-two section headings. Keep section names stable for incoming links. Use fenced code blocks with a language and optional filename, such as `ts order.ts`. Add new pages to `navigation` in [site.tsx](src/site.tsx) and to [llms.txt](public/llms.txt).

Vite runs under Bun so the build can render Markdown and prepare syntax tokens with Studio’s Shiki helper. The [Studio 0.2.0 archive](vendor/sparks-studiov2-0.2.0-6988e0f4.tgz) supplies the components, fonts and Blueprint palette. Its SHA-256 digest is `6988e0f43b2042be0f204a02e61823c28ad1b7883a44bce64d4b173d4a5a2b49`. SeemsFine owns the layout and navigation in `src/guide.css`, shared branding in `src/site.css` and artwork in `src/Artwork.tsx`.

Run `bun run check` from `docs/` to check types, formatting, the production build, rendered links, navigation, downloads and real Scalar requests against temporary loopback servers. Install Chromium with `bunx playwright install chromium` or set `CHROME_BIN` to a local Chrome executable.
