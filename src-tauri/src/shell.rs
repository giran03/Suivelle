//! How the app behaves around its window: the tray icon, closing and minimizing to it, and
//! starting with the computer. These are per-device choices. They live in a small file beside
//! the data so they apply before the page has loaded (a hidden start has no page to ask).

use crate::errors::{AppError, AppResult};
use crate::tray_popup;
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WindowEvent};
use tauri_plugin_autostart::ManagerExt;

/// Passed by the system when it starts the app at sign-in, so a manual launch always shows the window.
pub const AUTOSTART_ARG: &str = "--autostart";
const TRAY_ID: &str = "main";
const FILE: &str = "shell.json";
const BOUNDS_FILE: &str = "window-bounds.json";
const FLUSH_TIMEOUT_MS: u64 = 1500;

static IN_TRAY: AtomicBool = AtomicBool::new(false);
static WEBVIEW_READY: AtomicBool = AtomicBool::new(false);
static PARKING: AtomicBool = AtomicBool::new(false);
static PARK_GEN: AtomicU64 = AtomicU64::new(0);
static BACKGROUND: AtomicBool = AtomicBool::new(false);

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct Behavior {
    pub launch_at_startup: bool,
    /// When started by the system, stay in the tray instead of opening the window.
    pub start_minimized: bool,
    pub show_tray: bool,
    pub close_to_tray: bool,
    pub minimize_to_tray: bool,
}

