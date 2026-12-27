use std::collections::HashMap;
use std::path::Path;

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Profile {
    display_name: String,
    accent: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CatalogueSong {
    id: String,
    title: String,
    artist: String,
    anime: String,
    kind: String,
    year: i32,
    color: String,
    cover_class: String,
    cover_glyph: String,
    cover_word: String,
    availability: String,
}

fn open_database(app: &AppHandle) -> Result<Connection, String> {
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    std::fs::create_dir_all(&data_dir).map_err(|error| error.to_string())?;
    let connection =
        Connection::open(data_dir.join("hibiki.sqlite3")).map_err(|error| error.to_string())?;
    connection
        .execute_batch(
            "CREATE TABLE IF NOT EXISTS local_profile (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            display_name TEXT NOT NULL,
            accent TEXT NOT NULL DEFAULT 'violet'
        );
        CREATE TABLE IF NOT EXISTS catalogue_songs (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            artist TEXT NOT NULL,
            anime TEXT NOT NULL,
            kind TEXT NOT NULL,
            year INTEGER NOT NULL,
            color TEXT NOT NULL,
            cover_class TEXT NOT NULL,
            cover_glyph TEXT NOT NULL,
            cover_word TEXT NOT NULL,
            search_text TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS catalogue_title_idx ON catalogue_songs(title COLLATE NOCASE);",
        )
        .map_err(|error| error.to_string())?;
    Ok(connection)
}

#[tauri::command]
fn load_profile(app: AppHandle) -> Result<Option<Profile>, String> {
    let connection = open_database(&app)?;
    connection
        .query_row(
            "SELECT display_name, accent FROM local_profile WHERE id = 1",
            [],
            |row| {
                Ok(Profile {
                    display_name: row.get(0)?,
                    accent: row.get(1)?,
                })
            },
        )
        .optional()
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn save_profile(app: AppHandle, display_name: String, accent: String) -> Result<(), String> {
    let name = display_name.trim();
    if name.is_empty() || name.chars().count() > 20 {
        return Err("Display name must contain 1 to 20 characters.".into());
    }
    let allowed_accents = ["violet", "rose", "cyan", "amber"];
    if !allowed_accents.contains(&accent.as_str()) {
        return Err("Accent color is not supported.".into());
    }
    let connection = open_database(&app)?;
    connection.execute(
        "INSERT INTO local_profile (id, display_name, accent) VALUES (1, ?1, ?2)
         ON CONFLICT(id) DO UPDATE SET display_name = excluded.display_name, accent = excluded.accent",
        params![name, accent],
    ).map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
fn catalogue_count(app: AppHandle) -> Result<usize, String> {
    let connection = open_database(&app)?;
    let count: i64 = connection
        .query_row("SELECT COUNT(*) FROM catalogue_songs", [], |row| row.get(0))
        .map_err(|error| error.to_string())?;
    Ok(count.max(0) as usize)
}

#[tauri::command]
fn search_catalogue(
    app: AppHandle,
    query: String,
    filter: Option<String>,
    limit: usize,
    offset: usize,
) -> Result<Vec<CatalogueSong>, String> {
    let connection = open_database(&app)?;
    let filter = filter.filter(|value| !value.trim().is_empty());
    let safe_limit = limit.clamp(1, 100);
    let mut statement = connection.prepare(
        "SELECT id, title, artist, anime, kind, year, color, cover_class, cover_glyph, cover_word
         FROM catalogue_songs
         WHERE (?1 = '' OR instr(lower(search_text), lower(?1)) > 0)
           AND (?2 IS NULL OR instr(lower(kind), lower(?2)) > 0)
         ORDER BY title COLLATE NOCASE
         LIMIT ?3 OFFSET ?4",
    ).map_err(|error| error.to_string())?;
    let rows = statement
        .query_map(
            params![query.trim(), filter, safe_limit as i64, offset as i64],
            |row| {
                Ok(CatalogueSong {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    artist: row.get(2)?,
                    anime: row.get(3)?,
                    kind: row.get(4)?,
                    year: row.get(5)?,
                    color: row.get(6)?,
                    cover_class: row.get(7)?,
                    cover_glyph: row.get(8)?,
                    cover_word: row.get(9)?,
                    availability: "metadata".into(),
                })
            },
        )
        .map_err(|error| error.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())
}

fn tag_names(tag_ids: Option<&Value>, tags: &HashMap<String, String>) -> Vec<String> {
    tag_ids
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .filter_map(|id| tags.get(id).cloned())
        .collect()
}

fn string_field<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Value::as_str)
}

#[tauri::command]
fn import_karaokebase(app: AppHandle, source_path: String) -> Result<usize, String> {
    let root = Path::new(&source_path);
    let karaoke_dir = root.join("karaokes");
    let tags_dir = root.join("tags");
    if !karaoke_dir.is_dir() || !tags_dir.is_dir() {
        return Err(
            "Choose a Karaokebase folder containing both karaokes and tags directories.".into(),
        );
    }

    let mut tags = HashMap::<String, String>::new();
    for entry in std::fs::read_dir(&tags_dir).map_err(|error| error.to_string())? {
        let path = entry.map_err(|error| error.to_string())?.path();
        if path.extension().and_then(|ext| ext.to_str()) != Some("json") {
            continue;
        }
        let Ok(raw) = std::fs::read(&path) else {
            continue;
        };
        let Ok(value) = serde_json::from_slice::<Value>(&raw) else {
            continue;
        };
        let Some(tag) = value.get("tag").or_else(|| value.get("data")) else {
            continue;
        };
        let Some(id) = tag
            .get("tid")
            .or_else(|| tag.get("id"))
            .and_then(Value::as_str)
        else {
            continue;
        };
        let label = tag
            .get("i18n")
            .and_then(|i18n| i18n.get("eng"))
            .and_then(Value::as_str)
            .or_else(|| tag.get("name").and_then(Value::as_str))
            .or_else(|| {
                tag.get("i18n")
                    .and_then(|i18n| i18n.get("jpn"))
                    .and_then(Value::as_str)
            });
        if let Some(label) = label {
            tags.insert(id.to_owned(), label.to_owned());
        }
    }

    let connection = open_database(&app)?;
    let transaction = connection
        .unchecked_transaction()
        .map_err(|error| error.to_string())?;
    transaction
        .execute("DELETE FROM catalogue_songs", [])
        .map_err(|error| error.to_string())?;
    let colors = [
        "#ed846e", "#bb80d4", "#6a95de", "#d7a05d", "#66b6aa", "#d576a1", "#789cc5", "#ac9363",
    ];
    let mut insert = transaction
        .prepare(
            "INSERT OR REPLACE INTO catalogue_songs (id, title, artist, anime, kind, year, color, cover_class, cover_glyph, cover_word, search_text)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'cover-imported', ?8, ?9, ?10)",
        )
        .map_err(|error| error.to_string())?;
    let mut imported = 0usize;
    for entry in std::fs::read_dir(&karaoke_dir).map_err(|error| error.to_string())? {
        let path = entry.map_err(|error| error.to_string())?.path();
        if !path
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.ends_with(".kara.json"))
        {
            continue;
        }
        let Ok(raw) = std::fs::read(&path) else {
            continue;
        };
        let Ok(value) = serde_json::from_slice::<Value>(&raw) else {
            continue;
        };
        let Some(data) = value.get("data") else {
            continue;
        };
        let Some(id) = string_field(data, "kid") else {
            continue;
        };
        let title = data
            .get("titles")
            .and_then(|titles| titles.get("eng"))
            .and_then(Value::as_str)
            .or_else(|| {
                data.get("titles_default_language")
                    .and_then(Value::as_str)
                    .and_then(|language| data.get("titles").and_then(|titles| titles.get(language)))
                    .and_then(Value::as_str)
            })
            .or_else(|| string_field(data, "songname"))
            .unwrap_or("Untitled entry")
            .trim();
        let Some(tag_groups) = data.get("tags") else {
            continue;
        };
        let series = tag_names(tag_groups.get("series"), &tags);
        let mut singers = tag_names(tag_groups.get("singers"), &tags);
        singers.extend(tag_names(tag_groups.get("singergroups"), &tags));
        let song_types = tag_names(tag_groups.get("songtypes"), &tags);
        let anime = if series.is_empty() {
            "Unlinked series".into()
        } else {
            series.join(", ")
        };
        let artist = if singers.is_empty() {
            "Unknown artist".into()
        } else {
            singers.join(", ")
        };
        let kind = song_types
            .first()
            .cloned()
            .unwrap_or_else(|| "Karaoke".into());
        let year = data.get("year").and_then(Value::as_i64).unwrap_or(0) as i32;
        let color_index = u8::from_str_radix(id.get(0..2).unwrap_or("00"), 16).unwrap_or(0)
            as usize
            % colors.len();
        let color = colors[color_index];
        let cover_glyph = title.chars().next().unwrap_or('音').to_string();
        let cover_word = title
            .split(|character: char| character.is_whitespace() || ":–-".contains(character))
            .find(|part| part.chars().count() > 1)
            .unwrap_or("KARAOKE")
            .chars()
            .take(16)
            .collect::<String>()
            .to_uppercase();
        let mut search_fields = vec![
            title.to_owned(),
            artist.clone(),
            anime.clone(),
            kind.clone(),
        ];
        if let Some(titles) = data.get("titles").and_then(Value::as_object) {
            search_fields.extend(titles.values().filter_map(Value::as_str).map(str::to_owned));
        }
        if let Some(groups) = data.get("tags").and_then(Value::as_object) {
            for group in groups.values() {
                search_fields.extend(tag_names(Some(group), &tags));
            }
        }
        if let Some(song_name) = string_field(data, "songname") {
            search_fields.push(song_name.to_owned());
        }
        let search_text = search_fields.join(" ");
        insert
            .execute(params![
                id,
                title,
                artist,
                anime,
                kind,
                year,
                color,
                cover_glyph,
                cover_word,
                search_text
            ])
            .map_err(|error| error.to_string())?;
        imported += 1;
    }
    drop(insert);
    if imported == 0 {
        transaction.rollback().map_err(|error| error.to_string())?;
        return Err("No valid Karaokebase song metadata was found; the previous catalogue was kept.".into());
    }
    transaction.commit().map_err(|error| error.to_string())?;
    Ok(imported)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            load_profile,
            save_profile,
            catalogue_count,
            search_catalogue,
            import_karaokebase
        ])
        .run(tauri::generate_context!())
        .expect("error while running Hibiki");
}
