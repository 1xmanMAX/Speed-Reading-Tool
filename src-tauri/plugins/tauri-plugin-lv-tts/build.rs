const COMMANDS: &[&str] = &["speak", "stop", "voices", "register_listener", "remove_listener", "vibrate", "copy_uri", "notify_pixpin", "insets", "system_bars", "open_in_pixpin", "keep_awake", "open_document"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .ios_path("ios")
        .build();
}