impl Behavior {
    /// The tray icon is the only way back to a hidden window, so it is on whenever one can hide.
    pub fn tray_visible(&self) -> bool {
        self.show_tray
            || self.close_to_tray
            || self.minimize_to_tray
            || (self.launch_at_startup && self.start_minimized)
    }
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WindowBounds {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

#[derive(Default)]
pub struct ShellState {
    behavior: Mutex<Behavior>,
    bounds: Mutex<Option<WindowBounds>>,
}

impl ShellState {
    fn get(&self) -> Behavior {
        *self.behavior.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn get_bounds(&self) -> Option<WindowBounds> {
        *self.bounds.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn set_bounds(&self, bounds: WindowBounds) {
        *self.bounds.lock().unwrap_or_else(|e| e.into_inner()) = Some(bounds);
    }
}

#[derive(Default)]
pub struct PendingTrayPage(Mutex<Option<String>>);

pub fn is_in_tray() -> bool {
    IN_TRAY.load(Ordering::SeqCst)
}

pub fn is_webview_ready() -> bool {
    WEBVIEW_READY.load(Ordering::SeqCst)
}

pub fn is_parking() -> bool {
    PARKING.load(Ordering::SeqCst)
}

pub fn mark_webview_ready() {
    WEBVIEW_READY.store(true, Ordering::SeqCst);
}

fn file(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|d| d.join("data").join(FILE))
}

fn load(app: &AppHandle) -> Behavior {
    file(app)
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn bounds_file(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|d| d.join("data").join(BOUNDS_FILE))
}

fn load_bounds(app: &AppHandle) -> Option<WindowBounds> {
    bounds_file(app)
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
}

fn persist_bounds(app: &AppHandle, bounds: &WindowBounds) {
    if let Some(p) = bounds_file(app) {
        if let Some(dir) = p.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        if let Ok(s) = serde_json::to_string(bounds) {
            let _ = std::fs::write(p, s);
        }
    }
}

fn save(app: &AppHandle, b: &Behavior) {
    if let Some(p) = file(app) {
        if let Some(dir) = p.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        if let Ok(s) = serde_json::to_string(b) {
            let _ = std::fs::write(p, s);
        }
    }
}

fn rect_visible_in_work_areas(
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    work_areas: &[(i32, i32, u32, u32)],
) -> bool {
    if width < 200 || height < 150 {
        return false;
    }
    let right = x.saturating_add(width as i32);
    let bottom = y.saturating_add(height as i32);
    work_areas.iter().any(|&(mx1, my1, mw, mh)| {
        let mx2 = mx1.saturating_add(mw as i32);
        let my2 = my1.saturating_add(mh as i32);
        let overlap_x = (right.min(mx2) - x.max(mx1)).max(0);
        let overlap_y = (bottom.min(my2) - y.max(my1)).max(0);
        overlap_x >= 120 && overlap_y >= 48
    })
}

/// Checks whether a rectangle overlaps any monitor's work area by at least a usable titlebar strip.
fn rect_visible_on_monitors(
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    monitors: &[tauri::Monitor],
) -> bool {
    let areas: Vec<(i32, i32, u32, u32)> = monitors
        .iter()
        .map(|m| {
            let wa = m.work_area();
            (wa.position.x, wa.position.y, wa.size.width, wa.size.height)
        })
        .collect();
    rect_visible_in_work_areas(x, y, width, height, &areas)
}

/// Ensures the window has a valid, non-collapsed size and is positioned on a connected monitor.
fn ensure_on_screen(w: &tauri::WebviewWindow) {
    let Ok(monitors) = w.available_monitors() else {
        return;
    };
    if monitors.is_empty() {
        return;
    }
    let pos = w.outer_position().ok();
    let size = w.outer_size().ok();
    if let (Some(pos), Some(size)) = (pos, size) {
        if rect_visible_on_monitors(pos.x, pos.y, size.width, size.height, &monitors) {
            return;
        }
    }
    let target = w
        .primary_monitor()
        .ok()
        .flatten()
        .or_else(|| monitors.into_iter().next());
    if let Some(m) = target {
        let wa = m.work_area();
        let cur_w = size.map(|s| s.width).unwrap_or(1200);
        let cur_h = size.map(|s| s.height).unwrap_or(800);
        let w_px = cur_w.clamp(800.min(wa.size.width), wa.size.width);
        let h_px = cur_h.clamp(500.min(wa.size.height), wa.size.height);
        let x = wa.position.x + ((wa.size.width.saturating_sub(w_px)) / 2) as i32;
        let y = wa.position.y + ((wa.size.height.saturating_sub(h_px)) / 2) as i32;
        let _ = w.set_size(PhysicalSize::new(w_px, h_px));
        let _ = w.set_position(PhysicalPosition::new(x, y));
    }
}

fn focus_window(w: &tauri::WebviewWindow) {
    let _ = w.unminimize();
    let _ = w.show();
    #[cfg(windows)]
    {
        if let Ok(hwnd) = w.hwnd() {
            use windows::Win32::Foundation::HWND;
            use windows::Win32::UI::WindowsAndMessaging::{
                SetForegroundWindow, ShowWindow, SW_RESTORE,
            };
            unsafe {
                if w.is_minimized().unwrap_or(false) {
                    let _ = ShowWindow(HWND(hwnd.0), SW_RESTORE);
                }
                let _ = SetForegroundWindow(HWND(hwnd.0));
            }
        }
        let _ = w.with_webview(|wv| unsafe {
            let ctrl = wv.controller();
            let _ = ctrl.SetIsVisible(true);
            let _ = ctrl.NotifyParentWindowPositionChanged();
        });
    }
    let _ = w.set_focus();
}

/// Configures WebView2 app-mode behavior and attaches crash recovery for blank-screen prevention.
#[cfg(windows)]
fn configure_webview(app: &AppHandle, w: &tauri::WebviewWindow) {
    let app_handle = app.clone();
    let result = w.with_webview(move |webview| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED;
        use webview2_com::ProcessFailedEventHandler;

        let Ok(core) = webview.controller().CoreWebView2() else {
            tracing::warn!("could not access CoreWebView2 during setup");
            return;
        };

        let settings_res = core.Settings().and_then(|settings| {
            settings.SetAreDefaultContextMenusEnabled(false)?;
            settings.SetIsZoomControlEnabled(false)?;
            #[cfg(not(debug_assertions))]
            {
                use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings3;
                use windows_core::Interface;
                settings
                    .cast::<ICoreWebView2Settings3>()?
                    .SetAreBrowserAcceleratorKeysEnabled(false)?;
            }
            Ok(())
        });
        if let Err(error) = settings_res {
            tracing::warn!(%error, "could not apply the webview app-mode settings");
        }

        let mut token = 0i64;
        let handler = ProcessFailedEventHandler::create(Box::new(move |sender, args| {
            let Some(args) = args else {
                return Ok(());
            };
            let mut kind = Default::default();
            if args.ProcessFailedKind(&mut kind).is_ok() {
                tracing::error!(kind = kind.0, "WebView2 process failed");
                if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED {
                    let app = app_handle.clone();
                    let _ = app_handle.run_on_main_thread(move || {
                        WEBVIEW_READY.store(false, Ordering::SeqCst);
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.destroy();
                        }
                        if !is_in_tray() {
                            create_main_window(&app);
                        }
                    });
                } else if let Some(core) = sender {
                    let _ = core.Reload();
                }
            }
            Ok(())
        }));
        if let Err(error) = core.add_ProcessFailed(&handler, &mut token) {
            tracing::warn!(%error, "could not attach WebView2 ProcessFailed handler");
        }
    });
    if let Err(error) = result {
        tracing::warn!(%error, "could not configure main webview");
    }
}

/// Builds the main `WebviewWindow` from `tauri.conf.json`, restores valid bounds, and shows it.
/// Must be called on the main thread.
fn create_main_window_on_main(app: &AppHandle) -> tauri::Result<tauri::WebviewWindow> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == "main")
        .ok_or_else(|| tauri::Error::AssetNotFound("main window config".into()))?
        .clone();

    WEBVIEW_READY.store(false, Ordering::SeqCst);
    BACKGROUND.store(false, Ordering::SeqCst);
    let w = tauri::WebviewWindowBuilder::from_config(app, &config)?.build()?;

    let (extra_w, extra_h) = match (w.outer_size(), w.inner_size()) {
        (Ok(outer), Ok(inner)) => (
            outer.width.saturating_sub(inner.width),
            outer.height.saturating_sub(inner.height),
        ),
        _ => (0, 0),
    };
    let scale = w.scale_factor().unwrap_or(1.0).max(1.0);
    let min_phys_w = (1280.0 * scale).round() as u32 + extra_w;
    let min_phys_h = (720.0 * scale).round() as u32 + extra_h;
    let _ = w.set_min_size(Some(PhysicalSize::new(min_phys_w, min_phys_h)));

    if let Some(bounds) = app.state::<ShellState>().get_bounds() {
        let monitors = w.available_monitors().unwrap_or_default();
        if rect_visible_on_monitors(bounds.x, bounds.y, bounds.width, bounds.height, &monitors) {
            let _ = w.set_size(PhysicalSize::new(
                bounds.width.max(min_phys_w),
                bounds.height.max(min_phys_h),
            ));
            let _ = w.set_position(PhysicalPosition::new(bounds.x, bounds.y));
        }
        if bounds.maximized {
            let _ = w.maximize();
        }
    }

    #[cfg(windows)]
    configure_webview(app, &w);

    ensure_on_screen(&w);
    let _ = w.show();
    focus_window(&w);
    set_background(app, false);
    Ok(w)
}

