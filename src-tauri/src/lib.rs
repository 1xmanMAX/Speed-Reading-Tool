//! Lectura Veloz – native shell.
//!
//! Quick read ("lectura rápida") entry points, all ending in the same
//! `deliver()` call that shows the window and emits to the frontend:
//! * Global shortcut CmdOrCtrl+Alt+R (desktop): reads the clipboard now.
//! * Deep link `lecturaveloz://clipboard` (or `lecturaveloz://read`): waits up
//!   to ~3 s for the clipboard to change (PixPin copies OCR text right before
//!   opening the link), then reads it.
//! * Deep link `lecturaveloz://read?text=...`: reads the given text directly.
//! * iOS: documentos abiertos desde Archivos, «Abrir en» o Compartir. El sistema los
//!   copia al buzón de la app y manda su URL `file://` (ver `deliver_files`).
//!
//! Events emitted to the frontend:
//! * `"quick-read"`       payload: `String` (the text)
//! * `"quick-read-image"` payload: `String` (`data:image/png;base64,...`, desktop only)
//! * `"open-files"`       payload: `[{path, name}]` (iOS); se leen con `pixpin_read_file`
//!
//! * `"reader-cmd"`       payload: `String`, one of `toggle`, `faster`,
//!   `slower`, `next`, `prev`, `float`, `voice` (desktop global shortcuts
//!   CmdOrCtrl+Alt+Space/Up/Down/Right/Left/F/V; emitted to window `main`
//!   without focusing it)
//!
//! Because a cold start via deep link can fire before the page has attached
//! its listeners, the frontend should call the `quick_read_ready` command once
//! after registering listeners; it returns the pending item (if any).

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime, Url};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_deep_link::DeepLinkExt;

const SCHEME: &str = "lecturaveloz";
const POLL_INTERVAL: Duration = Duration::from_millis(250);
/// 12 * 250 ms = 3 s. En iOS una sola lectura: cada una puede sacar el aviso «¿Permitir
/// pegar?» y allí no hay PixPin que vaya a cambiar el portapapeles.
const POLL_STEPS: u32 = if cfg!(target_os = "ios") { 0 } else { 12 };
/// iOS no deja leer el portapapeles hasta que la app está activa, y el enlace llega antes.
const IOS_CLIPBOARD_DELAY: Duration = Duration::from_millis(700);

/// Item returned by `quick_read_ready` for a quick read that arrived before
/// the frontend was listening.
#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum QuickRead {
    Text {
        text: String,
    },
    #[allow(dead_code)] // only constructed on desktop
    Image {
        #[serde(rename = "dataUrl")]
        data_url: String,
    },
    /// Documento enviado por PixPin (`lecturaveloz://pixpin/abrir?...`) o por PinDesk
    /// (`lecturaveloz://pindesk/abrir?...`, el nombre nuevo desde el 1-nov-2026).
    Pixpin {
        url: String,
    },
    /// Documentos abiertos desde otra app en iOS.
    #[cfg_attr(not(target_os = "ios"), allow(dead_code))]
    Files {
        files: Vec<OpenedFile>,
    },
}

/// Un documento que el sistema ha pedido abrir: `path` se lee con `pixpin_read_file`.
#[derive(Clone, Debug, PartialEq, Serialize)]
struct OpenedFile {
    path: String,
    name: String,
}

/// Ficheros que PixPin (o el sistema, en iOS) ha pedido abrir: solo esos se pueden leer
/// con `pixpin_read_file` (además de la caché propia en Android).
#[derive(Default)]
struct PixpinState {
    allowed: Mutex<std::collections::HashSet<PathBuf>>,
}

/// Clipboard content as read from the system.
enum Clip {
    Text(String),
    #[cfg(desktop)]
    Image(tauri::image::Image<'static>),
}

/// Cheap identity of a clipboard content, used to detect changes.
#[derive(Clone, PartialEq, Eq)]
enum Fingerprint {
    Text(String),
    #[cfg(desktop)]
    Image(u32, u32, u64),
}

impl Clip {
    fn fingerprint(&self) -> Fingerprint {
        match self {
            Clip::Text(t) => Fingerprint::Text(t.clone()),
            #[cfg(desktop)]
            Clip::Image(img) => {
                use std::hash::{Hash, Hasher};
                let mut h = std::collections::hash_map::DefaultHasher::new();
                img.rgba().hash(&mut h);
                Fingerprint::Image(img.width(), img.height(), h.finish())
            }
        }
    }
}

#[derive(Default)]
struct QuickState {
    /// Fingerprint of the last content delivered to the frontend.
    last: Mutex<Option<Fingerprint>>,
    /// Set once the frontend calls `quick_read_ready`.
    ready: AtomicBool,
    /// Last item delivered before the frontend was ready.
    pending: Mutex<Option<QuickRead>>,
    /// Prevents overlapping clipboard polls from repeated deep links.
    polling: AtomicBool,
}

/// Reads plain text from the clipboard (ignores empty/whitespace-only text).
fn clipboard_text<R: Runtime>(app: &AppHandle<R>) -> Option<String> {
    app.clipboard()
        .read_text()
        .ok()
        .filter(|t| !t.trim().is_empty())
}

/// Reads the clipboard: text first, then (desktop only) an image.
fn read_clip<R: Runtime>(app: &AppHandle<R>) -> Option<Clip> {
    if let Some(text) = clipboard_text(app) {
        return Some(Clip::Text(text));
    }
    #[cfg(desktop)]
    if let Ok(img) = app.clipboard().read_image() {
        if img.width() > 0 && img.height() > 0 {
            return Some(Clip::Image(img.to_owned()));
        }
    }
    None
}

#[cfg(desktop)]
fn png_data_url(img: &tauri::image::Image<'_>) -> Option<String> {
    use base64::Engine as _;
    let mut buf = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut buf, img.width(), img.height());
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        enc.set_compression(png::Compression::Fast);
        let mut writer = enc.write_header().ok()?;
        writer.write_image_data(img.rgba()).ok()?;
    }
    Some(format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(&buf)
    ))
}

