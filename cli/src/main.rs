mod http;
mod openapi;
mod scaffold;

use anyhow::{Context, Result};
use clap::Parser;
use url::Url;

/// Create a SeemsFine app or inspect and call a live API.
#[derive(Parser)]
enum Command {
    /// Create an application locally with Bun (Solo by default).
    New {
        destination: String,
        /// Create a Multi application.
        #[arg(long)]
        multi: bool,
    },
    /// Add the optional Studio booking screen to a generated Solo salon offline.
    Studio { app: String },
    #[command(flatten)]
    Remote(Remote),
}

#[derive(clap::Subcommand)]
enum Remote {
    /// Fetch or revalidate the OpenAPI cache for this origin.
    Connect {
        /// HTTP(S) application origin (Solo) or docs origin (Multi).
        origin: String,
    },
    /// Call one operation and print its JSON response, or nothing for HTTP 204.
    Call {
        /// HTTP(S) application origin (Solo) or docs origin (Multi).
        origin: String,
        /// Exact operation ID from inspect.
        operation_id: String,
        /// Fill a path parameter, e.g. id=123 (repeatable).
        #[arg(long, value_parser = pair, value_name = "key=value")]
        path: Vec<(String, String)>,
        /// Add a query parameter, e.g. 'page[size]=10' (repeatable).
        #[arg(long, value_parser = pair, value_name = "key=value")]
        query: Vec<(String, String)>,
        /// Send one JSON object as the request body.
        #[arg(long)]
        body: Option<String>,
        /// Select a lowercase tenant label for Multi tenant operations.
        #[arg(long, conflicts_with = "deployment")]
        tenant: Option<String>,
        /// Target the deployment host for Multi management operations.
        #[arg(long)]
        deployment: bool,
    },
    /// List operations or show one operation's parameters, body and responses.
    Inspect {
        /// HTTP(S) application origin (Solo) or docs origin (Multi).
        origin: String,
        /// Exact operation ID for detailed inspection.
        operation_id: Option<String>,
        /// Print the full OpenAPI document as JSON.
        #[arg(long)]
        json: bool,
    },
}

fn pair(value: &str) -> Result<(String, String)> {
    let (key, value) = value
        .split_once('=')
        .filter(|(k, _)| !k.is_empty())
        .context("expected key=value")?;
    Ok((key.into(), value.into()))
}

fn parse_origin(origin: &str) -> Result<Url> {
    let raw = origin.strip_suffix('/').unwrap_or(origin);
    let authority = raw.split_once("://").map_or("", |(_, host)| host);
    anyhow::ensure!(
        !authority.is_empty()
            && !authority.contains(['/', '@', '?', '#', '\\', '%'])
            && !raw.contains(char::is_whitespace)
            && !raw.contains(char::is_control),
        "expected an HTTP(S) origin"
    );
    let origin = Url::parse(raw)?;
    anyhow::ensure!(
        matches!(origin.scheme(), "http" | "https"),
        "expected an HTTP(S) origin"
    );
    Ok(origin)
}

fn main() -> Result<()> {
    let command = match Command::parse() {
        Command::New { destination, multi } => return scaffold::create(&destination, multi),
        Command::Studio { app } => return scaffold::studio(&app),
        Command::Remote(command) => command,
    };
    let origin = match &command {
        Remote::Connect { origin }
        | Remote::Call { origin, .. }
        | Remote::Inspect { origin, .. } => origin,
    };
    let origin = parse_origin(origin)?;
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .proxy(None)
        .max_redirects(0)
        .http_status_as_error(false)
        .timeout_global(Some(std::time::Duration::from_secs(30)))
        .build()
        .into();
    let (api, status) = http::discover(&agent, &origin)?;
    match command {
        Remote::Connect { .. } => println!("{status}"),
        Remote::Call {
            operation_id,
            path,
            query,
            body,
            tenant,
            deployment,
            ..
        } => {
            let operations = &api.operations;
            let op = operations
                .get(&operation_id)
                .context("unknown operationId")?;
            let mut target = op.target(origin, tenant, deployment, path)?;
            if !query.is_empty() {
                target.query_pairs_mut().extend_pairs(query);
            }
            http::call(&agent, &op.method, &target, body)?;
        }
        Remote::Inspect { json: true, .. } => println!("{}", api.document),
        Remote::Inspect { operation_id, .. } => {
            let operations = &api.operations;
            if let Some(id) = operation_id {
                let op = operations.get(&id).context("unknown operationId")?;
                op.summary(&id);
                op.detail(&api.document);
            } else {
                for (id, op) in operations {
                    op.summary(id);
                }
            }
        }
    }
    Ok(())
}