/// Schedules creation of the main `WebviewWindow` on the main thread.
pub fn create_main_window(app: &AppHandle) {
    let app_clone = app.clone();
    let _ = app.run_on_main_thread(move || {
        if is_in_tray() || app_clone.get_webview_window("main").is_some() {
            return;
        }
        if let Err(error) = create_main_window_on_main(&app_clone) {
            tracing::error!(%error, "could not create main window");
        }
    });
}

pub fn show_window(app: &AppHandle) {
    PARKING.store(false, Ordering::SeqCst);
    PARK_GEN.fetch_add(1, Ordering::SeqCst);
    IN_TRAY.store(false, Ordering::SeqCst);

    let app_clone = app.clone();
    let _ = app.run_on_main_thread(move || {
        if IN_TRAY.load(Ordering::SeqCst) || PARKING.load(Ordering::SeqCst) {
            return;
        }
        if let Some(w) = app_clone.get_webview_window("main") {
            focus_window(&w);
            ensure_on_screen(&w);
            set_background(&app_clone, false);
        } else if let Err(error) = create_main_window_on_main(&app_clone) {
            tracing::error!(%error, "could not create main window");
        }
    });
}

/// Opens a specific page from the tray menu, queuing it if the webview is parking or not ready.
pub fn open_page(app: &AppHandle, id: String) {
    let was_parking = PARKING.swap(false, Ordering::SeqCst);
    PARK_GEN.fetch_add(1, Ordering::SeqCst);
    IN_TRAY.store(false, Ordering::SeqCst);

    let app_clone = app.clone();
    let _ = app.run_on_main_thread(move || {
        if IN_TRAY.load(Ordering::SeqCst) || PARKING.load(Ordering::SeqCst) {
            return;
        }
        if !was_parking && WEBVIEW_READY.load(Ordering::SeqCst) {
            if let Some(w) = app_clone.get_webview_window("main") {
                focus_window(&w);
                ensure_on_screen(&w);
                set_background(&app_clone, false);
                let _ = app_clone.emit("open-page", id);
                return;
            }
        }
        *app_clone
            .state::<PendingTrayPage>()
            .0
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = Some(id);
        if let Some(w) = app_clone.get_webview_window("main") {
            focus_window(&w);
            ensure_on_screen(&w);
            set_background(&app_clone, false);
        } else if let Err(error) = create_main_window_on_main(&app_clone) {
            tracing::error!(%error, "could not create main window");
        }
    });
}

#[tauri::command]
pub fn tray_take_pending_page(app: AppHandle) -> Option<String> {
    WEBVIEW_READY.store(true, Ordering::SeqCst);
    app.state::<PendingTrayPage>()
        .0
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take()
}

