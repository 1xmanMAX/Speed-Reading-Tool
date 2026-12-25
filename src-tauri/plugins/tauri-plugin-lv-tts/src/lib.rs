//! Voz nativa para Android e iOS: el WebView de Android no implementa `speechSynthesis`
//! y el de iOS lo calla con el interruptor de silencio, así que los comandos
//! `plugin:lv-tts|speak|stop|voices…` se reenvían al plugin Kotlin o Swift.

use tauri::{
    plugin::{Builder, TauriPlugin},
    Runtime,
};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_lv_tts);

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("lv-tts")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _api.register_android_plugin("com.lecturaveloz.tts", "TtsPlugin")?;
            #[cfg(target_os = "ios")]
            _api.register_ios_plugin(init_plugin_lv_tts)?;
            Ok(())
        })
        .build()
}
