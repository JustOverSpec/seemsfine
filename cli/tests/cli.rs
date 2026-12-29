use serde_json::{Value, json};
use std::{
    process::{Command, Output},
    thread,
    time::Duration,
};
use tiny_http::{Header, Request, Response, Server};

struct App {
    server: Server,
    origin: String,
    cache: tempfile::TempDir,
}

impl App {
    fn new() -> Self {
        let server = Server::http("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", server.server_addr());
        Self {
            server,
            origin,
            cache: tempfile::tempdir().unwrap(),
        }
    }

    fn doc(&self) -> Value {
        json!({"openapi":"3.1.0","info":{"title":"Test","version":"1"},"paths":{
        "/orders":{"servers":[{"url":self.origin}],"get":{"operationId":"orders__list","responses":{"200":{"description":"Orders"}}}}
        }})
    }

    fn run(&self, args: &[&str], mut handle: impl FnMut(Request)) -> Output {
        let mut cmd = Command::new(env!("CARGO_BIN_EXE_seemsfine"));
        cmd.env("XDG_CACHE_HOME", self.cache.path())
            .current_dir(self.cache.path())
            .arg(args[0])
            .arg(&self.origin)
            .args(&args[1..]);
        let child = thread::spawn(move || cmd.output().unwrap());
        while !child.is_finished() {
            if let Some(req) = self.server.recv_timeout(Duration::from_millis(10)).unwrap() {
                handle(req)
            }
        }
        child.join().unwrap()
    }
}

fn reply(req: Request, status: u16, headers: &[&str], body: impl ToString) {
    let mut response = Response::from_string(body.to_string()).with_status_code(status);
    for h in headers {
        response.add_header(h.parse::<Header>().unwrap())
    }
    req.respond(response).unwrap()
}

fn success(out: Output) -> String {
    assert!(out.status.success(), "{out:?}");
    String::from_utf8(out.stdout).unwrap()
}

#[test]
fn fetches() {
    let app = App::new();
    let mut count = 0;
    let out = app.run(&["connect"], |req| {
        assert_eq!(req.method().as_str(), "GET");
        assert_eq!(req.url(), "/openapi.json");
        count += 1;
        reply(req, 200, &["ETag: \"one\""], app.doc())
    });
    assert_eq!(count, 1);
    assert!(success(out).contains("fetched"));
}

fn etag(req: &Request) -> Option<&str> {
    req.headers()
        .iter()
        .find(|h| h.field.equiv("If-None-Match"))
        .map(|h| h.value.as_str())
}

#[test]
fn revalidates_by_origin() {
    let mut app = App::new();
    for name in ["127.0.0.1", "localhost", "127.0.0.1"] {
        app.origin = format!(
            "http://{name}:{}",
            app.server.server_addr().to_ip().unwrap().port()
        );
        let out = app.run(&["connect"], |req| {
            if etag(&req).is_some() {
                assert_eq!(etag(&req), Some("\"127.0.0.1\""));
                reply(req, 304, &[], "")
            } else {
                reply(req, 200, &[&format!("ETag: \"{name}\"")], app.doc())
            }
        });
        let result = success(out);
        if name == "localhost" {
            assert!(result.contains("fetched"))
        } else if result.contains("unchanged") {
            return;
        }
    }
    panic!("no conditional request")
}

#[test]
fn invalid_etag_cannot_revalidate_an_old_document() {
    let app = App::new();
    for tag in ["*", r#""old", "new""#] {
        success(app.run(&["connect"], |r| {
            reply(r, 200, &[&format!("ETag: {tag}")], app.doc())
        }));
        let mut changed = app.doc();
        changed["info"]["version"] = json!("2");
        let result = success(app.run(&["inspect", "--json"], |r| {
            if etag(&r).is_some() {
                reply(r, 304, &[], "")
            } else {
                reply(r, 200, &[], &changed)
            }
        }));
        assert_eq!(serde_json::from_str::<Value>(&result).unwrap(), changed);
    }
}

