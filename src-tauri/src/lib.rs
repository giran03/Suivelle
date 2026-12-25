pub mod agents;
pub mod automation;
pub mod backup;
pub mod calendar;
#[cfg(test)]
mod calendar_tests;
pub mod commands;
pub mod dashboards;
pub mod database;
pub mod databases;
pub mod domain;
pub mod errors;
pub mod files;
pub mod history;
mod legacy;
pub mod maintenance;
pub mod node_map;
pub mod queries;
pub mod reminders;
pub mod repositories;
pub mod search;
pub mod services;
pub mod shell;
mod startup;
pub mod transfer;
pub mod tray_popup;
#[cfg(windows)]
pub mod tray_win32;
pub mod updates;

#[cfg(test)]
mod fuzz;
#[cfg(test)]
mod performance;

use std::sync::Mutex;
use tauri::Manager;

/// The file marking a running session, removed on clean exit.
struct SessionMarker(std::path::PathBuf);

/// suivelle:// links that started the app, kept until the page is ready to open them.
#[derive(Default)]
struct PendingLinks(Mutex<Vec<String>>);

/// Links opened while the app runs go straight to the page; one that launched it waits for the
/// page to ask (see `deep_link_take`).
fn install_deep_links(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    use tauri_plugin_deep_link::DeepLinkExt;
    // Installed builds get the scheme from the installer; development builds register themselves.
    #[cfg(debug_assertions)]
    let _ = app.deep_link().register_all();
    let pending = PendingLinks::default();
    if let Ok(Some(urls)) = app.deep_link().get_current() {
        *pending.0.lock().unwrap_or_else(|e| e.into_inner()) =
            urls.into_iter().map(|u| u.to_string()).collect();
    }
    app.manage(pending);
    let handle = app.handle().clone();
    app.deep_link().on_open_url(move |event| {
        if !shell::is_parking()
            && shell::is_webview_ready()
            && handle.get_webview_window("main").is_some()
        {
            shell::show_window(&handle);
            for url in event.urls() {
                let _ = tauri::Emitter::emit(&handle, "open-link", url.as_str());
            }
        } else {
            {
                let pending = handle.state::<PendingLinks>();
                let mut guard = pending.0.lock().unwrap_or_else(|e| e.into_inner());
                for url in event.urls() {
                    guard.push(url.to_string());
                }
            }
            shell::show_window(&handle);
        }
    });
    Ok(())
}

/// The links that launched the app, handed over once.
#[tauri::command]
fn deep_link_take(state: tauri::State<'_, PendingLinks>) -> Vec<String> {
    shell::mark_webview_ready();
    std::mem::take(&mut *state.0.lock().unwrap_or_else(|e| e.into_inner()))
}

/// Why the workspace opened read-only, if it did.
pub struct SafeMode(pub Option<String>);

/// The safe-mode reason, asked for before the page loads so every view starts read-only.
#[tauri::command]
async fn app_safe_mode(
    state: tauri::State<'_, startup::Startup>,
) -> Result<Option<String>, String> {
    let startup = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || startup.wait())
        .await
        .map_err(|e| e.to_string())?
}

/// The log is started afresh past this size; the previous one is kept as suivelle.log.1.
const LOG_LIMIT: u64 = 4 * 1024 * 1024;

fn init_logging(dir: &std::path::Path) {
    let _ = std::fs::create_dir_all(dir);
    let path = dir.join("suivelle.log");
    if std::fs::metadata(&path).is_ok_and(|m| m.len() > LOG_LIMIT) {
        let _ = std::fs::rename(&path, dir.join("suivelle.log.1"));
    }
    let file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path);
    // RUST_LOG takes `level` or `target=level` lists; Targets avoids EnvFilter's regex engine.
    use tracing_subscriber::{filter::Targets, prelude::*};
    let filter = std::env::var("RUST_LOG")
        .ok()
        .and_then(|v| v.parse::<Targets>().ok())
        .unwrap_or_else(|| Targets::new().with_default(tracing::Level::INFO));
    let layer = tracing_subscriber::fmt::layer().with_ansi(false);
    let registry = tracing_subscriber::registry().with(filter);
    // Logs never include document contents: commands log only name, duration and error code.
    match file {
        Ok(f) => registry.with(layer.with_writer(Mutex::new(f))).init(),
        Err(_) => registry.with(layer).init(),
    }
    // A crash leaves its location in the log, so the next session's diagnostic report can show it.
    let default_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let message = info
            .payload()
            .downcast_ref::<&str>()
            .map(|s| s.to_string())
            .or_else(|| info.payload().downcast_ref::<String>().cloned())
            .unwrap_or_default();
        let message: String = message.chars().take(300).collect();
        let location = info
            .location()
            .map(|l| format!("{}:{}", l.file(), l.line()));
        tracing::error!(location = location.as_deref().unwrap_or("unknown"), %message, "panic");
        default_hook(info);
    }));
}

