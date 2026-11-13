#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{path::PathBuf, process::Command};

#[cfg(windows)]
fn start_bluebottle() -> std::io::Result<()> {
    use std::os::windows::process::CommandExt;
    let executable = std::env::current_exe()?;
    let local = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let script = executable
        .ancestors()
        .chain(local.ancestors())
        .map(|path| path.join("BlueBottle-Background").join("start.ps1"))
        .find(|path| path.is_file())
        .ok_or_else(|| std::io::Error::new(std::io::ErrorKind::NotFound, "BlueBottle-Background/start.ps1"))?;
    Command::new("pwsh.exe")
        .args(["-NoLogo", "-NoProfile", "-NonInteractive", "-File"])
        .arg(script)
        .args(["-OwnerPid", &std::process::id().to_string()])
        .creation_flags(0x08000000)
        .spawn()?;
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![open_obs_url])
        .plugin(tauri_plugin_http::init())
        .setup(|_| {
            #[cfg(windows)]
            if let Err(error) = start_bluebottle() {
                eprintln!("BlueBottle: {error}");
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("failed to start ZHCKT Overlay App");
}

#[tauri::command]
fn open_obs_url(url: String) -> Result<(), String> {
    if !url.starts_with("http://127.0.0.1:3000/overlay") || url.chars().any(|c| c.is_control()) {
        return Err("Only the local OBS overlay can be opened.".into());
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        Command::new("rundll32.exe").args(["url.dll,FileProtocolHandler", &url])
            .creation_flags(0x08000000).spawn().map_err(|error| error.to_string())?;
    }
    Ok(())
}
