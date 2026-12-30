use anyhow::{Context, Result};
use std::{env, fs, process::Command};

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
    "templates/shared/.env.test",
    "templates/shared/.gitignore",
    "templates/shared/AGENTS.md",
    "templates/shared/biome.template.json",
    "templates/shared/package.template.json",
    "templates/shared/src/app.ts",
    "templates/shared/src/collections/stylists.ts",
    "templates/shared/tests/collections/stylists.test.ts",
    "templates/shared/tests/setup.ts",
    "templates/shared/tsconfig.json",
    "templates/solo/.env.example",
    "templates/solo/README.md",
    "templates/multi/.env.example",
    "templates/multi/README.md",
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
