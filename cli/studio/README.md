# Salon design guide

The live example is the [Clove Salon booking screen](main.tsx). It uses React 19, TypeScript and Studio 0.2.0 with the Solo salon API. Keep both servers on loopback because the demo has no authentication.

## Open the screen

Use Bun and Node 24. From the application root, start a disposable API. Stopping it clears the sample data.

```sh
bun install
FINE_SQLITE_PATH=:memory: bun start
```

In another terminal at the application root, create one stylist and service, then start the UI.

```sh
curl --json '{"name":"Alex"}' http://127.0.0.1:3000/stylists
curl --json '{"name":"Cut"}' http://127.0.0.1:3000/services
cd studio
bun install
bun run dev
```

Open the URL Vite prints, usually [127.0.0.1:5173](http://127.0.0.1:5173/). Vite forwards `/api` to the Solo server. If you change `FINE_SERVER_LISTEN_PORT`, use that port in both requests and set `SALON_PORT` when starting Vite.

Studio comes from the bundled tarball in `vendor/`. Installation may need network access for the other dependencies. Commit the generated lockfiles. Run `bun run check` and `bun run build` from this directory to type-check and bundle the UI.

## Try the states

- Open the screen before seeding to see the empty state. Stop the API and reload to see the connection error. Restart, seed and select **Try again**.
- Choose a service, stylist, date and time. The screen lists up to 100 enabled records of each kind. One-hour visits start on whole UTC hours between 9 am and 5 pm local time from tomorrow.
- Select **Check availability**. Changing a choice requires another check. Controls lock while a request is pending.
- Check the same slot in two tabs, then select **Book appointment** in both. The first tab confirms the booking. The second reports a conflict. Check again to see the unavailable state.
- Select **Cancel appointment** in the first tab before reloading. The cancellation ID lives in memory. Check the freed slot in the second tab.

## Reuse the controls

[main.tsx](main.tsx) imports `@sparks/studiov2/styles.css` once. It wraps two `Panel` components in `Theme`, uses `SelectField` for choices and a date `TextField` for the visit. The submit button shows progress while the request runs.

```tsx
import { Button } from '@sparks/studiov2'

<Button type="submit" busy={busy} disabled={!startsAt}>Check availability</Button>
```

Follow each import to its declaration in your editor for the installed props. Keep brand overrides on `.salon` inside `Theme` in [salon.css](salon.css). Pair `--lv-accent` with `--lv-on-accent` for legibility. Check keyboard focus and the status message as the panels stack on narrow screens.
