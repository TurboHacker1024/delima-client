fn main() {
    println!("cargo:rerun-if-env-changed=DELIMA_UPDATER_PUBKEY");
    tauri_build::build();
}