fn focus_main<R: Runtime>(app: &AppHandle<R>) {
    #[cfg(desktop)]
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
    #[cfg(mobile)]
    let _ = app;
}

/// Shows the window and sends the content to the frontend.
fn deliver<R: Runtime>(app: &AppHandle<R>, clip: Clip) {
    let state = app.state::<QuickState>();
    *state.last.lock().unwrap() = Some(clip.fingerprint());

    let item = match clip {
        Clip::Text(text) => QuickRead::Text { text },
        #[cfg(desktop)]
        Clip::Image(img) => match png_data_url(&img) {
            Some(data_url) => QuickRead::Image { data_url },
            None => return,
        },
    };

    focus_main(app);
    if !state.ready.load(Ordering::SeqCst) {
        *state.pending.lock().unwrap() = Some(item.clone());
    }
    let _ = match item {
        QuickRead::Text { text } => app.emit("quick-read", text),
        QuickRead::Image { data_url } => app.emit("quick-read-image", data_url),
        QuickRead::Pixpin { url } => app.emit("pixpin-open", url),
        QuickRead::Files { files } => app.emit("open-files", files),
    };
}

/// Carpetas donde iOS deja la copia de un documento abierto desde otra app: `Documents/Inbox`
/// o, según la versión y la app de origen, `tmp/<identificador>-Inbox`. Solo las que existen.
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
fn inbox_dirs(documents: Option<PathBuf>, temp: Option<PathBuf>, identifier: &str) -> Vec<PathBuf> {
    [
        documents.map(|d| d.join("Inbox")),
        temp.map(|d| d.join(format!("{identifier}-Inbox"))),
    ]
    .into_iter()
    .flatten()
    .filter_map(|d| d.canonicalize().ok())
    .collect()
}

/// ¿`path` (canónica) está dentro de alguna de esas carpetas?
fn is_inside(path: &Path, dirs: &[PathBuf]) -> bool {
    dirs.iter().any(|d| path != d && path.starts_with(d))
}

/// El buzón de la app; vacío fuera de iOS (allí nunca se borra lo que abre el usuario).
fn app_inbox<R: Runtime>(app: &AppHandle<R>) -> Vec<PathBuf> {
    #[cfg(target_os = "ios")]
    return inbox_dirs(
        app.path().document_dir().ok(),
        app.path().temp_dir().ok(),
        &app.config().identifier,
    );
    #[cfg(not(target_os = "ios"))]
    {
        let _ = app;
        Vec::new()
    }
}

/// Los documentos que hay ahora en el buzón, por nombre.
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
fn inbox_files(dirs: &[PathBuf]) -> Vec<PathBuf> {
    let mut files: Vec<PathBuf> = dirs
        .iter()
        .filter_map(|d| std::fs::read_dir(d).ok())
        .flatten()
        .filter_map(|e| e.ok()?.path().canonicalize().ok())
        .filter(|p| p.is_file() && !p.file_name().is_some_and(|n| n.to_string_lossy().starts_with('.')))
        .collect();
    files.sort();
    files
}

/// Autoriza la lectura de estos documentos y devuelve los que hay que anunciar. Uno del
/// buzón ya anunciado y sin leer no se repite: puede llegar por la URL y por el repaso
/// que hace `quick_read_ready`.
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
fn authorize_files(
    allowed: &mut std::collections::HashSet<PathBuf>,
    paths: Vec<PathBuf>,
    inbox: &[PathBuf],
) -> Vec<OpenedFile> {
    let mut files = Vec::new();
    for path in paths {
        let Ok(canon) = path.canonicalize() else {
            eprintln!("No se encontró el documento abierto: {}", path.display());
            continue;
        };
        if !canon.is_file() {
            continue; // p. ej. una carpeta o un paquete
        }
        let is_new = allowed.insert(canon.clone());
        if !is_new && is_inside(&canon, inbox) {
            continue;
        }
        files.push(OpenedFile {
            name: canon.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
            path: canon.to_string_lossy().into_owned(),
        });
    }
    files
}

/// Guarda documentos para cuando la interfaz esté lista. iOS manda una URL por llamada:
/// si se abren varios a la vez, se juntan.
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
fn queue_files(pending: &mut Option<QuickRead>, new: Vec<OpenedFile>) {
    if let Some(QuickRead::Files { files }) = pending {
        files.extend(new);
    } else {
        *pending = Some(QuickRead::Files { files: new });
    }
}

/// iOS: documentos abiertos desde Archivos, «Abrir en» o Compartir. Cada uno se entrega una
/// sola vez, por el evento o por `quick_read_ready`: su copia se borra al leerla.
#[cfg(target_os = "ios")]
fn deliver_files<R: Runtime>(app: &AppHandle<R>, paths: Vec<PathBuf>) {
    let inbox = app_inbox(app);
    let files = authorize_files(&mut app.state::<PixpinState>().allowed.lock().unwrap(), paths, &inbox);
    if files.is_empty() {
        return;
    }
    let state = app.state::<QuickState>();
    // `quick_read_ready` marca `ready` con este mismo candado: no se pierde ni se repite.
    let mut pending = state.pending.lock().unwrap();
    if !state.ready.load(Ordering::SeqCst) {
        queue_files(&mut pending, files);
        return;
    }
    drop(pending);
    let _ = app.emit("open-files", files);
}

