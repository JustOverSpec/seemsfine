# Filters, sorting and pagination

Use list queries to narrow a collection, then choose the fields and linked records to return on a list or an individual read.

## Query parameters

Against the running [Orders API](?page=orders), request up to ten orders costing at least five but less than fifty. Sort the largest totals first and keep only the name, total and visible ID. The curl `-g` flag prevents bracket expansion.

```bash
curl -g 'http://127.0.0.1:3000/orders?filter[total][gte]=5&filter[total][lt]=50&sort=-total,name&page[size]=10&fields=name,total'
```

| Parameter | Applies to | Default |
| --- | --- | --- |
| `filter[field]` or `filter[field][operator]` | List | Enabled records only. Unqualified comparisons use equality. |
| `sort` | List | Insertion order in SQLite. |
| `page[number]` | List | 1 |
| `page[size]` | List | 20 |
| `fields` | List and item | All visible top-level fields. |
| `include` | List and item | No expansions. |
| `fields[alias]` | List and item | All visible target fields for a requested alias. |

List parsing rejects repeated parameter keys and unsupported forms of `page`, `sort` and `filter` with 422. Unrelated application parameters pass through and survive pagination. Item reads only parse selection and inclusion. They ignore list controls. Write handlers do not apply these selectors.

## Filter values and operators

All conditions must match. `filter[total]=5` and `filter[total][eq]=5` are the same test. Repeating a field and operator, including mixing those equality forms, returns 422. Different operators on one field can combine into a range.

| Operator | Meaning | Allowed types |
| --- | --- | --- |
| `eq` | Equal | All comparable fields |
| `ne` | Unequal | All comparable fields |
| `gt` | Greater than | Number, date, time, datetime |
| `gte` | Greater than or equal | Number, date, time, datetime |
| `lt` | Less than | Number, date, time, datetime |
| `lte` | Less than or equal | Number, date, time, datetime |

- Strings compare literally, including case and spaces. Uniqueness settings do not change filtering. Values are URL-decoded, so encode a literal plus as `%2B`.
- Numbers require finite JSON number syntax. `5`, `-1.5` and `1e2` parse. `05`, `+5`, `NaN` and leading spaces fail.
- Booleans require lowercase `true` or `false`. Any explicit `enabled` filter replaces the implicit true filter. `filter[enabled]=false` selects disabled records. Missing legacy `enabled` values count as true.
- Dates use ISO calendar form such as `2030-01-07`. Times use ISO clock time such as `09:30:00`. Datetimes compare instants, accounting for offsets and fractional seconds. A local datetime compares as UTC. For example, `2030-01-07T10:00:00%2B01:00` matches `2030-01-07T09:00:00Z`.
- Missing, null or incompatible stored values do not match, even with `ne`, apart from the legacy enabled default. There is no null filter or OR operator.

Filter checks use the comparison type, not every model refinement. A negative numeric filter can be valid even if stored totals must be positive. A literal field name takes priority over parsing an operator suffix. Avoid bracket sequences such as `price][gt` in model keys.

## Comparable fields and sorting

Inspect `(await app.describe()).collections` for each collection’s `queryFields`. A visible, nonempty top-level field with a single comparable non-null output type is eligible. Integers count as numbers. Nullable fields work. A union of dates and ordinary strings supports only string comparisons. Ambiguous mixed types, objects, arrays, hidden fields and names requiring JSON escaping are excluded.

Use `sort=name,-total` to sort by ascending name then descending total. Repeated names, even in opposite directions, unknown fields and empty terms give 422. Terms are comma-separated without trimming. A leading hyphen means descending. Avoid commas and leading hyphens in names.

SQLite sorts stored values, with missing or null values first in ascending order and last in descending order. Ties use insertion order. Temporal filters compare instants, but sorting uses stored strings. Store consistent UTC timestamps and precision if chronological order matters.

## Page limits and links

Page numbers are positive safe integers up to `9007199254740991`. Sizes are integers from 1 through 100. URL values must contain decimal digits only. Leading zeros are accepted. Zero, signs, whitespace, fractions, exponent notation, missing digits and size 101 produce 422.

[Response metadata](?page=http) counts matches after owner, parent, enabled and client filters. The offset is `(number - 1) * size` capped at the largest safe integer. A page past the end returns 200 and an empty array. `prev` points back to the last available page when possible.

`self`, `first`, `last`, `prev` and `next` preserve other parameters. Follow `next` until null. With no matches, `totalPages` is zero, first and last point to page one, and both neighbors are null. Each request gets its own snapshot. Concurrent writes can move records between pages.

## Select fields

`fields=name,total` keeps only those visible fields and the visible `id`. `fields=` keeps just the ID, or an empty object when the ID is hidden. You can filter or sort by an eligible field absent from the response.

Names must match exactly. Hidden or unknown fields, an empty term in a nonempty list, and repeated `fields` parameters return 422. Duplicate names inside one comma-separated selector collapse to a single name. Only top-level selection is supported.

## Include related records

With the [shop and artist example](?page=relationships), substitute a saved shop ID for `{shopId}`.

```http
GET /shops/{shopId}/orders?fields=name&include=shop,artist&fields[shop]=name&fields[artist]=name
```

Each order includes inline `shop` and `artist` objects. Selection uses each [relationship alias](?page=collections), including a custom `as`. A requested expansion survives omission of its foreign key from `fields`. An absent or null link becomes null. Existing links to disabled records still expand.

An empty `include=` expands nothing. Repeated parameters, bracketed `include[...]`, nested paths, unknown or hidden links and selectors for aliases absent from `include` give 422. Target fieldsets are checked before reading, even on an empty page or null link.

Reads batch target IDs per collection and run each distinct target through its own GET handler with the caller’s host and credentials. Internal GETs do not revisit an external gateway. A missing linked row yields 404. A blocked or bypassed target handler yields 403, and a failing target server yields 500. Copying routes into an outer Hono app with `route()` also blocks expansion with 403 because internal GETs cannot run the outer middleware.

## Query schemas

`PaginationParams` and `QueryParams` from `seemsfine/web` are Zod schemas and inferred types for structured input, not URL parsers. `PaginationParams.parse({})` returns `{ page: { number: 1, size: 20 } }`. Page properties accept numbers or decimal digit strings. `QueryParams` adds arrays of [ListFilter and ListSort](?page=datastores), both empty by default.

```ts
import { QueryParams } from 'seemsfine/web'

const query = QueryParams.parse({
  page: { size: '10' },
  filters: [{ field: 'total', operator: 'gte', value: 5 }],
  sort: [{ field: 'total', descending: true }],
})

console.log(query.page)
```

Expect `{ number: 1, size: 10 }`. Invalid shapes throw Zod errors. The schema alone has no model to check names against. [Controller.list](?page=controllers) validates eligibility, duplicates and type compatibility within a collection.