/// Whether the workspace allows automatic backups (on unless the setting says otherwise).
fn auto_backup_enabled(conn: &rusqlite::Connection) -> bool {
    repositories::workspace::list(conn)
        .map(|workspaces| {
            workspaces.iter().any(|w| {
                serde_json::from_str::<serde_json::Value>(&w.settings_json)
                    .ok()
                    .and_then(|v| v.get("autoBackup").and_then(serde_json::Value::as_bool))
                    .unwrap_or(true)
            })
        })
        .unwrap_or(false)
}

/// The daily automatic backup, taken in the background shortly after start-up so it never
/// delays the window.
fn spawn_auto_backup(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(20));
        let db = app.state::<database::Db>();
        let paths = app.state::<backup::Paths>();
        let enabled = auto_backup_enabled(&database::lock(&db.0));
        if !enabled {
            return;
        }
        if updates::preparing() {
            return;
        }
        match backup::auto_backup(&db.0, &paths) {
            Ok(Some(info)) => tracing::info!(name = %info.name, "automatic backup created"),
            Ok(None) => {}
            Err(e) => tracing::warn!(error = %e, "automatic backup failed"),
        }
    });
}

/// Runs the automations that start with the app, catches up on schedules missed while it was
/// closed, then checks schedules and date triggers every half minute while it is open.
fn spawn_automation(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        let mut notify = commands::notifier(&app);
        std::thread::sleep(std::time::Duration::from_secs(6));
        let mut first = true;
        let mut ticks = 0u32;
        loop {
            // Collected while the database is held and shown after it is released, so a slow
            // notification never makes the window wait.
            let mut notifications = Vec::new();
            let mut due = Vec::new();
            {
                let db = app.state::<database::Db>();
                let mut conn = database::lock(&db.0);
                if updates::preparing() {
                    drop(conn);
                    std::thread::sleep(std::time::Duration::from_secs(1));
                    continue;
                }
                let now = chrono::Local::now().naive_local();
                let mut sink = |n| notifications.push(n);
                let res = if first {
                    automation::schedule::on_start(&mut conn, now, &mut sink)
                } else {
                    automation::schedule::tick(&mut conn, now, &mut sink)
                };
                match res {
                    Ok(n) if n > 0 => tracing::info!(runs = n, "automations started"),
                    Ok(_) => {}
                    Err(e) => tracing::warn!(error = %e, "automation scheduler failed"),
                }
                // Separate, because each marks its reminders as fired: a problem in one must not
                // lose what the other found.
                match reminders::fire_due(&conn, now) {
                    Ok(found) => due.extend(found),
                    Err(e) => tracing::warn!(error = %e, "reminders failed"),
                }
                match calendar::fire_due(&conn) {
                    Ok(found) => due.extend(found),
                    Err(e) => tracing::warn!(error = %e, "calendar reminders failed"),
                }
                // Hourly, fold the write-ahead log back in so a long session does not keep
                // the -wal file at its peak size until exit.
                ticks = (ticks + 1) % 120;
                if ticks == 0 {
                    let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
                }
            }
            for n in notifications {
                notify(n);
            }
            for r in due {
                let title = if r.page_title.trim().is_empty() {
                    "Untitled"
                } else {
                    r.page_title.trim()
                };
                let body = if r.note.is_empty() {
                    "Reminder".to_string()
                } else {
                    r.note.clone()
                };
                notify(automation::engine::Notification {
                    title: title.to_string(),
                    body,
                });
                // The open window shows it too, with a way to jump to the page.
                let _ = tauri::Emitter::emit(&app, "reminder-due", &r);
            }
            first = false;
            std::thread::sleep(std::time::Duration::from_secs(30));
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut context = tauri::generate_context!();
    legacy::preserve_directories(context.config_mut());
    tauri::Builder::default()
        // Claim the instance before other plugins, database access or background jobs start.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            shell::show_window(app);
        }))
        // Registered right after single-instance, which forwards links to the running window.
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![shell::AUTOSTART_ARG]),
        ))
        .manage(shell::ShellState::default())
        .manage(shell::PendingTrayPage::default())
        .manage(tray_popup::TrayRecent::default())
        .manage(tray_popup::TrayAppearanceState::default())
        .on_window_event(shell::on_window_event)
        // Answered on a worker thread: building a thumbnail or reading a large file must not
        // block the window.
        .register_asynchronous_uri_scheme_protocol("attachment", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            files::protocol::spawn(move || {
                responder.respond(files::protocol::respond(&app, &request))
            });
        })
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?.join("data");
            init_logging(&data_dir.join("logs"));
            tracing::info!("Suivelle starting up");
            let paths = backup::Paths::new(&data_dir);
            app.manage(backup::Paths::new(&data_dir));
            app.manage(commands::PendingRestore::default());
            app.manage(commands::ImportSessions::default());
            if let Err(e) = updates::init(app.handle()) {
                tracing::error!(error = %e, "updates::init failed");
                return Err(e.into());
            }
            tray_popup::init_appearance(app.handle());
            if let Err(e) = shell::init(app.handle()) {
                tracing::error!(error = %e, "shell::init failed");
                return Err(e.into());
            }
            if let Err(e) = install_deep_links(app) {
                tracing::error!(error = %e, "install_deep_links failed");
                return Err(e);
            }
            app.manage(files::AttachmentStore {
                root: data_dir.join("attachments"),
            });
            let startup = startup::Startup::default();
            app.manage(startup.clone());
            let app = app.handle().clone();
            std::thread::spawn(move || {
                let started = std::time::Instant::now();
                tracing::info!("workspace preparation started");
                let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(
                    || -> Result<Option<String>, String> {
                        // Finish or undo a restore that was interrupted, before the database is opened.
                        backup::recover(&paths);
                        // Present while the app runs; left behind only by a crash or forced shutdown.
                        let session = data_dir.join("session.open");
                        // Never refuse to open: a failed check or migration opens the data read-only instead.
                        let (conn, safe_mode) =
                            match database::open_at_startup(&paths.db(), session.exists()) {
                                Ok(conn) => (conn, None),
                                Err(error) => {
                                    tracing::error!(%error, "opening the workspace read-only");
                                    let conn = database::open_read_only(&paths.db())
                                        .or_else(|_| database::open_in_memory())
                                        .map_err(|e| e.to_string())?;
                                    (conn, Some(error.to_string()))
                                }
                            };
                        let _ = std::fs::write(&session, b"");
                        app.manage(SessionMarker(session));
                        if safe_mode.is_none() {
                            search::index::ensure_index(&conn).map_err(|e| e.to_string())?;
                        }
                        tracing::info!(
                            elapsed_ms = started.elapsed().as_millis() as u64,
                            "workspace database ready"
                        );
                        app.manage(database::Db(Mutex::new(conn)));
                        if safe_mode.is_none() {
                            spawn_auto_backup(app.clone());
                            spawn_automation(app.clone());
                        }
                        app.manage(SafeMode(safe_mode.clone()));
                        agents::server::spawn_background(app.clone());
                        Ok(safe_mode)
                    },
                ))
                .unwrap_or_else(|_| {
                    Err("Workspace preparation failed. Restart Suivelle and try again.".into())
                });
                if let Err(error) = &result {
                    tracing::error!(%error, "workspace preparation failed");
                }
                startup.finish(result);
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_safe_mode,
            deep_link_take,
            updates::update_status,
            updates::update_preferences,
            updates::update_check,
            updates::update_download,
            updates::update_install,
            updates::update_changelog_presented,
            updates::update_open_releases,
            updates::update_window_visible,
            commands::window_set_corners,
            commands::image::image_info,
            commands::image::image_save_crop,
            commands::image::image_copy,
            commands::image::image_open_link,
            commands::fonts::font_save_google,
            commands::local_file::local_file_open,
            commands::content::page_apply_template,
            commands::export_page_preview,
            commands::export_shape,
            commands::workspace_create,
            commands::content::workspace_create_with_image,
            commands::workspace_update,
            commands::workspace_delete,
            commands::workspace_update_settings,
            commands::page_create,
            commands::page_create_canvas,
            commands::page_set_kind,
            commands::page_update,
            commands::page_move,
            commands::page_restore,
            commands::page_delete_permanent,
            commands::trash_empty,
            commands::page_delete,
            commands::block_create,
            commands::block_update,
            commands::block_apply_batch,
            commands::attachment_import,
            commands::remote::media_url_info,
            commands::remote::attachment_import_url,
            commands::attachment_save_as,
            commands::content::attachment_import_bytes,
            commands::content::page_duplicate,
            commands::content::record_bulk_set,
            commands::content::record_set_cells,
            commands::datafix::record_duplicates,
            commands::datafix::property_duplicate,
            shell::shell_set_behavior,
            shell::shell_get_behavior,
            shell::shell_tray_park_ready,
            shell::tray_set_recent,
            shell::tray_take_pending_page,
            tray_popup::tray_set_appearance,
            commands::content::attachment_list,
            commands::content::attachment_delete_unused,
            commands::content::markdown_to_blocks,
            commands::page_touch,
            commands::search_rebuild,
            commands::agents::agents_overview,
            commands::agents::agents_save_settings,
            commands::agents::agent_create,
            commands::agents::agent_update,
            commands::agents::agent_delete,
            commands::agents::agent_token_rotate,
            commands::agents::agent_token_revoke,
            commands::agents::agent_audit,
            commands::agents::agents_jev_health,
            commands::agents::rea_workflow_status,
            commands::agents::rea_workflow_install,
            commands::agents::agents_usage,
            commands::agents::agents_usage_clear,
            commands::agents::proposal_list,
            commands::agents::proposal_detail,
            commands::agents::proposal_approve,
            commands::agents::proposal_reject,
            commands::agents::changeset_list,
            commands::agents::changeset_revert,
            commands::agents::janitor_report,
            commands::agents::janitor_fix,
            commands::agents::todo_promote,
            commands::agents::mirror_get,
            commands::agents::mirror_choose,
            commands::agents::mirror_set_enabled,
            commands::agents::agent_export_subagent,
            commands::agents::agents_export_agents_md,
            commands::agents::clients_scan,
            commands::agents::client_connect,
            commands::agents::client_repair,
            commands::agents::client_setup_files,
            commands::agents::client_disconnect,
            commands::agents::subagents_scan,
            commands::agents::subagents_import,
            commands::agents::card_review_get,
            commands::agents::card_thread_add,
            commands::agents::card_thread_resolve,
            commands::agents::card_review_decide,
            commands::agents::card_thread_promote_memory,
            commands::agents::agent_asset_roots_get,
            commands::agents::agent_asset_root_add,
            commands::agents::agent_asset_root_remove,
            commands::agents::agent_session_create,
            commands::agents::agent_session_list,
            commands::agents::agent_session_revoke,
            commands::agents::agent_session_revoke_all,
            commands::maintenance::maintenance_health,
            commands::maintenance::maintenance_sweep,
            commands::maintenance::maintenance_compact,
            commands::maintenance::maintenance_check,
            commands::maintenance::diagnostics_report,
            commands::backup_mirror_get,
            commands::backup_mirror_choose,
            commands::backup_mirror_clear,
            commands::reminder_create,
            commands::calendar::calendar_snapshot,
            commands::calendar::calendar_create,
            commands::calendar::calendar_placement,
            commands::calendar::calendar_set_placement,
            commands::calendar::calendar_save,
            commands::calendar::calendar_import,
            commands::reminder_delete,
            queries::reminder_list,
            queries::tag_list,
            queries::tag_pages,
            queries::link_graph,
            queries::node_map_snapshot,
            commands::node_map_edit,
            queries::page_unlinked_mentions,
            commands::database_create,
            commands::database_set_inline,
            commands::property_create,
            commands::property_update,
            commands::property_delete,
            commands::record_create,
            commands::record_set_value,
            commands::template_create,
            commands::history_save_version,
            commands::form_submit,
            commands::import_paste_table,
            commands::import_pick,
            commands::import_apply,
            commands::workspace_import,
            commands::import_cancel,
            commands::export_page,
            commands::export_database,
            commands::export_view,
            commands::export_theme,
            commands::export_workspace,
            commands::automation_save,
            commands::automation_set_enabled,
            commands::automation_delete,
            commands::automation_run_now,
            commands::button_press,
            commands::record_template_create,
            commands::record_template_update,
            commands::record_template_delete,
            commands::dashboard_create,
            commands::dashboard_save,
            commands::dashboard_set_placement,
            queries::dashboard_placement,
            queries::dashboard_usage,
            queries::chart_records,
            commands::history_checkpoint,
            commands::history_restore,
            commands::backup_create,
            commands::backup_export,
            commands::backup_download,
            commands::backup_delete,
            commands::backup_pick,
            commands::backup_restore,
            commands::record_duplicate,
            commands::view_update,
            commands::board_set_order,
            commands::view_create,
            commands::view_delete,
            commands::view_duplicate,
            commands::canvas_load,
            commands::canvas_apply,
            commands::canvas_board_list,
            commands::canvas_board_create,
            commands::canvas_board_rename,
            commands::canvas_board_duplicate,
            commands::canvas_board_delete,
            commands::canvas_board_load,
            commands::canvas_board_item_count,
            commands::canvas_board_apply,
            commands::canvas_board_settings_set,
            commands::canvas_archived_list,
            commands::canvas_item_restore,
            commands::canvas_review_get,
            commands::canvas_thread_add,
            commands::canvas_thread_resolve,
            commands::canvas_thread_update,
            commands::canvas_thread_delete,
            commands::canvas_question_answer,
            commands::canvas_review_decide,
            commands::block_delete,
            queries::workspace_get,
            queries::workspace_list,
            queries::workspace_stats,
            commands::backup_set_auto,
            queries::page_get,
            queries::page_list_children,
            queries::page_ancestors,
            queries::page_list_favorites,
            queries::page_list_trash,
            queries::block_list,
            queries::search_workspace,
            queries::page_list_recent,
            queries::page_backlinks,
            queries::page_titles,
            queries::page_preview,
            queries::database_get,
            queries::record_get,
            queries::query_records,
            queries::group_counts,
            queries::view_aggregates,
            queries::record_lookup,
            queries::database_list,
            queries::formula_preview,
            queries::record_previews,
            queries::template_list,
            queries::template_preview,
            queries::history_list,
            queries::automation_list,
            queries::automation_runs,
            queries::chart_data,
            queries::pivot_data,
            queries::record_template_list,
            queries::dashboard_get,
            queries::database_whereabouts,
            queries::history_get,
            queries::backup_list,
            queries::backup_preview,
        ])
        .build(context)
        .unwrap_or_else(|e| {
            tracing::error!(error = %e, "error while building Suivelle");
            #[cfg(windows)]
            {
                use std::os::windows::ffi::OsStrExt;
                use windows::core::PCWSTR;
                use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};
                let title: Vec<u16> = std::ffi::OsStr::new("Suivelle")
                    .encode_wide()
                    .chain(Some(0))
                    .collect();
                let msg: Vec<u16> =
                    std::ffi::OsStr::new(&format!("Suivelle could not start:\n\n{e}"))
                        .encode_wide()
                        .chain(Some(0))
                        .collect();
                unsafe {
                    MessageBoxW(
                        None,
                        PCWSTR(msg.as_ptr()),
                        PCWSTR(title.as_ptr()),
                        MB_OK | MB_ICONERROR,
                    );
                }
            }
            panic!("error while building Suivelle: {e}");
        })
        .run(|app, event| {
            match event {
                tauri::RunEvent::ExitRequested { api, code, .. } => {
                    if code.is_none() && shell::is_in_tray() {
                        api.prevent_exit();
                    }
                }
                #[cfg(target_os = "macos")]
                tauri::RunEvent::Reopen {
                    has_visible_windows,
                    ..
                } => {
                    if !has_visible_windows {
                        shell::show_window(app);
                    }
                }
                tauri::RunEvent::Exit => {
                    let writable = app.try_state::<SafeMode>().is_some_and(|m| m.0.is_none());
                    if let Some(db) = app.try_state::<database::Db>().filter(|_| writable) {
                        database::close_cleanly(&database::lock(&db.0));
                    }
                    // Closing during background preparation is not a clean database session.
                    if let Some(marker) = app
                        .try_state::<SessionMarker>()
                        .filter(|_| app.try_state::<SafeMode>().is_some())
                    {
                        let _ = std::fs::remove_file(&marker.0);
                    }
                }
                _ => {}
            }
        });
}
