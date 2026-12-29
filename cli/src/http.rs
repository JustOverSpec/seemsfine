use crate::openapi::Api;
use anyhow::{Context, Result, bail};
use serde_json::Value;
use std::{
    env, fs,
    hash::{DefaultHasher, Hash, Hasher},
    io::{BufReader, BufWriter, Write},
    path::PathBuf,
};
use url::Url;

fn cache_file(origin: &Url) -> Result<PathBuf> {
    let root = env::var_os("XDG_CACHE_HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .or_else(|| {
            env::var_os("HOME")
                .map(|p| PathBuf::from(p).join(".cache"))
                .filter(|p| p.is_absolute())
        })
        .context("set XDG_CACHE_HOME or HOME for the cache")?;
    let mut hash = DefaultHasher::new();
    origin.as_str().hash(&mut hash);
    Ok(root
        .join("seemsfine")
        .join(format!("{:016x}.json", hash.finish())))
}

// A wildcard or list in If-None-Match could validate a different document.
fn opaque_tag(tag: &str) -> Option<&str> {
    tag.strip_prefix("W/")
        .unwrap_or(tag)
        .strip_prefix('"')?
        .strip_suffix('"')
        .filter(|value| value.bytes().all(|b| b.is_ascii_graphic() && b != b'"'))
}

pub fn discover(agent: &ureq::Agent, origin: &Url) -> Result<(Api, &'static str)> {
    let path = cache_file(origin)?;
    let cached = fs::read(&path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<(String, String, Value)>(&bytes).ok())
        .filter(|(source, tag, _)| source == origin.as_str() && opaque_tag(tag).is_some())
        .and_then(|(_, tag, doc)| Some((tag, Api::parse(origin, doc).ok()?)));
    let mut request = agent.get(origin.join("/openapi.json")?.as_str());
    if let Some((tag, _)) = &cached {
        request = request.header("If-None-Match", tag);
    }
    let mut response = request.call()?;
    let no_store = response
        .headers()
        .get_all("cache-control")
        .iter()
        .filter_map(|h| h.to_str().ok())
        .flat_map(|s| s.split(','))
        .any(|d| d.trim().eq_ignore_ascii_case("no-store"));
    if (no_store || matches!(response.status().as_u16(), 401 | 403)) && path.try_exists()? {
        fs::remove_file(&path)?;
    }
    match response.status().as_u16() {
        304 => {
            let (tag, api) = cached.context("304 without cached document")?;
            for current in response.headers().get_all("etag") {
                anyhow::ensure!(
                    current.to_str().ok().and_then(opaque_tag) == opaque_tag(&tag),
                    "discovery HTTP 304 with conflicting ETag"
                );
            }
            Ok((api, "unchanged"))
        }
        200 => {
            let doc = serde_json::from_reader(BufReader::new(response.body_mut().as_reader()))?;
            let api = Api::parse(origin, doc)?;
            if !no_store {
                let dir = path.parent().unwrap();
                fs::create_dir_all(dir)?;
                let mut file = tempfile::NamedTempFile::new_in(dir)?;
                let etag = response.headers().get("etag").and_then(|h| h.to_str().ok());
                {
                    let mut writer = BufWriter::new(&mut file);
                    serde_json::to_writer(&mut writer, &(origin.as_str(), etag, &api.document))?;
                    writer.flush()?;
                }
                file.persist(path)?;
            }
            Ok((api, "fetched"))
        }
        status => bail!("discovery HTTP {status}"),
    }
}

pub fn call(agent: &ureq::Agent, method: &str, target: &Url, body: Option<String>) -> Result<()> {
    let request = ureq::http::Request::builder()
        .method(method.to_uppercase().as_str())
        .uri(target.as_str());
    let mut response = match body {
        Some(body) => {
            anyhow::ensure!(
                serde_json::from_str::<Value>(&body)?.is_object(),
                "--body requires one JSON object"
            );
            agent.run(
                request
                    .header("Content-Type", "application/json")
                    .body(body)?,
            )?
        }
        None => agent.run(request.body(())?)?,
    };
    let status = response.status();
    if !status.is_success() {
        let message = response
            .body_mut()
            .read_to_string()
            .with_context(|| format!("HTTP {status}"))?;
        bail!("HTTP {status}: {message}")
    }
    if status == 204 {
        return Ok(());
    }
    let data: Value = serde_json::from_reader(BufReader::new(response.body_mut().as_reader()))
        .with_context(|| format!("HTTP {status}: expected JSON"))?;
    println!("{data}");
    Ok(())
}
