use std::{
    fs,
    path::{Path, PathBuf},
};

use base64::{engine::general_purpose, Engine as _};
use serde::Serialize;
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

// Scene photos are user-provided. They are normalised to a bounded JPEG on the
// frontend before they reach this command, so the size limits here are a guard
// against a corrupted or hostile caller, not the normal path.
const MAX_SCENE_IMAGE_BYTES: usize = 16 * 1024 * 1024;
const MAX_SCENE_SOURCE_BYTES: u64 = 30 * 1024 * 1024;
const MAX_SCENE_ID_LEN: usize = 80;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SceneImageData {
    data_url: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedSceneImage {
    file_name: String,
    data_url: String,
}

fn scenes_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join("markcard").join("scenes"))
        .map_err(|err| format!("Failed to resolve the scene directory: {err}"))
}

fn validate_scene_id(scene_id: &str) -> Result<(), String> {
    if scene_id.is_empty()
        || scene_id.len() > MAX_SCENE_ID_LEN
        || !scene_id
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '-' || character == '_')
    {
        return Err("Invalid scene id".to_string());
    }
    Ok(())
}

fn scene_image_path(dir: &Path, scene_id: &str) -> PathBuf {
    dir.join(format!("{scene_id}.jpg"))
}

fn decode_scene_data_url(data_url: &str) -> Result<Vec<u8>, String> {
    let trimmed = data_url.trim();
    let (meta, encoded) = trimmed
        .split_once(',')
        .ok_or_else(|| "Invalid scene image data URL".to_string())?;
    if !meta.starts_with("data:image/jpeg;base64") {
        return Err("Scene images must be encoded as JPEG data URLs".to_string());
    }
    let bytes = general_purpose::STANDARD
        .decode(encoded)
        .map_err(|err| format!("Failed to decode the scene image: {err}"))?;
    if bytes.is_empty() {
        return Err("The scene image is empty".to_string());
    }
    // Base64 decoding is the allocation that can be abused by a long string;
    // reject anything that could not possibly fit the byte limit first.
    if encoded.len() > MAX_SCENE_IMAGE_BYTES * 2 {
        return Err("The scene image is too large".to_string());
    }
    if bytes.len() > MAX_SCENE_IMAGE_BYTES {
        return Err("The scene image exceeds the 16 MB limit".to_string());
    }
    Ok(bytes)
}

#[tauri::command]
pub async fn store_scene_image(
    app: AppHandle,
    scene_id: String,
    data_url: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        validate_scene_id(&scene_id)?;
        let bytes = decode_scene_data_url(&data_url)?;
        let dir = scenes_dir(&app)?;
        fs::create_dir_all(&dir).map_err(|err| {
            format!(
                "Failed to create the scene directory {}: {err}",
                dir.display()
            )
        })?;
        let target = scene_image_path(&dir, &scene_id);
        let temp = dir.join(format!("{scene_id}.jpg.tmp"));
        fs::write(&temp, &bytes)
            .map_err(|err| format!("Failed to write the scene image: {err}"))?;
        // `rename` cannot replace an existing file on Windows, so an update of
        // the same id goes through an explicit remove first.
        if target.exists() {
            fs::remove_file(&target).map_err(|err| {
                format!(
                    "Failed to replace the scene image {}: {err}",
                    target.display()
                )
            })?;
        }
        fs::rename(&temp, &target).map_err(|err| {
            let _ = fs::remove_file(&temp);
            format!("Failed to store the scene image: {err}")
        })?;
        Ok(())
    })
    .await
    .map_err(|err| format!("Task execution failed: {err}"))?
}

