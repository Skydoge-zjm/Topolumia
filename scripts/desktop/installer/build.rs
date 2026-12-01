use std::{
    env, fs,
    path::{Path, PathBuf},
};

fn resource_path(path: &Path) -> String {
    println!("cargo:rerun-if-changed={}", path.display());
    path.to_str()
        .expect("Unicode resource path")
        .replace('\\', "/")
}

fn main() {
    println!("cargo:rerun-if-env-changed=TOPOLUMIA_SETUP_RESOURCES");
    let project = PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").unwrap());
    let output = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let manifest = resource_path(&project.join("installer.manifest"));
    let mut resources = format!("#pragma code_page(65001)\n1 24 \"{manifest}\"\n");
    if let Some(stage) = env::var_os("TOPOLUMIA_SETUP_RESOURCES").map(PathBuf::from) {
        let icon = resource_path(&stage.join("setup.ico"));
        let core = resource_path(&stage.join("core.exe"));
        let config = resource_path(&stage.join("setup.json"));
        let window_icon = resource_path(&stage.join("window-icon.rgba"));
        resources.push_str(&format!(
            "1 ICON \"{icon}\"\n102 RCDATA \"{config}\"\n103 RCDATA \"{window_icon}\"\n"
        ));
        if stage.join("core.exe").is_file() {
            resources.push_str(&format!("101 RCDATA \"{core}\"\n"));
        }
    }
    let script = output.join("setup.rc");
    fs::write(&script, resources).expect("write Windows resources");
    embed_resource::compile(script, embed_resource::NONE)
        .manifest_required()
        .expect("compile Windows resources");
}
