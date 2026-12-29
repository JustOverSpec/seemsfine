use anyhow::{Context, Result, ensure};
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};

use url::Url;

pub struct Api {
    pub document: Value,
    pub operations: BTreeMap<String, Operation>,
}

pub struct Operation {
    pub method: String,
    pub path: String,
    pub server: String,
}

impl Api {
    pub fn parse(origin: &Url, doc: Value) -> Result<Self> {
        ensure!(
            doc["openapi"] == "3.1.0"
                && doc["info"]["title"].is_string()
                && doc["info"]["version"].is_string(),
            "expected a SeemsFine OpenAPI 3.1 document"
        );
        let base = origin.origin().ascii_serialization();
        let mut multi_mode = None;
        let mut ids = BTreeMap::new();
        for (path, item) in doc["paths"].as_object().context("missing OpenAPI paths")? {
            ensure!(
                path.starts_with('/')
                    && path[1..].split('/').all(|part| !part.is_empty()
                        && !matches!(part, "." | "..")
                        && !part.contains(['%', '?', '#', '\\'])
                        && !part.contains(char::is_control)),
                "unsafe path {path}"
            );
            let mut names = HashSet::new();
            for part in path.split('/').filter(|part| part.contains(['{', '}'])) {
                let name = part
                    .strip_prefix('{')
                    .and_then(|s| s.strip_suffix('}'))
                    .context("invalid path parameter")?;
                ensure!(
                    !name.is_empty() && !name.contains(['{', '}']) && names.insert(name),
                    "invalid or duplicate parameter in {path}"
                );
            }
            let servers = item["servers"].as_array().context("missing path servers")?;
            let server = item["servers"][0]["url"]
                .as_str()
                .context("missing server URL")?;
            let multi = origin.host_str().is_some_and(|h| h.starts_with("docs."))
                && (server == base.replacen("://docs.", "://{tenant}.", 1)
                    || server == base.replacen("://docs.", "://deployment.", 1));
            ensure!(
                servers.len() == 1
                    && (server == base || multi)
                    && *multi_mode.get_or_insert(multi) == multi,
                "unexpected server on {path}"
            );
            for (method, op) in item.as_object().context("invalid path item")? {
                if matches!(method.as_str(), "servers" | "parameters") {
                    continue;
                }
                ensure!(
                    matches!(method.as_str(), "get" | "post" | "put" | "patch" | "delete")
                        && op["responses"].is_object()
                        && op.get("servers").is_none(),
                    "invalid operation on {path}"
                );
                let id = op["operationId"].as_str().context("missing operationId")?;
                let operation = Operation {
                    method: method.clone(),
                    path: path.clone(),
                    server: server.to_owned(),
                };
                ensure!(
                    !id.is_empty() && ids.insert(id.to_owned(), operation).is_none(),
                    "empty or duplicate operationId {id}"
                );
            }
        }
        Ok(Self {
            document: doc,
            operations: ids,
        })
    }
}

impl Operation {
    pub fn summary(&self, id: &str) {
        println!(
            "{id}\t{}\t{}{}",
            self.method.to_uppercase(),
            self.server,
            self.path
        );
    }

    pub fn target(
        &self,
        origin: Url,
        tenant: Option<String>,
        deployment: bool,
        mut path: Vec<(String, String)>,
    ) -> Result<Url> {
        let mut target = match (tenant, deployment) {
            (Some(label), false) if self.server.contains("{tenant}") => {
                anyhow::ensure!(
                    (1..=63).contains(&label.len())
                        && !matches!(label.as_str(), "docs" | "deployment")
                        && !label.starts_with('-')
                        && !label.ends_with('-')
                        && label
                            .bytes()
                            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-'),
                    "expected a lowercase tenant label"
                );
                Url::parse(&self.server.replace("{tenant}", &label))?
            }
            (None, true)
                if self.server != origin.origin().ascii_serialization()
                    && !self.server.contains("{tenant}") =>
            {
                Url::parse(&self.server)?
            }
            (None, false) if self.server == origin.origin().ascii_serialization() => origin,
            _ => anyhow::bail!("check --tenant or --deployment for {}", self.server),
        };
        {
            let mut segments = target.path_segments_mut().unwrap();
            for part in self.path[1..].split('/') {
                if let Some(name) = part.strip_prefix('{').and_then(|s| s.strip_suffix('}')) {
                    let index = path
                        .iter()
                        .position(|(k, _)| k == name)
                        .with_context(|| format!("missing --path {name}=..."))?;
                    let (_, value) = path.swap_remove(index);
                    anyhow::ensure!(
                        !matches!(value.as_str(), "" | "." | "..")
                            && !value.contains(['/', '\\', '%'])
                            && !value.contains(char::is_control),
                        "unsafe --path value for {name}"
                    );
                    segments.push(&value);
                } else {
                    segments.push(part);
                }
            }
        }
        anyhow::ensure!(path.is_empty(), "unexpected or duplicate --path");
        Ok(target)
    }

    pub fn detail(&self, doc: &Value) {
        let item = &doc["paths"][&self.path];
        let mut stack = vec![&item[&self.method]];
        if let Some(params) = item.get("parameters") {
            println!("Path parameters: {params:#}");
            stack.push(params);
        }
        println!("{:#}", item[&self.method]);
        // Show each referenced schema once, including nested or cyclic references.
        let mut shown = HashSet::new();
        while let Some(value) = stack.pop() {
            match value {
                Value::Array(values) => stack.extend(values),
                Value::Object(fields) => {
                    stack.extend(fields.values());
                    if let Some(reference) = value["$ref"].as_str()
                        && reference.starts_with("#/components/schemas/")
                        && shown.insert(reference)
                        && let Some(schema) = doc.pointer(&reference[1..])
                    {
                        println!("{reference}: {schema:#}");
                        stack.push(schema);
                    }
                }
                _ => (),
            }
        }
    }
}