/// While the window is minimized or in the tray, asks WebView2 to trim the memory it keeps for
/// fast redraws; the normal target returns as soon as the window is back. Background work such
/// as automations and backups runs in Rust and is unaffected.
fn set_background(app: &AppHandle, background: bool) {
    if BACKGROUND.swap(background, Ordering::SeqCst) == background {
        return;
    }
    #[cfg(windows)]
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.with_webview(move |wv| {
            use webview2_com::Microsoft::Web::WebView2::Win32::{
                ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
            };
            use windows_core::Interface;
            let level = if background {
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
            } else {
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
            };
            // SAFETY: `with_webview` runs this on the thread that owns the WebView2 objects.
            let result = unsafe {
                wv.controller()
                    .CoreWebView2()
                    .and_then(|core| core.cast::<ICoreWebView2_19>())
                    .and_then(|core| core.SetMemoryUsageTargetLevel(level))
            };
            if let Err(error) = result {
                tracing::debug!(%error, "could not change the webview memory target");
            }
        });
    }
    #[cfg(not(windows))]
    let _ = app;
}

/// A recently opened page offered in the tray menu.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecentPage {
    pub id: String,
    pub title: String,
    /// The page's icon, drawn by the frontend so the tray matches the sidebar.
    #[serde(default)]
    pub icon: Option<TrayIcon>,
}

/// A page icon rasterised as straight-alpha RGBA, `size` pixels square. `tint` marks a mask that the
/// tray colours itself (built-in line icons) rather than a picture (emoji, uploaded images).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrayIcon {
    pub size: u32,
    pub rgba: Vec<u8>,
    pub tint: bool,
}

/// Remembers the latest pages for the tray menu so they can be opened straight from the taskbar.
#[tauri::command]
pub fn tray_set_recent(app: AppHandle, pages: Vec<RecentPage>) -> AppResult<()> {
    app.state::<tray_popup::TrayRecent>().set(pages);
    Ok(())
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    // The right-click menu is the Native Win32 Layered Window in `tray_popup`/`tray_win32`.
    let mut tray = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("Suivelle")
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            let TrayIconEvent::Click {
                button,
                button_state: MouseButtonState::Up,
                rect,
                ..
            } = event
            else {
                return;
            };
            match button {
                MouseButton::Left => show_window(tray.app_handle()),
                MouseButton::Right => {
                    let position = rect.position.to_physical::<f64>(1.0);
                    let size = rect.size.to_physical::<f64>(1.0);
                    tray_popup::toggle_at(
                        tray.app_handle(),
                        tray_popup::Rect {
                            x: position.x,
                            y: position.y,
                            w: size.width,
                            h: size.height,
                        },
                    );
                }
                _ => {}
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

fn apply_tray(app: &AppHandle, b: &Behavior) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_visible(b.tray_visible());
    }
}

/// Loads the saved choices, builds the tray, and honours a hidden start. Called once from setup.
pub fn init(app: &AppHandle) -> tauri::Result<()> {
    let b = load(app);
    let state = app.state::<ShellState>();
    *state.behavior.lock().unwrap_or_else(|e| e.into_inner()) = b;
    if let Some(bounds) = load_bounds(app) {
        state.set_bounds(bounds);
    }
    build_tray(app)?;
    apply_tray(app, &b);
    let started_by_system = std::env::args().any(|a| a == AUTOSTART_ARG);
    if started_by_system && b.launch_at_startup && b.start_minimized {
        // Stay in tray with zero WebView2 processes until the user opens the window.
        IN_TRAY.store(true, Ordering::SeqCst);
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.destroy();
        }
    } else {
        show_window(app);
    }
    Ok(())
}

fn capture_bounds(app: &AppHandle, window: &tauri::Window, persist: bool) {
    if window.is_minimized().unwrap_or(false) || !window.is_visible().unwrap_or(false) {
        return;
    }
    let maximized = window.is_maximized().unwrap_or(false);
    let state = app.state::<ShellState>();
    let prev = state.get_bounds();
    let bounds = if maximized {
        if let Some(p) = prev {
            WindowBounds {
                maximized: true,
                ..p
            }
        } else {
            return;
        }
    } else if let (Ok(pos), Ok(size)) = (window.outer_position(), window.outer_size()) {
        if size.width < 200 || size.height < 150 {
            return;
        }
        WindowBounds {
            x: pos.x,
            y: pos.y,
            width: size.width,
            height: size.height,
            maximized: false,
        }
    } else {
        return;
    };
    state.set_bounds(bounds);
    if persist {
        persist_bounds(app, &bounds);
    }
}