/// PixPin pide abrir un documento en una posición: se autoriza la lectura de ese
/// fichero (escritorio) y se entrega el enlace completo a la interfaz.
fn deliver_pixpin<R: Runtime>(app: &AppHandle<R>, url: &Url) {
    if let Some((_, ruta)) = url.query_pairs().find(|(k, _)| k == "ruta") {
        let path = std::path::PathBuf::from(ruta.as_ref());
        if let Ok(canon) = path.canonicalize() {
            if canon.is_file() {
                app.state::<PixpinState>().allowed.lock().unwrap().insert(canon);
            }
        }
    }
    let state = app.state::<QuickState>();
    let item = QuickRead::Pixpin { url: url.to_string() };
    focus_main(app);
    if !state.ready.load(Ordering::SeqCst) {
        *state.pending.lock().unwrap() = Some(item.clone());
    }
    let _ = app.emit("pixpin-open", url.to_string());
}

const MAX_PIXPIN_FILE: u64 = 300 * 1024 * 1024;

/// Lee un documento enviado por PixPin o abierto desde otra app en iOS. Solo se permiten
/// los ficheros autorizados por un enlace `lecturaveloz://pixpin/abrir` o por el sistema, y
/// la caché de la app (Android copia ahí el documento compartido). La copia del buzón de
/// iOS se borra al leerla.
#[tauri::command]
fn pixpin_read_file<R: Runtime>(
    app: AppHandle<R>,
    state: tauri::State<'_, PixpinState>,
    path: String,
) -> Result<tauri::ipc::Response, String> {
    let canon = PathBuf::from(&path)
        .canonicalize()
        .map_err(|e| format!("No se encontró el documento ({path}): {e}"))?;
    let cache = app.path().app_cache_dir().ok();
    let in_cache = cache
        .as_ref()
        .and_then(|d| d.canonicalize().ok())
        .is_some_and(|d| canon.starts_with(d));
    let allowed = in_cache || state.allowed.lock().unwrap().contains(&canon);
    if !allowed {
        return Err(format!(
            "Este documento no se abrió desde otra app ({}; caché: {}).",
            canon.display(),
            cache.map(|d| d.display().to_string()).unwrap_or_else(|| "desconocida".into())
        ));
    }
    let result = read_document(&canon, MAX_PIXPIN_FILE);
    if is_inside(&canon, &app_inbox(&app)) {
        // También si falló: si no, se volvería a ofrecer en cada arranque.
        let _ = std::fs::remove_file(&canon);
        state.allowed.lock().unwrap().remove(&canon);
    }
    result.map(tauri::ipc::Response::new)
}

fn read_document(path: &Path, max: u64) -> Result<Vec<u8>, String> {
    let meta = std::fs::metadata(path)
        .map_err(|e| format!("No se pudo mirar el documento ({}): {e}", path.display()))?;
    if !meta.is_file() {
        return Err(format!("{} no es un archivo.", path.display()));
    }
    if meta.len() > max {
        return Err(format!(
            "El documento es demasiado grande ({} MB; máximo {} MB).",
            meta.len() / (1024 * 1024),
            max / (1024 * 1024)
        ));
    }
    std::fs::read(path).map_err(|e| format!("No se pudo leer el documento ({}): {e}", path.display()))
}

/// Progreso de lectura que se devuelve a PixPin (mueve su marcador verde 🟢).
#[derive(serde::Deserialize)]
#[allow(dead_code)] // en móvil la sincronización va por el plugin nativo
struct PixpinProgress {
    doc: String,
    ruta: Option<String>,
    tipo: String,
    pagina: u32,
    frac: f64,
    fraccion: f64,
    t: u64,
    /// Quién mandó el documento: `pindesk` (el anfitrión nuevo) o `pixpin` (el de
    /// antes, o nada si el libro se abrió antes de saberlo).
    #[serde(default)]
    origen: Option<String>,
}

/// El enlace al que se devuelve el punto en escritorio: `pindesk://` si el
/// documento llegó con el anfitrión nuevo (un PC que ya es PinDesk), y el
/// `pixpinmax://` de siempre si llegó con el de antes (un PC sin actualizar no
/// conoce `pindesk:`; el nuevo entiende los dos).
#[allow(dead_code)] // solo se usa en escritorio
fn enlace_de_vuelta(origen: Option<&str>) -> &'static str {
    match origen {
        Some("pindesk") => "pindesk://lectura-veloz",
        _ => "pixpinmax://lectura-veloz",
    }
}

