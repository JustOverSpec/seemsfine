use anyhow::{Context, Result};
use std::{env, fs, io::Write, process::Command};

macro_rules! bundle {
    ($($path:literal),+ $(,)?) => {
        &[$(($path, include_bytes!(concat!("../../", $path)).as_slice())),+]
    };
}

const STARTER: &[(&str, &[u8])] = bundle![
    "scripts/application/new.ts",
    "scripts/application/describe.ts",
    "scripts/application/openapi.ts",
    "scripts/application/tenant.ts",
    "examples/salon/.env.test",
    "examples/salon/.gitignore",
    "examples/salon/AGENTS.md",
    "examples/salon/biome.template.json",
    "examples/salon/package.template.json",
    "examples/salon/src/app.ts",
    "examples/salon/src/actions/availability.ts",
    "examples/salon/src/collections/bookings.ts",
    "examples/salon/src/collections/services.ts",
    "examples/salon/src/collections/stylists.ts",
    "examples/salon/src/controllers/booking.ts",
    "examples/salon/src/models/booking.ts",
    "examples/salon/tests/collections/bookings.test.ts",
    "examples/salon/tests/collections/stylists.test.ts",
    "examples/salon/tests/setup.ts",
    "examples/salon/tsconfig.json",
    "examples/salon/solo/.env.example",
    "examples/salon/solo/README.md",
    "examples/salon/multi/.env.example",
    "examples/salon/multi/README.md",
];

pub fn create(destination: &str, multi: bool) -> Result<()> {
    // Joining the caller directory would hide these invalid arguments from the generator.
    // JavaScript trim includes the byte order mark and excludes the next-line character.
    let blank = destination
        .chars()
        .all(|c| c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}'));
    anyhow::ensure!(!blank, "destination cannot be blank");
    anyhow::ensure!(
        !destination.starts_with('-'),
        "destination cannot start with a dash"
    );
    let mut builder = tempfile::Builder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        builder.permissions(fs::Permissions::from_mode(0o700));
    }
    let bundle = builder.tempdir()?;
    for (name, bytes) in STARTER {
        let file = bundle.path().join(name);
        fs::create_dir_all(file.parent().unwrap())?;
        fs::write(file, bytes)?;
    }

    let mut bun = Command::new("bun");
    // Let Bun change directories after the OS finds it on the caller's PATH.
    bun.arg("--cwd")
        .arg(bundle.path())
        .env_clear()
        .env("PATH", env::var_os("PATH").unwrap_or_default())
        .env("HOME", bundle.path())
        .args([
            "--no-install",
            "--no-env-file",
            "./scripts/application/new.ts",
        ])
        .arg(
            env::current_dir()?
                .join(destination)
                .to_str()
                .context("Bun requires a UTF-8 destination path")?,
        );
    if multi {
        bun.arg("--multi");
    }
    let status = bun.status().context("seemsfine new requires Bun on PATH")?;
    anyhow::ensure!(status.success(), "application generation failed");
    Ok(())
}

const STUDIO: &[(&str, &[u8])] = bundle![
    "cli/studio/.gitignore",
    "cli/studio/AGENTS.md",
    "cli/studio/README.md",
    "cli/studio/biome.json",
    "cli/studio/index.html",
    "cli/studio/main.tsx",
    "cli/studio/package.json",
    "cli/studio/salon.css",
    "cli/studio/tsconfig.json",
    "cli/studio/vite.config.ts",
    "docs/vendor/sparks-studiov2-0.2.0-6988e0f4.tgz",
];

pub fn studio(app: &str) -> Result<()> {
    let app = fs::canonicalize(app).context("cannot locate the salon app")?;
    let manifest = fs::read(app.join("package.json")).context("expected a salon package.json")?;
    let package: serde_json::Value =
        serde_json::from_slice(&manifest).context("invalid package.json")?;
    anyhow::ensure!(
        package["dependencies"]["seemsfine"].is_string()
            && app.join("src/app.ts").is_file()
            && app.join("src/actions/availability.ts").is_file(),
        "expected a generated SeemsFine salon"
    );
    // Recognize the starter declaration without sourcing project files or guessing at dotenv precedence.
    let settings = fs::read_to_string(app.join(".env"))
        .context("expected FINE_DEPLOYMENT_MODE=SOLO in .env")?;
    let mut modes = settings.lines().map(str::trim).filter(|line| {
        let Some((key, _)) = line.split_once('=') else {
            return false;
        };
        let key = key.trim_end();
        key.strip_prefix("export")
            .filter(|rest| rest.starts_with(char::is_whitespace))
            .unwrap_or(key)
            .trim_start()
            == "FINE_DEPLOYMENT_MODE"
    });
    anyhow::ensure!(
        modes.next() == Some("FINE_DEPLOYMENT_MODE=SOLO") && modes.next().is_none(),
        "expected one FINE_DEPLOYMENT_MODE=SOLO declaration in .env"
    );
    let path = app.join("studio");
    let result = serde_json::json!({
        "path": path.to_str().context("Studio requires a UTF-8 path")?,
        "guide": path.join("README.md"),
        "steps": [
            "Follow studio/README.md to start and seed the API, then run these commands from the app root",
            "cd studio", "bun install", "bun run dev"
        ]
    });
    fs::create_dir(&path).with_context(|| {
        format!(
            "cannot create {} (requires a new directory)",
            path.display()
        )
    })?;
    let vendor = path.join("vendor");
    if let Err(error) = fs::create_dir(&vendor) {
        let _ = fs::remove_dir(&path);
        return Err(error.into());
    }
    let mut created = Vec::new();
    let written = STUDIO.iter().try_for_each(|(source, bytes)| {
        let name = source
            .strip_prefix("cli/studio/")
            .or_else(|| source.strip_prefix("docs/"))
            .unwrap();
        let file = path.join(name);
        let mut output = fs::File::create_new(&file)?;
        created.push(file);
        output.write_all(bytes)
    });
    if let Err(error) = written {
        // A concurrent writer may have added files. Only unwind entries we created.
        for file in created {
            let _ = fs::remove_file(file);
        }
        let _ = fs::remove_dir(vendor);
        let _ = fs::remove_dir(path);
        return Err(error).context("cannot write the Studio project");
    }
    println!("{result}");
    Ok(())
}
