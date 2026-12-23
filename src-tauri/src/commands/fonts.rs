use super::worker;
use crate::errors::{AppError, AppResult};
use std::io::Read;
use std::time::Duration;

const MAX_FONT_BYTES: usize = 16 * 1024 * 1024;
const ALLOWED_FONT_HOST: &str = "https://fonts.gstatic.com/";

fn validate_family(raw: &str) -> AppResult<String> {
    let clean = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    if clean.is_empty() || clean.len() > 64 {
        return Err(AppError::Validation(
            "Invalid Google Font family name.".into(),
        ));
    }
    if !clean.chars().all(|c| c.is_ascii_alphanumeric() || c == ' ') {
        return Err(AppError::Validation(
            "Google Font name may only contain letters, numbers, and spaces.".into(),
        ));
    }
    Ok(clean)
}

fn extract_font_url(css: &str) -> Option<String> {
    for chunk in css.split("url(").skip(1) {
        let Some(end) = chunk.find(')') else {
            continue;
        };
        let candidate = chunk[..end].trim().trim_matches(|c| c == '"' || c == '\'');
        if candidate.starts_with(ALLOWED_FONT_HOST) {
            return Some(candidate.to_string());
        }
    }
    None
}

fn fetch_google_font_ttf(family: &str) -> AppResult<(String, Vec<u8>)> {
    let encoded = family.replace(' ', "+");
    let css_url = format!("https://fonts.googleapis.com/css2?family={encoded}:wght@400");
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| AppError::Internal(format!("Could not create HTTP client: {e}")))?;

    // Google Fonts returns a direct TrueType (.ttf) file when given a legacy/non-woff2 User-Agent,
    // which users can double-click and install directly on Windows, macOS, or Linux.
    let css = client
        .get(&css_url)
        .header("User-Agent", "Mozilla/4.0")
        .send()
        .map_err(|e| AppError::Internal(format!("Could not reach Google Fonts: {e}")))?
        .error_for_status()
        .map_err(|e| {
            AppError::Validation(format!(
                "Font \"{family}\" was not found on Google Fonts: {e}"
            ))
        })?
        .text()
        .map_err(|e| AppError::Internal(format!("Could not read font stylesheet: {e}")))?;

    let font_url = extract_font_url(&css).ok_or_else(|| {
        AppError::Validation(format!("No downloadable font file found for \"{family}\"."))
    })?;

    let ext = if font_url.ends_with(".woff2") {
        "woff2"
    } else if font_url.ends_with(".otf") {
        "otf"
    } else {
        "ttf"
    };

    let resp = client
        .get(&font_url)
        .send()
        .map_err(|e| AppError::Internal(format!("Could not download font file: {e}")))?
        .error_for_status()
        .map_err(|e| AppError::Internal(format!("Google Fonts returned an error: {e}")))?;

    let mut bytes = Vec::new();
    resp.take((MAX_FONT_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|e| AppError::Internal(format!("Could not read font bytes: {e}")))?;
    if bytes.len() > MAX_FONT_BYTES {
        return Err(AppError::Validation(
            "Font file exceeds the 16 MB limit.".into(),
        ));
    }
    Ok((ext.to_string(), bytes))
}

#[tauri::command]
pub async fn font_save_google(app: tauri::AppHandle, family: String) -> AppResult<bool> {
    let clean = validate_family(&family)?;
    worker::dialog("font_save_google", move || {
        use tauri_plugin_dialog::DialogExt;
        let (ext, bytes) = fetch_google_font_ttf(&clean)?;
        let slug = clean.to_ascii_lowercase().replace(' ', "-");
        let default_name = format!("{slug}-regular.{ext}");
        let filter_label = match ext.as_str() {
            "woff2" => "WOFF2 font",
            "otf" => "OpenType font",
            _ => "TrueType font",
        };
        let Some(dest) = app
            .dialog()
            .file()
            .set_file_name(&default_name)
            .add_filter(filter_label, &[ext.as_str()])
            .blocking_save_file()
        else {
            return Ok(false);
        };
        let dest = dest
            .into_path()
            .map_err(|e| AppError::Internal(e.to_string()))?;
        std::fs::write(&dest, &bytes)
            .map_err(|e| AppError::Internal(format!("Could not save font file: {e}")))?;
        Ok(true)
    })
    .await
}