/// Escritorio: abre `pindesk://lectura-veloz?...` (o `pixpinmax://`, ver
/// [`enlace_de_vuelta`]) para que PixPin actualice su
/// marcador en segundo plano (sin pasar al frente).
#[tauri::command]
fn pixpin_sync<R: Runtime>(app: AppHandle<R>, progress: PixpinProgress) -> Result<(), String> {
    #[cfg(desktop)]
    {
        use tauri_plugin_opener::OpenerExt;
        let clamp = |v: f64| if v.is_finite() { v.clamp(0.0, 1.0) } else { 0.0 };
        let mut url =
            Url::parse(enlace_de_vuelta(progress.origen.as_deref())).map_err(|e| e.to_string())?;
        {
            let mut q = url.query_pairs_mut();
            q.append_pair("v", "1")
                .append_pair("doc", &progress.doc)
                .append_pair("tipo", if progress.tipo == "pdf" { "pdf" } else { "texto" })
                .append_pair("pagina", &progress.pagina.to_string())
                .append_pair("frac", &format!("{:.4}", clamp(progress.frac)))
                .append_pair("fraccion", &format!("{:.4}", clamp(progress.fraccion)))
                .append_pair("t", &progress.t.to_string());
            if let Some(ruta) = progress.ruta.as_deref() {
                q.append_pair("ruta", ruta);
            }
        }
        app.opener()
            .open_url(url.as_str(), None::<&str>)
            .map_err(|e| e.to_string())
    }
    #[cfg(mobile)]
    {
        let _ = (app, progress);
        Err("En el móvil la sincronización usa el plugin nativo.".into())
    }
}

/// Carpeta de la caché donde se deja el documento que se abre en PixPin
/// (en Android la comparte el FileProvider del plugin `lv-tts`: `abrir-en-pixpin/`).
const PIXPIN_STAGE_DIR: &str = "abrir-en-pixpin";

/// Un nombre de archivo seguro: sin carpetas, sin caracteres raros y con extensión.
fn safe_file_name(raw: &str) -> String {
    let base = raw.rsplit(['/', '\\']).next().unwrap_or("");
    let clean: String = base
        .chars()
        .map(|c| if c.is_control() || "<>:\"|?*".contains(c) { '_' } else { c })
        .collect();
    let clean = clean.trim().trim_matches('.').to_string();
    let clean: String = clean.chars().take(120).collect();
    if clean.is_empty() { "documento.txt".into() } else { clean }
}

/// «Abrir en PixPin», paso 1: guarda en la caché el documento del libro (el cuerpo de
/// la petición, tal cual) y devuelve su ruta. Cabecera `x-name`: el nombre (codificado
/// como URL). Cada vez se vacía la carpeta: solo vive el último documento.
#[tauri::command]
fn pixpin_stage_file<R: Runtime>(app: AppHandle<R>, request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Falta el documento.".into());
    };
    if bytes.len() as u64 > MAX_PIXPIN_FILE {
        return Err(format!("El documento es demasiado grande (máximo {} MB).", MAX_PIXPIN_FILE / (1024 * 1024)));
    }
    let name = request
        .headers()
        .get("x-name")
        .and_then(|v| v.to_str().ok())
        .map(percent_decode)
        .unwrap_or_default();
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| format!("No hay carpeta de caché: {e}"))?
        .join(PIXPIN_STAGE_DIR);
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).map_err(|e| format!("No se pudo preparar la carpeta ({}): {e}", dir.display()))?;
    let path = dir.join(safe_file_name(&name));
    std::fs::write(&path, bytes).map_err(|e| format!("No se pudo guardar el documento ({}): {e}", path.display()))?;
    Ok(path.to_string_lossy().into_owned())
}

