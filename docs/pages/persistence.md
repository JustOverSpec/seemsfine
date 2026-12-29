# Keep orders across restarts

Move the Orders API from a temporary database to a local SQLite file and prove that the next process reads the same record.

## Choose a file the app can write

Use the [Orders files](?page=orders) at the repository root. Stop any running example. The tutorial uses `new FineServer()`, so the server opens and closes its own database and reads `FINE_SQLITE_PATH` at startup.

![An in-memory database disappears when its connection closes. A file can be reopened by another process.](./diagrams/storage.svg)

> **Use a new file for this exercise.** The example writes a record. Keep the database and its companion files out of source control and outside any directory served as static content. Restrict permissions to the account running the app.

From the repository root, start the server on loopback. SQLite creates the directory if needed.

```bash
FINE_SERVER_LISTEN_IP=127.0.0.1 FINE_SQLITE_PATH=.runtime/shop.sqlite bun app.ts
```

A relative path starts at the process working directory. Choose an absolute path on persistent local storage if your service manager changes directories or replaces the application directory between releases.

## Write a record and restart

In a second terminal, create an order and note the returned `data.id`.

```bash
curl -i http://127.0.0.1:3000/orders \
  -H 'Content-Type: application/json' \
  -d '{"name":"Business cards","reference":"CARD-1","total":12}'
```

Expect `201`. If this is a repeat run and you get `409`, use the next command to look up the existing order. Stop the first terminal’s process with Ctrl+C, then run the same startup command from the same directory.

```bash
curl -g 'http://127.0.0.1:3000/orders?filter[reference]=CARD-1'
```

Check that the ID matches and `meta.pagination.totalItems` is `1`. If the list is empty, check the working directory, the effective [SQLite settings](?page=configuration) and whether the record was disabled.

## Disable and restore an order

In the same second terminal, capture the record ID and hide the order from default lists.

```bash
base=http://127.0.0.1:3000/orders
id=$(curl -gsS "$base?filter[reference]=CARD-1" |
  bun -e 'console.log((await Bun.stdin.json()).data[0].id)')
curl -i -X PATCH "$base/$id" -H 'Content-Type: application/json' -d '{"enabled":false}'
curl -g "$base?filter[enabled]=false"
curl -i "$base/$id"
curl -i -X PATCH "$base/$id" -H 'Content-Type: application/json' -d '{"enabled":true}'
```

The disabled list and the item GET both find the record. The final PATCH restores it to the default list. Disabling leaves `CARD-1` reserved and does nothing to restrict access. To remove a record permanently, first check [deletion and relationship policies](?page=relationships).

## Shut down and back up safely

When you own the listener, stop taking requests and drain active handlers before `await app.close()`. Closing the app withdraws access to the datastore. A connection you passed to the constructor stays open until you close it, including after failed startup.

SQLite can keep committed changes in a `-wal` file. Use a SQLite-aware backup while the service is live, or quiesce all writers and close every connection before taking a consistent copy. Test restoration in a separate directory. Reopen that copy and repeat the lookup above before relying on it.

For custom connections and adapter responsibilities, see [Datastores](?page=datastores).
