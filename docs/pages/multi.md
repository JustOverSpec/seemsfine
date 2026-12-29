# Run two tenants locally

Register Blue and Green, write one order and verify that only Blue can retrieve it. Then rename Blue without moving its records.

## Start the same app in Multi

Use the original [Orders server](?page=orders) at the repository root. Stop any other listener on port 3000. Multi selects the owner of a request by its URL hostname.

> **Keep this exercise local.** Every reachable management route is public. Anyone who can change the requested host can try another tenant. Protect the listener and [enforce access](?page=deployment) before connecting real clients.

```bash
FINE_DEPLOYMENT_MODE=MULTI FINE_DEPLOYMENT_DOMAIN=seemsfine.localhost \
  FINE_SERVER_LISTEN_IP=127.0.0.1 FINE_SQLITE_PATH=:memory: bun app.ts
```

Use another Bash terminal for the rest of the exercise. This curl function sends each hostname to loopback without changing DNS. It bypasses any HTTP proxy for these local tests.

```bash
shop_request() {
  local host="$1.seemsfine.localhost" path="$2"
  shift 2
  curl --noproxy '*' -sS --resolve "$host:3000:127.0.0.1" "http://$host:3000$path" "$@"
}
shop_request blue /orders -i
```

An unregistered host gets `404`. A relative `app.request('/orders')` in a Multi test can produce the same symptom. Use the full tenant URL in the test.

## Register the shops

Send tenant creation requests to the deployment host. Each domain must have exactly one lowercase label before the deployment domain. The labels `deployment` and `docs` are reserved.

```bash
shop_request deployment /tenants -i -H 'Content-Type: application/json' \
  -d '{"name":"Blue","domain":"blue.seemsfine.localhost"}'
shop_request deployment /tenants -i -H 'Content-Type: application/json' \
  -d '{"name":"Green","domain":"green.seemsfine.localhost"}'
shop_request deployment /tenants
shop_request blue /tenant
```

Each POST returns `201`. The list contains two registrations. Blue’s `GET /tenant` shows its own registration. Note Blue’s UUID. The [host and route table](?page=tenants) explains why application routes on the deployment host get `404`.

## Prove the owner boundary

```bash
shop_request blue /orders -i -H 'Content-Type: application/json' \
  -d '{"name":"Flyers","reference":"F-1","total":15}'
id=$(shop_request blue /orders | bun -e 'console.log((await Bun.stdin.json()).data[0].id)')
shop_request blue "/orders/$id" -i
shop_request green "/orders/$id" -i
shop_request green /orders
```

Blue gets `201` and can read the order with `200`. Green gets `404` for the same ID and an empty list. The framework keeps the [owner scopes](?page=isolation) separate even though both hosts share one database.

## Rename a tenant

```bash
shop_request blue /tenant -i -X PATCH -H 'Content-Type: application/json' \
  -d '{"domain":"indigo.seemsfine.localhost"}'
shop_request blue /tenant -i
shop_request indigo "/orders/$id" -i
```

The PATCH returns the same tenant ID. The old hostname now returns `404`, and the new one finds the order. For a real rename, coordinate DNS, certificates, gateway permissions and clients separately.

## Remove only an empty registration

> **DELETE removes the registration.** Use these commands only with the disposable data above. Registering the same hostname later creates a different UUID.

```bash
shop_request indigo /tenant -i -X DELETE
shop_request green /tenant -i -X DELETE
shop_request green /tenant -i
```

Indigo’s order blocks deletion with `409`. Even disabled records count. Green has no orders, so deletion returns `204`, followed by `404` on the next read. Stop the process to clear this in-memory exercise. To suspend a tenant without deleting data, block access at the gateway. Disabling a registration only changes default listing.