/// Descodifica `%XX` (UTF-8); lo que no se entiende se deja como está.
fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Some(v) = std::str::from_utf8(&b[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// «Abrir en PixPin», paso 2 (escritorio): `pixpinmax://abrir?ruta=…&pagina=N`, el
/// mismo «Abrir con PixPin» de su menú: el lector de PixPin con sus marcas. Solo
/// rutas que mandó PixPin o que se acaban de preparar con `pixpin_stage_file`.
#[tauri::command]
fn pixpin_open<R: Runtime>(
    app: AppHandle<R>,
    state: tauri::State<'_, PixpinState>,
    ruta: String,
    pagina: Option<u32>,
) -> Result<(), String> {
    let canon = std::path::PathBuf::from(&ruta)
        .canonicalize()
        .map_err(|e| format!("No se encontró el documento ({ruta}): {e}"))?;
    let staged = app
        .path()
        .app_cache_dir()
        .ok()
        .and_then(|d| d.join(PIXPIN_STAGE_DIR).canonicalize().ok())
        .is_some_and(|d| canon.starts_with(d));
    if !staged && !state.allowed.lock().unwrap().contains(&canon) {
        return Err("Ese documento no se puede mandar a PixPin.".into());
    }
    #[cfg(desktop)]
    {
        use tauri_plugin_opener::OpenerExt;
        let shown = canon.to_string_lossy();
        let shown = shown.strip_prefix(r"\\?\").unwrap_or(&shown).to_string();
        let mut url = Url::parse("pixpinmax://abrir").map_err(|e| e.to_string())?;
        {
            let mut q = url.query_pairs_mut();
            q.append_pair("ruta", &shown);
            if let Some(p) = pagina.filter(|p| *p >= 1) {
                q.append_pair("pagina", &p.to_string());
            }
        }
        app.opener()
            .open_url(url.as_str(), None::<&str>)
            .map_err(|e| format!("No se pudo abrir PixPin. ¿Está instalada? ({e})"))
    }
    #[cfg(mobile)]
    {
        let _ = (pagina, canon);
        Err("En el móvil se abre con el plugin nativo (open_in_pixpin).".into())
    }
}

/// Immediate quick read (global shortcut): whatever is in the clipboard now.
#[cfg(desktop)]
fn quick_read_now<R: Runtime>(app: &AppHandle<R>) {
    if let Some(clip) = read_clip(app) {
        deliver(app, clip);
    }
}

/// Deep-link quick read: wait up to 3 s for the clipboard to differ from what
/// we delivered last time (or to be non-empty, the first time); if it never
/// changes, deliver whatever is there at the end (re-reading the same text).
fn quick_read_waiting<R: Runtime>(app: &AppHandle<R>) {
    let state = app.state::<QuickState>();
    if state.polling.swap(true, Ordering::SeqCst) {
        return; // a poll is already running
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let state = app.state::<QuickState>();
        let last = state.last.lock().unwrap().clone();
        let mut delivered = false;
        let mut unchanged = None;
        if cfg!(target_os = "ios") {
            std::thread::sleep(IOS_CLIPBOARD_DELAY);
        }
        for step in 0..=POLL_STEPS {
            unchanged = read_clip(&app);
            if let Some(clip) = unchanged.take() {
                if last.as_ref() != Some(&clip.fingerprint()) {
                    deliver(&app, clip);
                    delivered = true;
                    break;
                }
                unchanged = Some(clip);
            }
            if step < POLL_STEPS {
                std::thread::sleep(POLL_INTERVAL);
            }
        }
        if !delivered {
            if let Some(clip) = unchanged {
                deliver(&app, clip);
            } else {
                focus_main(&app);
            }
        }
        state.polling.store(false, Ordering::SeqCst);
    });
}

/// Órdenes aceptadas por `lecturaveloz://control/<orden>` (las mismas que los atajos globales).
const CONTROL_CMDS: &[&str] = &["toggle", "faster", "slower", "next", "prev", "float", "voice"];

/// Las rutas de las URL `file://` (con los `%XX` ya descodificados).
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
fn file_paths(urls: &[Url]) -> Vec<PathBuf> {
    urls.iter()
        .filter(|u| u.scheme() == "file")
        .filter_map(|u| u.to_file_path().ok())
        .collect()
}

fn handle_urls<R: Runtime>(app: &AppHandle<R>, urls: Vec<Url>) {
    #[cfg(target_os = "ios")]
    {
        // Lo busca scripts/ios-simulador.sh. Sin el contenido del enlace.
        #[cfg(debug_assertions)]
        for url in &urls {
            eprintln!("[lectura-veloz] enlace recibido: {}://{}", url.scheme(), url.host_str().unwrap_or(""));
        }
        deliver_files(app, file_paths(&urls));
    }
    for url in urls {
        if url.scheme() != SCHEME {
            continue;
        }
        // `lecturaveloz://read?text=...` → read that text directly.
        if let Some((_, text)) = url.query_pairs().find(|(k, _)| k == "text") {
            if !text.trim().is_empty() {
                deliver(app, Clip::Text(text.into_owned()));
                continue;
            }
        }
        // `lecturaveloz://clipboard`, `lecturaveloz://read`, `lecturaveloz:` …
        match url.host_str().unwrap_or("") {
            "" | "clipboard" | "read" => quick_read_waiting(app),
            // `lecturaveloz://pindesk/abrir?...` (PinDesk, desde el 1-nov-2026) o
            // `lecturaveloz://pixpin/abrir?...` (el de antes) → documento enviado por PixPin
            // (en iOS no existen, y el enlace autorizaría a leer la ruta que trae)
            "pindesk" | "pixpin" if !cfg!(target_os = "ios") => deliver_pixpin(app, &url),
            // `lecturaveloz://control/<orden>` → controla el lector sin robar el foco
            // (pensado para scripts de PixPin, AutoHotkey, accesos directos…).
            "control" => {
                let cmd = url.path().trim_matches('/');
                if CONTROL_CMDS.contains(&cmd) {
                    #[cfg(desktop)]
                    reader_cmd(app, cmd);
                    #[cfg(mobile)]
                    let _ = app.emit_to("main", "reader-cmd", cmd.to_string());
                }
            }
            _ => focus_main(app),
        }
    }
}

#[tauri::command]
fn read_clipboard(app: AppHandle) -> Option<String> {
    clipboard_text(&app)
}

/// Called by the frontend once its listeners are attached. Returns a quick
/// read that arrived earlier (e.g. app cold-started by a deep link).
#[tauri::command]
fn quick_read_ready<R: Runtime>(app: AppHandle<R>, state: tauri::State<'_, QuickState>) -> Option<QuickRead> {
    let item = {
        let mut pending = state.pending.lock().unwrap();
        state.ready.store(true, Ordering::SeqCst);
        pending.take()
    };
    #[cfg(target_os = "ios")]
    let item = item.or_else(|| {
        // Lo que quedó en el buzón sin leer: tao no entrega la URL con la que se arrancó la
        // app si iOS usa «escenas» (obligatorias con el SDK de iOS 27), pero la copia está.
        let inbox = app_inbox(&app);
        let mut allowed = app.state::<PixpinState>().inner().allowed.lock().unwrap();
        let files = authorize_files(&mut allowed, inbox_files(&inbox), &inbox);
        (!files.is_empty()).then_some(QuickRead::Files { files })
    });
    #[cfg(not(target_os = "ios"))]
    let _ = app;
    item
}

/// Window geometry saved before entering mini mode, restored on exit.
#[cfg(desktop)]
#[derive(Clone, Copy)]
struct SavedWindow {
    position: tauri::PhysicalPosition<i32>,
    size: tauri::PhysicalSize<u32>,
    maximized: bool,
    fullscreen: bool,
    decorated: bool,
}

/// Saved geometry per window label (desktop only; empty on mobile).
#[derive(Default)]
struct MiniState {
    #[cfg(desktop)]
    saved: Mutex<std::collections::HashMap<String, SavedWindow>>,
}

#[cfg(desktop)]
const MINI_SIZE: (f64, f64) = (460.0, 170.0);
#[cfg(desktop)]
const MINI_MIN_SIZE: (f64, f64) = (260.0, 90.0);
/// Largest mini window (logical px), for both edge dragging and `mini_resize`.
#[cfg(desktop)]
const MINI_MAX_SIZE: (f64, f64) = (1200.0, 500.0);
/// Must match `minWidth`/`minHeight` in tauri.conf.json.
#[cfg(desktop)]
const NORMAL_MIN_SIZE: (f64, f64) = (380.0, 560.0);
#[cfg(desktop)]
const MINI_MARGIN: f64 = 24.0;

/// Floating mini-reader: `enabled = true` turns the window into a small,
/// frameless, always-on-top player at the bottom-right of the current
/// monitor's work area; `false` restores the previous geometry.
/// Returns whether mini mode is now active (always `false` on mobile).
#[tauri::command]
fn set_mini_mode(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, MiniState>,
    enabled: bool,
) -> Result<bool, String> {
    #[cfg(desktop)]
    {
        use tauri::{LogicalSize, PhysicalPosition, PhysicalSize};
        let e = |err: tauri::Error| err.to_string();
        let label = window.label().to_string();

        if enabled {
            {
                let mut saved = state.saved.lock().unwrap();
                // Already mini: keep the original geometry, just re-place.
                if !saved.contains_key(&label) {
                    saved.insert(
                        label.clone(),
                        SavedWindow {
                            position: window.outer_position().map_err(e)?,
                            size: window.inner_size().map_err(e)?,
                            maximized: window.is_maximized().unwrap_or(false),
                            fullscreen: window.is_fullscreen().unwrap_or(false),
                            decorated: window.is_decorated().unwrap_or(true),
                        },
                    );
                }
            }

            if window.is_fullscreen().unwrap_or(false) {
                window.set_fullscreen(false).map_err(e)?;
            }
            if window.is_maximized().unwrap_or(false) {
                window.unmaximize().map_err(e)?;
            }
            window.set_decorations(false).map_err(e)?;
            window.set_always_on_top(true).map_err(e)?;
            window.set_resizable(true).map_err(e)?;
            window
                .set_min_size(Some(LogicalSize::new(MINI_MIN_SIZE.0, MINI_MIN_SIZE.1)))
                .map_err(e)?;
            window
                .set_max_size(Some(LogicalSize::new(MINI_MAX_SIZE.0, MINI_MAX_SIZE.1)))
                .map_err(e)?;
            window
                .set_size(LogicalSize::new(MINI_SIZE.0, MINI_SIZE.1))
                .map_err(e)?;
            let _ = window.set_skip_taskbar(false);

            // Bottom-right of the work area (excludes taskbar/dock/menu bar).
            if let Ok(Some(monitor)) = window
                .current_monitor()
                .or_else(|_| window.primary_monitor())
            {
                let sf = monitor.scale_factor();
                let area = monitor.work_area();
                let w = (MINI_SIZE.0 * sf).round() as i32;
                let h = (MINI_SIZE.1 * sf).round() as i32;
                let m = (MINI_MARGIN * sf).round() as i32;
                let x = area.position.x + area.size.width as i32 - w - m;
                let y = area.position.y + area.size.height as i32 - h - m;
                window
                    .set_position(PhysicalPosition::new(
                        x.max(area.position.x),
                        y.max(area.position.y),
                    ))
                    .map_err(e)?;
            }
            let _ = window.set_focus();
            Ok(true)
        } else {
            let saved = state.saved.lock().unwrap().remove(&label);
            window.set_always_on_top(false).map_err(e)?;
            window.set_max_size(None::<LogicalSize<f64>>).map_err(e)?;
            window
                .set_min_size(Some(LogicalSize::new(NORMAL_MIN_SIZE.0, NORMAL_MIN_SIZE.1)))
                .map_err(e)?;
            match saved {
                Some(s) => {
                    window.set_decorations(s.decorated).map_err(e)?;
                    window
                        .set_size(PhysicalSize::new(s.size.width, s.size.height))
                        .map_err(e)?;
                    window.set_position(s.position).map_err(e)?;
                    if s.maximized {
                        window.maximize().map_err(e)?;
                    }
                    if s.fullscreen {
                        window.set_fullscreen(true).map_err(e)?;
                    }
                }
                None => {
                    // Nothing saved (e.g. called twice): fall back to defaults.
                    window.set_decorations(true).map_err(e)?;
                }
            }
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
            Ok(false)
        }
    }
    #[cfg(mobile)]
    {
        let _ = (window, state, enabled);
        Ok(false)
    }
}

/// Scales the mini window by `delta` (e.g. `1.1` grows 10 %, `0.9` shrinks),
/// keeping its bottom-right corner fixed and clamping the inner size to
/// `MINI_MIN_SIZE`..=`MINI_MAX_SIZE` (logical px). Used for Ctrl+wheel.
/// No-op (Ok) when the window is not in mini mode, and on mobile.
#[tauri::command]
fn mini_resize(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, MiniState>,
    delta: f64,
) -> Result<(), String> {
    #[cfg(desktop)]
    {
        use tauri::{PhysicalPosition, PhysicalSize};
        let e = |err: tauri::Error| err.to_string();

        if !delta.is_finite() || delta <= 0.0 {
            return Err(format!("delta inválido: {delta}"));
        }
        if !state.saved.lock().unwrap().contains_key(window.label()) {
            return Ok(()); // not in mini mode
        }

        let sf = window.scale_factor().map_err(e)?;
        let inner = window.inner_size().map_err(e)?;
        let outer = window.outer_size().map_err(e)?;
        let pos = window.outer_position().map_err(e)?;

        let w = (inner.width as f64 / sf * delta).clamp(MINI_MIN_SIZE.0, MINI_MAX_SIZE.0);
        let h = (inner.height as f64 / sf * delta).clamp(MINI_MIN_SIZE.1, MINI_MAX_SIZE.1);
        let new_inner = PhysicalSize::new((w * sf).round() as u32, (h * sf).round() as u32);
        if new_inner == inner {
            return Ok(());
        }

        // Frame thickness (0 for an undecorated window, but be safe).
        let frame_w = outer.width.saturating_sub(inner.width) as i32;
        let frame_h = outer.height.saturating_sub(inner.height) as i32;
        let right = pos.x + outer.width as i32;
        let bottom = pos.y + outer.height as i32;

        window.set_size(new_inner).map_err(e)?;
        window
            .set_position(PhysicalPosition::new(
                right - new_inner.width as i32 - frame_w,
                bottom - new_inner.height as i32 - frame_h,
            ))
            .map_err(e)?;
        Ok(())
    }
    #[cfg(mobile)]
    {
        let _ = (window, state, delta);
        Ok(())
    }
}

/// Global shortcuts that control the reader without focusing the window.
/// Each emits `"reader-cmd"` to the main window with the given payload.
#[cfg(desktop)]
const READER_SHORTCUTS: &[(tauri_plugin_global_shortcut::Code, &str, &str)] = {
    use tauri_plugin_global_shortcut::Code;
    &[
        (Code::Space, "toggle", "Space"),
        (Code::ArrowUp, "faster", "Up"),
        (Code::ArrowDown, "slower", "Down"),
        (Code::ArrowRight, "next", "Right"),
        (Code::ArrowLeft, "prev", "Left"),
        (Code::KeyF, "float", "F"),
        (Code::KeyV, "voice", "V"),
    ]
};

/// Sends a reader command to the frontend. Only `"float"` brings a hidden or
/// minimized window back (without stealing focus); the rest leave the window
/// alone so the user can keep working in another app.
#[cfg(desktop)]
fn reader_cmd<R: Runtime>(app: &AppHandle<R>, cmd: &str) {
    if cmd == "float" {
        if let Some(win) = app.get_webview_window("main") {
            if win.is_minimized().unwrap_or(false) {
                let _ = win.unminimize();
            }
            if !win.is_visible().unwrap_or(true) {
                let _ = win.show();
            }
        }
    }
    let _ = app.emit_to("main", "reader-cmd", cmd.to_string());
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    // Must be the first plugin. With the `deep-link` feature, a second launch
    // (e.g. `start lecturaveloz://clipboard`) forwards its URL to this
    // instance, where `on_open_url` below receives it.
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            focus_main(app);
        }));
    }

    builder = builder
        .manage(QuickState::default())
        .manage(MiniState::default())
        .manage(PixpinState::default())
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_lv_tts::init());

    // iOS cierra el proceso de la página cuando falta memoria (casi siempre en segundo plano)
    // y, si no se recarga, la app vuelve en blanco. Lo que llegue mientras tanto se guarda.
    #[cfg(target_os = "ios")]
    {
        builder = builder.on_web_content_process_terminate(|webview| {
            let app = webview.app_handle();
            app.state::<QuickState>().ready.store(false, Ordering::SeqCst);
            // Lo anunciado y sin leer se vuelve a ofrecer (sigue en el buzón).
            let inbox = app_inbox(app);
            app.state::<PixpinState>().allowed.lock().unwrap().retain(|p| !is_inside(p, &inbox));
            let _ = webview.reload();
        });
    }

    builder
        .setup(|app| {
            let handle = app.handle().clone();

            // Installers register the scheme; register at runtime for dev
            // builds (Windows/Linux) and for Linux AppImages.
            #[cfg(any(windows, target_os = "linux"))]
            if cfg!(debug_assertions) || std::env::var_os("APPIMAGE").is_some() {
                if let Err(e) = app.deep_link().register_all() {
                    eprintln!("No se pudo registrar el esquema {SCHEME}://: {e}");
                }
            }

            let h = handle.clone();
            app.deep_link()
                .on_open_url(move |event| handle_urls(&h, event.urls()));
            if let Ok(Some(urls)) = app.deep_link().get_current() {
                handle_urls(&handle, urls);
            }

            #[cfg(desktop)]
            {
                use tauri_plugin_global_shortcut::{
                    Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState,
                };

                // CmdOrCtrl+Alt+<key>
                #[cfg(target_os = "macos")]
                let primary = Modifiers::SUPER;
                #[cfg(not(target_os = "macos"))]
                let primary = Modifiers::CONTROL;
                let mods = Some(primary | Modifiers::ALT);
                let shortcut = Shortcut::new(mods, Code::KeyR);
                let reader: Vec<(Shortcut, &'static str, &'static str)> = READER_SHORTCUTS
                    .iter()
                    .map(|&(code, cmd, key)| (Shortcut::new(mods, code), cmd, key))
                    .collect();
                let reader_handler = reader.clone();

                handle.plugin(
                    tauri_plugin_global_shortcut::Builder::new()
                        .with_handler(move |app, sc, event| {
                            if event.state() != ShortcutState::Pressed {
                                return;
                            }
                            if sc == &shortcut {
                                quick_read_now(app);
                            } else if let Some((_, cmd, _)) =
                                reader_handler.iter().find(|(s, _, _)| s == sc)
                            {
                                reader_cmd(app, cmd);
                            }
                        })
                        .build(),
                )?;

                // Registration fails if another app owns the combo; keep running.
                if let Err(e) = app.global_shortcut().register(shortcut) {
                    eprintln!("No se pudo registrar el atajo global Ctrl+Alt+R: {e}");
                }
                for (sc, _, key) in reader {
                    if let Err(e) = app.global_shortcut().register(sc) {
                        eprintln!("No se pudo registrar el atajo global Ctrl+Alt+{key}: {e}");
                    }
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            read_clipboard,
            quick_read_ready,
            set_mini_mode,
            mini_resize,
            pixpin_read_file,
            pixpin_sync,
            pixpin_stage_file,
            pixpin_open
        ])
        .run(tauri::generate_context!())
        .expect("error al iniciar Lectura Veloz");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    /// Carpeta temporal propia de cada prueba, con el buzón de iOS dentro.
    fn sandbox(name: &str) -> (PathBuf, Vec<PathBuf>) {
        let root = std::env::temp_dir().join(format!("lectura-veloz-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("Documents/Inbox")).unwrap();
        std::fs::create_dir_all(root.join("tmp/com.ejemplo-Inbox")).unwrap();
        let inbox = inbox_dirs(Some(root.join("Documents")), Some(root.join("tmp")), "com.ejemplo");
        (root.canonicalize().unwrap(), inbox)
    }

    fn names(files: &[OpenedFile]) -> Vec<&str> {
        files.iter().map(|f| f.name.as_str()).collect()
    }

    #[test]
    fn solo_las_url_de_archivo() {
        let urls: Vec<Url> = [
            "file:///private/var/Inbox/El%20Quijote%20%C3%B1.pdf",
            "lecturaveloz://read?text=hola",
            "https://example.com/a.pdf",
        ]
        .iter()
        .map(|u| Url::parse(u).unwrap())
        .collect();
        #[cfg(unix)]
        assert_eq!(file_paths(&urls), vec![PathBuf::from("/private/var/Inbox/El Quijote ñ.pdf")]);
        #[cfg(not(unix))]
        assert!(file_paths(&urls).len() <= 1);
    }

    #[test]
    fn buzon_solo_carpetas_que_existen_y_no_ellas_mismas() {
        let (root, inbox) = sandbox("buzon");
        assert_eq!(inbox.len(), 2);
        assert!(is_inside(&inbox[0].join("a.pdf"), &inbox));
        assert!(is_inside(&inbox[1].join("a.pdf"), &inbox));
        assert!(!is_inside(&inbox[0], &inbox));
        assert!(!is_inside(&root.join("Documents/a.pdf"), &inbox));
        assert!(!is_inside(&root.join("Documents/Inbox-2/a.pdf"), &inbox));
        assert!(inbox_dirs(Some(root.join("nada")), None, "com.ejemplo").is_empty());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn cada_documento_del_buzon_se_anuncia_una_vez() {
        let (root, inbox) = sandbox("una-vez");
        std::fs::write(inbox[0].join("b.epub"), "b").unwrap();
        std::fs::write(inbox[1].join("a.txt"), "a").unwrap();
        std::fs::write(inbox[0].join(".oculto"), "x").unwrap();
        std::fs::create_dir(inbox[0].join("carpeta")).unwrap();
        let found = inbox_files(&inbox);
        assert_eq!(found.len(), 2);

        let mut allowed = HashSet::new();
        // Llega la URL de uno y después el repaso del buzón encuentra los dos.
        let first = authorize_files(&mut allowed, vec![inbox[0].join("b.epub")], &inbox);
        assert_eq!(names(&first), ["b.epub"]);
        assert!(allowed.contains(Path::new(&first[0].path)));
        assert_eq!(names(&authorize_files(&mut allowed, found, &inbox)), ["a.txt"]);

        // Fuera del buzón sí se puede volver a abrir; lo que no existe se ignora.
        let outside = root.join("c.txt");
        std::fs::write(&outside, "c").unwrap();
        for _ in 0..2 {
            let files = authorize_files(&mut allowed, vec![outside.clone(), root.join("no.txt")], &inbox);
            assert_eq!(names(&files), ["c.txt"]);
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn varios_documentos_antes_de_estar_lista_la_interfaz() {
        let file = |n: &str| OpenedFile { path: format!("/x/{n}"), name: n.into() };
        let mut pending = Some(QuickRead::Text { text: "hola".into() });
        queue_files(&mut pending, vec![file("a.pdf")]);
        queue_files(&mut pending, vec![file("b.pdf")]);
        // La forma exacta que espera la web
        assert_eq!(
            serde_json::to_value(pending).unwrap(),
            serde_json::json!({ "type": "files", "files": [
                { "path": "/x/a.pdf", "name": "a.pdf" },
                { "path": "/x/b.pdf", "name": "b.pdf" },
            ] })
        );
    }

    #[test]
    fn leer_documento_con_tope() {
        let (root, _) = sandbox("leer");
        let path = root.join("a.txt");
        std::fs::write(&path, "hola").unwrap();
        assert_eq!(read_document(&path, 4).unwrap(), b"hola");
        assert!(read_document(&path, 3).unwrap_err().contains("demasiado grande"));
        assert!(read_document(&root, 100).unwrap_err().contains("no es un archivo"));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn nombres_de_archivo() {
        assert_eq!(safe_file_name("../../a:b.pdf"), "a_b.pdf");
        assert_eq!(safe_file_name(""), "documento.txt");
        assert_eq!(percent_decode("El%20ni%C3%B1o%"), "El niño%");
    }
}