fn finish_park(app: &AppHandle, gen: u64) {
    if !PARKING.load(Ordering::SeqCst) || PARK_GEN.load(Ordering::SeqCst) != gen {
        return;
    }
    PARKING.store(false, Ordering::SeqCst);
    IN_TRAY.store(true, Ordering::SeqCst);
    let app_clone = app.clone();
    let _ = app.run_on_main_thread(move || {
        if PARK_GEN.load(Ordering::SeqCst) == gen && IN_TRAY.load(Ordering::SeqCst) {
            WEBVIEW_READY.store(false, Ordering::SeqCst);
            if let Some(w) = app_clone.get_webview_window("main") {
                let _ = w.destroy();
            }
        }
    });
}

#[tauri::command]
pub fn shell_tray_park_ready(app: AppHandle, gen: u64) {
    finish_park(&app, gen);
}

fn park_to_tray(app: &AppHandle, window: &tauri::Window) {
    capture_bounds(app, window, true);
    let _ = window.hide();
    set_background(app, true);
    let gen = PARK_GEN.fetch_add(1, Ordering::SeqCst) + 1;
    PARKING.store(true, Ordering::SeqCst);
    IN_TRAY.store(true, Ordering::SeqCst);
    let _ = app.emit_to("main", "suivelle-flush-before-tray", gen);

    let app_handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(FLUSH_TIMEOUT_MS));
        finish_park(&app_handle, gen);
    });
}

/// Window events: close and minimize go to the tray when asked to.
pub fn on_window_event(window: &tauri::Window, event: &WindowEvent) {
    if window.label() != "main" {
        return;
    }
    let app = window.app_handle();
    let b = app.state::<ShellState>().get();
    match event {
        WindowEvent::CloseRequested { api, .. } => {
            capture_bounds(app, window, true);
            if b.close_to_tray && !crate::updates::preparing() {
                api.prevent_close();
                park_to_tray(app, window);
            }
        }
        WindowEvent::Moved(_) => {
            capture_bounds(app, window, false);
        }
        WindowEvent::Resized(_) => {
            let minimized = window.is_minimized().unwrap_or(false);
            if minimized && b.minimize_to_tray && !PARKING.load(Ordering::SeqCst) {
                park_to_tray(app, window);
                return;
            }
            capture_bounds(app, window, false);
            set_background(app, minimized || !window.is_visible().unwrap_or(true));
        }
        WindowEvent::Focused(true) => set_background(app, false),
        _ => {}
    }
}

/// Applies and remembers the window behaviour. Registering with the system can fail, in which
/// case nothing is saved and the page shows the reason.
#[tauri::command]
pub fn shell_set_behavior(app: AppHandle, behavior: Behavior) -> AppResult<Behavior> {
    let launcher = app.autolaunch();
    let enabled = launcher.is_enabled().unwrap_or(false);
    if behavior.launch_at_startup && !enabled {
        launcher.enable().map_err(|e| {
            AppError::Validation(format!(
                "Could not set Suivelle to start with your computer: {e}"
            ))
        })?;
    } else if !behavior.launch_at_startup && enabled {
        launcher.disable().map_err(|e| {
            AppError::Validation(format!(
                "Could not stop Suivelle starting with your computer: {e}"
            ))
        })?;
    }
    *app.state::<ShellState>()
        .behavior
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = behavior;
    save(&app, &behavior);
    apply_tray(&app, &behavior);
    Ok(behavior)
}

/// What is currently saved, so the settings page shows the truth rather than a stale copy.
#[tauri::command]
pub fn shell_get_behavior(app: AppHandle) -> Behavior {
    let mut b = app.state::<ShellState>().get();
    b.launch_at_startup = app.autolaunch().is_enabled().unwrap_or(b.launch_at_startup);
    b
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn old_settings_without_newer_fields_load() {
        let old: Behavior =
            serde_json::from_str(r#"{"closeToTray":true,"focusShortcut":true}"#).unwrap();
        assert!(old.close_to_tray);
        assert!(!old.launch_at_startup);
    }

    #[test]
    fn bounds_visibility_rejects_offscreen_and_collapsed_windows() {
        let monitors = [(0, 0, 1920, 1040)];
        assert!(rect_visible_in_work_areas(100, 100, 1200, 800, &monitors));
        assert!(!rect_visible_in_work_areas(
            -32000, -32000, 1200, 800, &monitors
        ));
        assert!(!rect_visible_in_work_areas(2500, 100, 1200, 800, &monitors));
        assert!(!rect_visible_in_work_areas(100, 100, 0, 0, &monitors));
        assert!(!rect_visible_in_work_areas(1850, 100, 1200, 800, &monitors));
    }
}