#[test]
fn conflicting_304_validator_blocks_writes() {
    let app = App::new();
    let mut doc = app.doc();
    doc["paths"]["/orders"]["post"] = json!({"operationId":"orders_create","responses":{"201":{}}});
    success(app.run(&["connect"], |r| reply(r, 200, &[r#"ETag: W/"one""#], &doc)));
    let error = failure(app.run(&["call", "orders_create", "--body", "{}"], |r| {
        assert_eq!(r.url(), "/openapi.json");
        assert_eq!(etag(&r), Some(r#"W/"one""#));
        reply(r, 304, &[r#"ETag: "two""#], "")
    }));
    assert!(error.contains("304"), "{error}");
}

#[test]
fn no_store_removes_prior_entry() {
    let app = App::new();
    success(app.run(&["connect"], |r| {
        reply(r, 200, &["ETag: \"one\""], app.doc())
    }));
    success(app.run(&["connect"], |r| {
        reply(
            r,
            200,
            &["Cache-Control: private, No-Store", "ETag: \"two\""],
            app.doc(),
        )
    }));
    success(app.run(&["connect"], |r| {
        assert_eq!(etag(&r), None);
        reply(r, 200, &[], app.doc())
    }));
}

fn failure(out: Output) -> String {
    assert!(!out.status.success() && out.stdout.is_empty(), "{out:?}");
    String::from_utf8(out.stderr).unwrap()
}

#[test]
fn denied_discovery_invalidates() {
    let app = App::new();
    for status in [401, 403] {
        success(app.run(&["connect"], |r| {
            reply(r, 200, &["ETag: \"one\""], app.doc())
        }));
        let err = failure(app.run(&["connect"], |r| reply(r, status, &[], "")));
        assert!(err.contains(&status.to_string()), "{err}");
        success(app.run(&["connect"], |r| {
            assert_eq!(etag(&r), None);
            reply(r, 200, &[], app.doc())
        }));
    }
}

#[test]
fn redirect_is_never_followed() {
    let app = App::new();
    let err = failure(app.run(&["connect"], |r| {
        assert_eq!(r.url(), "/openapi.json");
        reply(r, 307, &["Location: /other"], "")
    }));
    assert!(err.contains("307"), "{err}")
}

#[test]
fn origin_only() {
    let mut app = App::new();
    let base = app.origin.clone();
    for suffix in ["/orders", "?token=x", "#a", "/..", "/openapi.json"] {
        app.origin = format!("{base}{suffix}");
        let err = failure(app.run(&["connect"], |_| panic!("contacted invalid origin")));
        assert!(err.contains("origin"), "{err}")
    }
    app.origin = base.replace("://", "://user:pass@");
    failure(app.run(&["connect"], |_| panic!("sent credentials")));
}

#[test]
fn invalid_document_never_replaces_valid_metadata() {
    let app = App::new();
    success(app.run(&["connect"], |r| {
        reply(r, 200, &["ETag: \"good\""], app.doc())
    }));
    let mut duplicate = app.doc();
    duplicate["paths"]["/orders"]["post"] = duplicate["paths"]["/orders"]["get"].clone();
    for bad in [json!({}), json!({"openapi":"3.1.0","paths":[]}), duplicate] {
        failure(app.run(&["connect"], |r| reply(r, 200, &["ETag: \"bad\""], &bad)));
        success(app.run(&["connect"], |r| {
            assert_eq!(etag(&r), Some("\"good\""));
            reply(r, 304, &[], "")
        }));
    }
}

#[test]
fn unsafe_metadata_is_rejected() {
    let app = App::new();
    for url in ["https://example.org", "http://deployment.localhost", "/"] {
        let mut doc = app.doc();
        doc["paths"]["/orders"]["servers"][0]["url"] = json!(url);
        failure(app.run(&["connect"], |r| reply(r, 200, &[], &doc)));
    }
    for path in ["//evil", "/../x", "/%2e%2e/x", "/a?b", "/a#b", "/a\\b"] {
        let mut doc = app.doc();
        let item = doc["paths"]["/orders"].take();
        doc["paths"] = json!({(path):item});
        failure(app.run(&["connect"], |r| reply(r, 200, &[], &doc)));
    }
}

#[test]
fn full_json_tracks_revalidation() {
    let app = App::new();
    let mut doc = app.doc();
    for (status, tag) in [
        (200, None),
        (304, Some("\"one\"")),
        (200, Some("\"one\"")),
        (304, Some("\"two\"")),
    ] {
        if tag.is_some() && status == 200 {
            doc["info"]["version"] = json!("2")
        }
        let current = if doc["info"]["version"] == "1" {
            "ETag: \"one\""
        } else {
            "ETag: \"two\""
        };
        let text = success(app.run(&["inspect", "--json"], |r| {
            assert_eq!(etag(&r), tag);
            reply(
                r,
                status,
                &[current],
                if status == 200 {
                    doc.to_string()
                } else {
                    String::new()
                },
            )
        }));
        assert_eq!(serde_json::from_str::<Value>(&text).unwrap(), doc)
    }
}

#[test]
fn lists_exact_operations() {
    let app = App::new();
    let text = success(app.run(&["inspect"], |r| reply(r, 200, &[], app.doc())));
    for field in ["orders__list", "GET", "/orders", &app.origin] {
        assert!(text.contains(field), "{text}")
    }
}

#[test]
fn detail_shows_shared_parameters_and_referenced_fields() {
    let app = App::new();
    let mut doc = app.doc();
    doc["paths"]["/salons/{salonId}/bookings"] = json!({
    "servers":[{"url":app.origin}],
    "parameters":[{"in":"path","name":"salonId"}],
    "post":{"operationId":"bookings_create",
    "requestBody":{"content":{"application/json":{"schema":{"$ref":"#/components/schemas/bookings_create"}}}},
    "responses":{"201":{"description":"Booked"}}}
    });
    doc["components"] =
        json!({"schemas":{"bookings_create":{"properties":{"startsAt":{"type":"string"}}}}});
    let text = success(app.run(&["inspect", "bookings_create"], |r| {
        reply(r, 200, &[], &doc)
    }));
    for field in [
        "parameters",
        "salonId",
        "requestBody",
        "startsAt",
        "201",
        "Booked",
        "POST",
    ] {
        assert!(text.contains(field), "{text}")
    }
    assert!(!text.contains("orders__list"));
    failure(app.run(&["inspect", "orders_list"], |r| reply(r, 200, &[], &doc)));
}

#[test]
fn calls_exact_operation_after_discovery() {
    let app = App::new();
    success(app.run(&["connect"], |r| {
        reply(r, 200, &["ETag: \"one\""], app.doc())
    }));
    let mut requests = vec![];
    let result = success(app.run(&["call", "orders__list"], |r| {
        requests.push(format!("{} {}", r.method(), r.url()));
        if r.url() == "/openapi.json" {
            assert_eq!(etag(&r), Some("\"one\""));
            reply(r, 304, &[], "")
        } else {
            reply(r, 200, &[], json!({"data":[]}))
        }
    }));
    assert_eq!(requests, ["GET /openapi.json", "GET /orders"]);
    assert_eq!(
        serde_json::from_str::<Value>(&result).unwrap(),
        json!({"data":[]})
    );
    failure(app.run(&["call", "orders_list"], |r| {
        assert_eq!(r.url(), "/openapi.json");
        reply(r, 304, &[], "")
    }));
}

#[test]
fn wire_encodes_nested_path_query_and_json_body() {
    let app = App::new();
    let mut doc = app.doc();
    doc["paths"]["/orders/{orderId}/items/{id}"] = json!({"servers":[{"url":app.origin}],"patch":{"operationId":"items_update","responses":{"200":{}}}});
    let body = r#"{"price":25}"#;
    let out =
        app.run(
            &[
                "call",
                "items_update",
                "--path",
                "id=red?#",
                "--path",
                "orderId=a b",
                "--query",
                "page[size]=1",
                "--query",
                "filter[name]=a&b=c+",
                "--body",
                body,
            ],
            |mut r| {
                if r.url() == "/openapi.json" {
                    return reply(r, 200, &[], &doc);
                }
                assert_eq!(r.method().as_str(), "PATCH");
                assert_eq!(
                    r.url(),
                    "/orders/a%20b/items/red%3F%23?page%5Bsize%5D=1&filter%5Bname%5D=a%26b%3Dc%2B"
                );
                assert!(r.headers().iter().any(
                    |h| h.field.equiv("Content-Type") && h.value.as_str() == "application/json"
                ));
                let mut data = String::new();
                r.as_reader().read_to_string(&mut data).unwrap();
                assert_eq!(data, body);
                reply(r, 200, &[], body)
            },
        );
    assert_eq!(success(out).trim(), body);
}

#[test]
fn unsafe_substitution_never_sends_a_call() {
    let app = App::new();
    let mut doc = app.doc();
    doc["paths"]["/orders/{id}"] = json!({"servers":[{"url":app.origin}],"delete":{"operationId":"orders_delete","responses":{"204":{}}}});
    for value in ["", "..", ".", "a/b", "a\\b", "%2f", "%2E%2e", "%252f", "\n"] {
        failure(app.run(
            &["call", "orders_delete", "--path", &format!("id={value}")],
            |r| {
                assert_eq!(r.url(), "/openapi.json");
                reply(r, 200, &[], &doc)
            },
        ));
    }
    for args in [
        vec![],
        vec!["--path", "id=a", "--path", "id=b"],
        vec!["--path", "id=a", "--path", "extra=b"],
    ] {
        failure(
            app.run(&[&["call", "orders_delete"][..], &args].concat(), |r| {
                assert_eq!(r.url(), "/openapi.json");
                reply(r, 200, &[], &doc)
            }),
        );
    }
}

#[test]
fn body_object_only() {
    let app = App::new();
    for body in ["null", "[{}]", "invalid", "42", "{}{}"] {
        failure(app.run(&["call", "orders__list", "--body", body], |r| {
            assert_eq!(r.url(), "/openapi.json");
            reply(r, 200, &[], app.doc())
        }));
    }
}

#[test]
fn empty_delete() {
    let app = App::new();
    let mut doc = app.doc();
    doc["paths"]["/orders/{id}"] = json!({"servers":[{"url":app.origin}],"delete":{"operationId":"orders_delete","responses":{"204":{}}}});
    let result = app.run(&["call", "orders_delete", "--path", "id=123"], |r| {
        if r.url() == "/openapi.json" {
            return reply(r, 200, &[], &doc);
        }
        assert_eq!(r.method().as_str(), "DELETE");
        assert_eq!(r.url(), "/orders/123");
        reply(r, 204, &[], "")
    });
    assert!(success(result).is_empty());
}

#[test]
fn failed_write_reports_status_and_errors_without_replay() {
    let app = App::new();
    let mut doc = app.doc();
    doc["paths"]["/orders"]["post"] = json!({"operationId":"orders_create","responses":{"201":{}}});
    for status in [422, 307, 503] {
        let mut calls = 0;
        let err = failure(app.run(&["call", "orders_create", "--body", "{}"], |r| {
            if r.url() == "/openapi.json" {
                return reply(r, 200, &[], &doc);
            }
            calls += 1;
            assert_eq!(r.method().as_str(), "POST");
            reply(
                r,
                status,
                &["Location: /again"],
                json!({"errors":[{"title":"Rejected"}]}),
            )
        }));
        assert_eq!(calls, 1);
        assert!(
            err.contains(&status.to_string()) && err.contains("Rejected"),
            "{err}"
        );
    }
}

fn multi() -> (App, Value) {
    let mut app = App::new();
    app.origin = app.origin.replace("127.0.0.1", "docs.localhost");
    let mut doc = app.doc();
    doc["paths"]["/orders"]["servers"][0]["url"] = json!(app.origin.replace("docs.", "{tenant}."));
    doc["paths"]["/tenants"] = json!({"servers":[{"url":app.origin.replace("docs.","deployment.")}],"get":{"operationId":"tenants_list","responses":{"200":{}}}});
    (app, doc)
}

#[test]
fn multi_explicit_selection() {
    let (app, doc) = multi();
    let near_limit = "a".repeat(62);
    let limit = "b".repeat(63);
    for (args, label, path) in [
        (
            vec!["call", "orders__list", "--tenant", "x"],
            "x",
            "/orders",
        ),
        (
            vec!["call", "orders__list", "--tenant", &near_limit],
            near_limit.as_str(),
            "/orders",
        ),
        (
            vec!["call", "orders__list", "--tenant", &limit],
            limit.as_str(),
            "/orders",
        ),
        (
            vec!["call", "orders__list", "--tenant", "blue"],
            "blue",
            "/orders",
        ),
        (
            vec!["call", "tenants_list", "--deployment"],
            "deployment",
            "/tenants",
        ),
    ] {
        let text = success(app.run(&args, |r| {
            if r.url() == "/openapi.json" {
                return reply(r, 200, &[], &doc);
            }
            assert_eq!(r.url(), path);
            assert!(r.headers().iter().any(|h| {
                h.field.equiv("Host")
                    && h.value.as_str()
                        == app
                            .origin
                            .trim_start_matches("http://")
                            .replace("docs.", &format!("{label}."))
            }));
            reply(r, 200, &[], "{}")
        }));
        assert_eq!(text.trim(), "{}");
    }
}

#[test]
fn invalid_selectors_never_send_a_call() {
    let (app, doc) = multi();
    let reject = |args: &[&str]| {
        failure(app.run(args, |r| {
            assert_eq!(r.url(), "/openapi.json");
            reply(r, 200, &[], &doc)
        }));
    };
    for label in [
        "docs",
        "deployment",
        "Blue",
        "bad.label",
        "blue@evil",
        "blue:123",
        "blue/other",
        "blue%2edocs",
        "blue#other",
        "-bad",
        "bad-",
        "a_b",
        "",
        &"a".repeat(64),
    ] {
        reject(&["call", "orders__list", "--tenant", label]);
    }
    reject(&["call", "orders__list"]);
    reject(&["call", "orders__list", "--deployment"]);
    reject(&["call", "tenants_list", "--tenant", "blue"]);
    reject(&["call", "tenants_list"]);
    reject(&["call", "tenants_list", "--deployment", "--tenant", "blue"]);
    let solo = App::new();
    failure(
        solo.run(&["call", "orders__list", "--tenant", "blue"], |r| {
            assert_eq!(r.url(), "/openapi.json");
            reply(r, 200, &[], solo.doc())
        }),
    );
}

#[test]
fn help_describes_command_inputs() {
    for (command, words) in [
        ("connect", vec!["cache", "origin"]),
        ("inspect", vec!["operation", "document"]),
        (
            "call",
            vec!["key=value", "JSON object", "tenant", "deployment"],
        ),
    ] {
        let text = success(
            Command::new(env!("CARGO_BIN_EXE_seemsfine"))
                .args([command, "--help"])
                .output()
                .unwrap(),
        );
        for word in words {
            assert!(text.contains(word), "{text}")
        }
    }
}

#[test]
fn multi_servers_stay_on_same_scheme_port_and_domain() {
    let (app, mut doc) = multi();
    let server = app.origin.replace("docs.", "{tenant}.");
    for url in [
        server.replace("http:", "https:"),
        server.replace("localhost", "elsewhere.localhost"),
        format!("{server}0"),
        app.origin.clone(),
    ] {
        doc["paths"]["/orders"]["servers"][0]["url"] = json!(url);
        let out = app.run(&["connect"], |r| reply(r, 200, &[], &doc));
        assert!(!out.status.success(), "accepted {url}");
    }
}

#[test]
fn malformed_templates_are_not_callable() {
    let app = App::new();
    for path in [
        "/orders/{id",
        "/orders/{}",
        "/orders/{id}/items/{id}",
        "/orders/{a}{b}",
    ] {
        let mut doc = app.doc();
        let item = doc["paths"]["/orders"].take();
        doc["paths"] = json!({(path):item});
        failure(app.run(&["connect"], |r| reply(r, 200, &[], &doc)));
    }
}
