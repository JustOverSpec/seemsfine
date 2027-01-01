use serde_json::Value;
use std::{fs, path::Path, process::Command};

fn new_app(caller: &Path) -> Command {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_seemsfine"));
    cmd.current_dir(caller).arg("new");
    cmd
}

#[test]
fn creates_solo_relative_to_the_caller_without_loading_its_project() {
    let caller = tempfile::tempdir().unwrap();
    let root = caller.path();
    fs::write(root.join("package.json"), r#"{"scripts":{"new":"exit 1"}}"#).unwrap();
    fs::write(root.join("bunfig.toml"), "preload = ['./missing.ts']").unwrap();

    let out = new_app(root).arg("my salon").output().unwrap();
    assert!(out.status.success(), "{out:?}");
    let result: Value = serde_json::from_slice(&out.stdout).unwrap();
    let app = root.canonicalize().unwrap().join("my salon");
    assert_eq!(result["path"], app.to_str().unwrap());
    assert_eq!(result["mode"], "solo");
    assert_eq!(result["steps"][1], "bun install");
    assert!(app.join("src/app.ts").is_file());
    assert!(app.join("src/actions/availability.ts").is_file());
    assert!(!app.join("scripts/tenant.ts").exists());
}

#[test]
fn reports_generator_failure_and_preserves_the_destination() {
    let caller = tempfile::tempdir().unwrap();
    let file = caller.path().join("salon");
    fs::write(&file, "keep").unwrap();
    let out = new_app(caller.path()).arg("salon").output().unwrap();
    assert!(!out.status.success(), "{out:?}");
    assert!(out.stdout.is_empty());
    assert!(String::from_utf8_lossy(&out.stderr).contains("Destination already exists"));
    assert_eq!(fs::read_to_string(file).unwrap(), "keep");
}

#[cfg(unix)]
#[test]
fn finds_bun_on_the_callers_relative_path() {
    let caller = tempfile::tempdir().unwrap();
    let bin = caller.path().join("bin");
    fs::create_dir(&bin).unwrap();
    let bun = std::env::split_paths(&std::env::var_os("PATH").unwrap())
        .map(|dir| dir.join("bun"))
        .find(|path| path.is_file())
        .unwrap();
    std::os::unix::fs::symlink(bun.canonicalize().unwrap(), bin.join("bun")).unwrap();

    let out = new_app(caller.path())
        .env("PATH", "bin")
        .arg("salon")
        .output()
        .unwrap();
    assert!(out.status.success(), "{out:?}");
    assert!(caller.path().join("salon/src/app.ts").is_file());
}

#[test]
fn missing_bun_leaves_the_destination_untouched() {
    let caller = tempfile::tempdir().unwrap();
    let out = new_app(caller.path())
        .env("PATH", caller.path())
        .arg("salon")
        .output()
        .unwrap();
    assert!(!out.status.success());
    assert!(
        String::from_utf8_lossy(&out.stderr).contains("Bun"),
        "{out:?}"
    );
    assert!(!caller.path().join("salon").exists());
}

#[cfg(unix)]
#[test]
fn refuses_to_create_an_app_under_a_lossy_caller_path() {
    use std::{ffi::OsStr, os::unix::ffi::OsStrExt};

    let root = tempfile::tempdir().unwrap();
    let caller = root.path().join(OsStr::from_bytes(b"studio-\xff"));
    fs::create_dir(&caller).unwrap();
    let out = new_app(&caller).arg("salon").output().unwrap();
    assert!(!out.status.success(), "{out:?}");
    assert!(String::from_utf8_lossy(&out.stderr).contains("UTF-8"));
    assert_eq!(fs::read_dir(root.path()).unwrap().count(), 1);
    assert!(!caller.join("salon").exists());
}

#[test]
fn rejects_invalid_destinations_before_resolving_them() {
    let caller = tempfile::tempdir().unwrap();
    for destination in ["   ", " \u{feff} ", "-salon"] {
        let out = new_app(caller.path())
            .args(["--", destination])
            .output()
            .unwrap();
        assert!(!out.status.success(), "{out:?}");
        assert!(String::from_utf8_lossy(&out.stderr).contains("destination"));
        assert!(!caller.path().join(destination).exists());
    }
}

#[test]
fn accepts_a_name_that_only_rust_treats_as_blank() {
    let caller = tempfile::tempdir().unwrap();
    let out = new_app(caller.path()).arg("\u{85}").output().unwrap();
    assert!(out.status.success(), "{out:?}");
    assert!(caller.path().join("\u{85}/src/app.ts").is_file());
}

#[test]
fn creates_multi_with_tenant_commands_when_requested() {
    let caller = tempfile::tempdir().unwrap();
    let out = new_app(caller.path())
        .args(["salon", "--multi"])
        .output()
        .unwrap();
    assert!(out.status.success(), "{out:?}");
    let result: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(result["mode"], "multi");
    let app = caller.path().join("salon");
    assert!(app.join("src/actions/availability.ts").is_file());
    assert!(app.join("scripts/tenant.ts").is_file());
}

fn generate(root: &Path, args: &[&str]) -> std::path::PathBuf {
    let out = new_app(root).args(args).output().unwrap();
    assert!(out.status.success(), "{out:?}");
    root.canonicalize().unwrap().join(args[0])
}

fn studio(caller: &Path) -> Command {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_seemsfine"));
    cmd.current_dir(caller).arg("studio").env_clear();
    cmd
}

#[test]
fn adds_an_offline_studio_guide_to_a_solo_salon() {
    let caller = tempfile::tempdir().unwrap();
    let root = caller.path();
    let app = generate(root, &["my salon"]);
    let ui = app.join("studio");
    assert!(!ui.exists());
    let package = fs::read(app.join("package.json")).unwrap();
    let out = studio(root).arg("my salon").output().unwrap();
    assert!(out.status.success(), "{out:?}");
    let result: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(result["path"], ui.to_str().unwrap());
    assert_eq!(result["guide"], ui.join("README.md").to_str().unwrap());
    assert!(ui.join("README.md").is_file());
    assert!(ui.join("AGENTS.md").is_file());
    assert!(ui.join("main.tsx").is_file());
    assert!(
        ui.join("vendor/sparks-studiov2-0.2.0-6988e0f4.tgz")
            .is_file()
    );
    assert_eq!(fs::read(app.join("package.json")).unwrap(), package);
}

#[test]
fn studio_rejects_non_salon_projects_without_writing() {
    let caller = tempfile::tempdir().unwrap();
    let root = caller.path();
    fs::create_dir_all(root.join("src/actions")).unwrap();
    fs::write(root.join("src/app.ts"), "").unwrap();
    fs::write(root.join("src/actions/availability.ts"), "").unwrap();
    fs::write(root.join(".env"), "FINE_DEPLOYMENT_MODE=SOLO").unwrap();
    fs::write(root.join("package.json"), "{}").unwrap();
    let check_rejected = || {
        let out = studio(root).arg(".").output().unwrap();
        assert!(!out.status.success(), "{out:?}");
        assert!(out.stdout.is_empty());
        assert!(!root.join("studio").exists());
    };
    check_rejected();
    fs::write(
        root.join("package.json"),
        r#"{"dependencies":{"seemsfine":"*"}}"#,
    )
    .unwrap();
    fs::remove_file(root.join("src/actions/availability.ts")).unwrap();
    check_rejected();
}

#[test]
fn studio_requires_an_unambiguous_solo_mode() {
    let caller = tempfile::tempdir().unwrap();
    let app = generate(caller.path(), &["salon", "--multi"]);
    assert!(!app.join("studio").exists());
    for mode in [
        None,
        Some("TOKEN=secret"),
        Some("FINE_DEPLOYMENT_MODE=SOLO\nFINE_DEPLOYMENT_MODE=MULTI"),
    ] {
        if let Some(value) = mode {
            fs::write(app.join(".env"), value).unwrap();
        }
        let out = studio(&app).arg(".").output().unwrap();
        assert!(!out.status.success(), "{out:?}");
        let error = String::from_utf8_lossy(&out.stderr);
        assert!(
            error.contains("SOLO") && !error.contains("secret"),
            "{error}"
        );
        assert!(!app.join("studio").exists());
    }
}

#[test]
fn studio_refuses_an_existing_destination() {
    let caller = tempfile::tempdir().unwrap();
    let app = generate(caller.path(), &["salon"]);
    let ui = app.join("studio");
    fs::create_dir(&ui).unwrap();
    fs::write(ui.join("main.tsx"), "keep").unwrap();
    let out = studio(&app).arg(".").output().unwrap();
    assert!(!out.status.success(), "{out:?}");
    assert!(String::from_utf8_lossy(&out.stderr).contains(ui.to_str().unwrap()));
    assert_eq!(fs::read_to_string(ui.join("main.tsx")).unwrap(), "keep");
    assert_eq!(fs::read_dir(ui).unwrap().count(), 1);
}

#[cfg(target_os = "linux")]
#[test]
fn studio_rolls_back_a_partial_write() {
    let caller = tempfile::tempdir().unwrap();
    let app = generate(caller.path(), &["salon"]);
    // Force the larger tarball write to fail after the source files have been written.
    let out = Command::new("sh")
        .current_dir(&app)
        .args([
            "-c",
            r#"trap '' XFSZ; ulimit -f 64; exec "$0" studio ."#,
            env!("CARGO_BIN_EXE_seemsfine"),
        ])
        .output()
        .unwrap();
    assert!(!out.status.success(), "{out:?}");
    assert!(
        String::from_utf8_lossy(&out.stderr).contains("File too large"),
        "{out:?}"
    );
    assert!(!app.join("studio").exists());
}

#[test]
fn studio_ignores_unrelated_settings_mentioning_the_mode() {
    let caller = tempfile::tempdir().unwrap();
    let app = generate(caller.path(), &["salon"]);
    fs::write(
        app.join(".env"),
        "OTHER_FINE_DEPLOYMENT_MODE=MULTI\nFINE_DEPLOYMENT_MODE=SOLO\nCOMMENT=FINE_DEPLOYMENT_MODE",
    )
    .unwrap();
    let out = studio(&app).arg(".").output().unwrap();
    assert!(out.status.success(), "{out:?}");
}

#[cfg(unix)]
#[test]
fn studio_leaves_a_symlink_destination_untouched() {
    let caller = tempfile::tempdir().unwrap();
    let app = generate(caller.path(), &["salon"]);
    let other = tempfile::tempdir().unwrap();
    std::os::unix::fs::symlink(other.path(), app.join("studio")).unwrap();
    let out = studio(&app).arg(".").output().unwrap();
    assert!(!out.status.success(), "{out:?}");
    assert!(app.join("studio").is_symlink());
    assert_eq!(fs::read_dir(other.path()).unwrap().count(), 0);
}