#[tauri::command]
pub async fn read_scene_image(app: AppHandle, scene_id: String) -> Result<SceneImageData, String> {
    tauri::async_runtime::spawn_blocking(move || {
        validate_scene_id(&scene_id)?;
        let dir = scenes_dir(&app)?;
        let path = scene_image_path(&dir, &scene_id);
        let metadata = fs::metadata(&path).map_err(|err| {
            format!(
                "Failed to inspect the scene image {}: {err}",
                path.display()
            )
        })?;
        if metadata.len() == 0 || metadata.len() > MAX_SCENE_IMAGE_BYTES as u64 {
            return Err("The stored scene image is empty or too large".to_string());
        }
        let bytes = fs::read(&path).map_err(|err| {
            format!(
                "Failed to read the scene image {}: {err}",
                path.display()
            )
        })?;
        let encoded = general_purpose::STANDARD.encode(bytes);
        Ok(SceneImageData {
            data_url: format!("data:image/jpeg;base64,{encoded}"),
        })
    })
    .await
    .map_err(|err| format!("Task execution failed: {err}"))?
}

#[tauri::command]
pub async fn delete_scene_image(app: AppHandle, scene_id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        validate_scene_id(&scene_id)?;
        let path = scene_image_path(&scenes_dir(&app)?, &scene_id);
        if !path.exists() {
            return Ok(());
        }
        fs::remove_file(&path).map_err(|err| {
            format!(
                "Failed to delete the scene image {}: {err}",
                path.display()
            )
        })
    })
    .await
    .map_err(|err| format!("Task execution failed: {err}"))?
}

#[tauri::command]
pub async fn pick_scene_image_file(app: AppHandle) -> Result<Option<PickedSceneImage>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let selected_path = app
            .dialog()
            .file()
            .add_filter("Image", &["png", "jpg", "jpeg", "webp", "avif", "bmp"])
            .blocking_pick_file();

        let Some(selected_path) = selected_path else {
            return Ok(None);
        };
        let source_path = selected_path
            .into_path()
            .map_err(|err| format!("Selected image path is not available: {err}"))?;
        let metadata = fs::metadata(&source_path).map_err(|err| {
            format!(
                "Failed to inspect image file {}: {err}",
                source_path.display()
            )
        })?;
        if !metadata.is_file() {
            return Err("Selected image path is not a file".to_string());
        }
        if metadata.len() == 0 || metadata.len() > MAX_SCENE_SOURCE_BYTES {
            return Err("Scene photos must be smaller than 30 MB".to_string());
        }
        let media_type = image_media_type(&source_path)?;
        let bytes = fs::read(&source_path).map_err(|err| {
            format!(
                "Failed to read image file {}: {err}",
                source_path.display()
            )
        })?;
        if bytes.len() as u64 > MAX_SCENE_SOURCE_BYTES {
            return Err("Scene photos must be smaller than 30 MB".to_string());
        }
        let encoded = general_purpose::STANDARD.encode(bytes);
        let file_name = source_path
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("scene")
            .to_string();
        Ok(Some(PickedSceneImage {
            file_name,
            data_url: format!("data:{media_type};base64,{encoded}"),
        }))
    })
    .await
    .map_err(|err| format!("Task execution failed: {err}"))?
}

fn image_media_type(path: &std::path::Path) -> Result<&'static str, String> {
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| value.to_ascii_lowercase())
        .unwrap_or_default();
    match extension.as_str() {
        "jpg" | "jpeg" | "jfif" => Ok("image/jpeg"),
        "png" => Ok("image/png"),
        "webp" => Ok("image/webp"),
        "avif" => Ok("image/avif"),
        "bmp" => Ok("image/bmp"),
        _ => Err("Unsupported scene photo format".to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scene_ids_reject_paths_and_empty_values() {
        let too_long = "x".repeat(81);
        for invalid in ["", "../escape", "a/b", "custom scene", too_long.as_str()] {
            assert!(validate_scene_id(invalid).is_err(), "{invalid:?} should be rejected");
        }
        assert!(validate_scene_id("custom-abc-123").is_ok());
        assert!(validate_scene_id("library").is_ok());
    }

    #[test]
    fn scene_data_urls_must_be_bounded_jpeg() {
        let ok = format!("data:image/jpeg;base64,{}", general_purpose::STANDARD.encode(b"abc"));
        assert_eq!(decode_scene_data_url(&ok).unwrap(), b"abc");
        assert!(decode_scene_data_url("data:image/png;base64,YWJj").is_err());
        assert!(decode_scene_data_url("not-a-data-url").is_err());
        assert!(decode_scene_data_url("data:image/jpeg;base64,").is_err());
    }
}
