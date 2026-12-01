#![windows_subsystem = "windows"]

mod install;
mod ui;

use install::{Failure, Setup, Uninstall};
use std::{env, ffi::OsString, sync::Arc};

#[derive(Debug, Default)]
struct Arguments {
    silent: bool,
    uninstall: bool,
    destination: Option<OsString>,
    desktop_shortcut: Option<bool>,
}

fn arguments() -> Result<Arguments, Failure> {
    let mut options = Arguments::default();
    let mut args = env::args_os().skip(1);
    while let Some(arg) = args.next() {
        match arg.to_str() {
            Some("/S") => options.silent = true,
            Some("--uninstall") => options.uninstall = true,
            Some("--install-dir") => {
                options.destination = Some(args.next().ok_or(Failure::Destination)?);
            }
            Some("--desktop-shortcut") => options.desktop_shortcut = Some(true),
            Some("--no-desktop-shortcut") => options.desktop_shortcut = Some(false),
            _ => return Err(Failure::System("Unrecognized setup argument.".into())),
        }
    }
    Ok(options)
}

fn main() {
    let options = arguments();
    let silent = options.as_ref().map_or_else(
        |_| env::args_os().any(|arg| arg == "/S"),
        |options| options.silent,
    );
    let language = ui::Language::detect();
    let result = options.and_then(|options| run(options, language));
    if let Err(failure) = result {
        eprintln!("{}", language.failure(&failure));
        if !silent {
            rfd::MessageDialog::new()
                .set_title("Topolumia")
                .set_description(language.failure(&failure))
                .set_level(rfd::MessageLevel::Error)
                .show();
        }
        std::process::exit(failure.code());
    }
}

fn run(options: Arguments, language: ui::Language) -> Result<(), Failure> {
    if options.uninstall {
        return ui::run_uninstall(Arc::new(Uninstall::load()?), language);
    }
    let setup = Setup::load()?;
    let installed = setup.installed()?;
    let destination = options
        .destination
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| {
            installed
                .as_ref()
                .map_or_else(|| setup.default_path(), |app| app.directory.clone())
        });
    let desktop_shortcut = options
        .desktop_shortcut
        .unwrap_or_else(|| installed.as_ref().is_none_or(|app| app.desktop_shortcut));
    let text = destination.to_str().ok_or(Failure::Destination)?.to_owned();
    if options.silent {
        let prepared = setup.prepare(&text, desktop_shortcut)?;
        setup.install(&prepared)?;
        return Ok(());
    }
    ui::run(Arc::new(setup), installed, text, desktop_shortcut, language)
}
