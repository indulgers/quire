fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("ios") {
        println!("cargo:rerun-if-changed=ios-overlay/Outgoing.m");
        cc::Build::new()
            .file("ios-overlay/Outgoing.m")
            .flag("-fobjc-arc")
            .compile("quire_outgoing");
        println!("cargo:rustc-link-lib=framework=UIKit");
    }
    tauri_build::build()
}
