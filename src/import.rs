//! Reads a character from whichever app the player made it in: an Aurora save, a character
//! sheet PDF (D&D Beyond's export or the official fillable sheet), a Foundry VTT actor, or a
//! Fight Club 5e or Fantasy Grounds character file, or the tracker's own form. Everything happens on the player's own
//! file; nothing is fetched from an app or a website.

use std::{fs, path::Path};

use crate::aurora::{ImportError, ImportedCharacter, import_character_with_content};

mod enrich;
mod fantasy_grounds;
mod fight_club;
pub mod form;
mod formula;
mod foundry;
mod library;
mod numbers;
mod pdf;
mod sheet;
mod text;
mod xml;

/// The ability the 2024 rules name for a tool, such as "Dexterity" for thieves' tools.
pub(crate) fn tool_ability(name: &str) -> Option<&'static str> {
    library::tool(name)?
        .html
        .split_once("Ability:</b> ")?
        .1
        .split(|ch: char| !ch.is_alphabetic())
        .next()
}

/// True for a character made in the tracker's own form, which can open it again.
pub fn made_here(path: &Path) -> bool {
    path.extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
        && fs::read(path).is_ok_and(|bytes| form::is_form(&decode(&bytes)))
}

/// The files a player can pick, by extension.
pub const EXTENSIONS: [&str; 4] = ["dnd5e", "pdf", "json", "xml"];

/// Imports `path`, telling the app by the file's contents. The content files only matter to an
/// Aurora save, which names its rules without holding them.
pub fn import_file(path: &Path, content_paths: &[&Path]) -> Result<ImportedCharacter, ImportError> {
    let bytes = fs::read(path).map_err(|source| ImportError::Read {
        path: path.to_owned(),
        source,
    })?;
    let problem = |message: String| ImportError::Structure {
        path: path.to_owned(),
        message,
    };
    let mut sheet = match App::of(&bytes, path) {
        App::Aurora => return import_character_with_content(path, content_paths),
        App::Pdf => pdf::read(&bytes),
        App::Json => {
            let text = decode(&bytes);
            if form::is_form(&text) {
                form::read(&text)
            } else {
                foundry::read(&text)
            }
        }
        App::FightClub => fight_club::read(&xml::repair(decode(&bytes))),
        App::FantasyGrounds => fantasy_grounds::read(&xml::repair(decode(&bytes))),
        App::Unknown => Err(
            "this is not a character file the tracker can read. It opens Aurora saves (.dnd5e), \
             character sheet PDFs from D&D Beyond, Foundry VTT exports (.json), and Fight Club 5e \
             and Fantasy Grounds characters (.xml)"
                .into(),
        ),
    }
    .map_err(problem)?;
    sheet.file = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    if sheet.name.is_empty() {
        sheet.name = path
            .file_stem()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default();
    }
    Ok(sheet.into_character())
}

#[derive(Debug, PartialEq, Eq)]
enum App {
    Aurora,
    Pdf,
    Json,
    FightClub,
    FantasyGrounds,
    Unknown,
}

impl App {
    fn of(bytes: &[u8], path: &Path) -> Self {
        let head = &bytes[..bytes.len().min(1024)];
        if head.windows(5).any(|window| window == b"%PDF-") {
            return Self::Pdf;
        }
        let extension = path
            .extension()
            .map(|extension| extension.to_string_lossy().to_ascii_lowercase());
        // The Aurora importer explains what is wrong with its own files.
        if extension.as_deref() == Some("dnd5e") {
            return Self::Aurora;
        }
        let text = String::from_utf8_lossy(head);
        let text = text.trim_start_matches('\u{feff}').trim_start();
        if text.starts_with(['{', '[']) {
            return Self::Json;
        }
        match root_name(text) {
            Some("pc" | "compendium") => Self::FightClub,
            Some("root") => Self::FantasyGrounds,
            Some("character") => Self::Aurora,
            _ => Self::Unknown,
        }
    }
}

/// The first element's name, past the declaration, comments and doctype.
fn root_name(text: &str) -> Option<&str> {
    let mut rest = text;
    loop {
        let tail = rest.split_once('<')?.1;
        if let Some(comment) = tail.strip_prefix("!--") {
            rest = comment.split_once("-->")?.1;
        } else if tail.starts_with(['?', '!']) {
            rest = tail.split_once('>')?.1;
        } else {
            return tail.split(|ch: char| !ch.is_ascii_alphanumeric()).next();
        }
    }
}

/// UTF-8, or UTF-16 with a byte order mark, or the Windows western encoding older apps write.
fn decode(bytes: &[u8]) -> String {
    let wide = |bytes: &[u8], read: fn([u8; 2]) -> u16| {
        let units: Vec<_> = bytes
            .chunks_exact(2)
            .map(|pair| read([pair[0], pair[1]]))
            .collect();
        String::from_utf16_lossy(&units)
    };
    match bytes {
        [0xef, 0xbb, 0xbf, rest @ ..] => String::from_utf8_lossy(rest).into_owned(),
        [0xff, 0xfe, rest @ ..] => wide(rest, u16::from_le_bytes),
        [0xfe, 0xff, rest @ ..] => wide(rest, u16::from_be_bytes),
        _ => match std::str::from_utf8(bytes) {
            Ok(text) => text.to_owned(),
            Err(_) => bytes.iter().map(|byte| windows_1252(*byte)).collect(),
        },
    }
}

fn windows_1252(byte: u8) -> char {
    const HIGH: [char; 32] = [
        '€', ' ', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', ' ', 'Ž', ' ', ' ', '‘',
        '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', ' ', 'ž', 'Ÿ',
    ];
    match byte {
        0x80..=0x9f => HIGH[usize::from(byte - 0x80)],
        _ => char::from(byte),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn files_are_told_apart_by_what_they_hold() {
        let app = |text: &str, name: &str| App::of(text.as_bytes(), Path::new(name));
        assert_eq!(app("%PDF-1.7", "sheet.pdf"), App::Pdf);
        assert_eq!(app("\u{feff} {\"name\": 1}", "a.json"), App::Json);
        assert_eq!(
            app(
                "<?xml version=\"1.0\"?>\n<!-- a <b> -->\n<pc version=\"5\">",
                "a.xml"
            ),
            App::FightClub
        );
        assert_eq!(app("<root version=\"4.6\">", "a.xml"), App::FantasyGrounds);
        assert_eq!(app("<character>", "a.xml"), App::Aurora);
        assert_eq!(app("anything", "a.DND5E"), App::Aurora);
        assert_eq!(app("hello", "a.txt"), App::Unknown);
    }

    #[test]
    fn older_encodings_are_decoded() {
        assert_eq!(decode(b"caf\xe9 \x93hi\x94"), "café “hi”");
        assert_eq!(decode("naïve".as_bytes()), "naïve");
        assert_eq!(decode(&[0xff, 0xfe, b'a', 0, 0xe9, 0]), "aé");
    }
}
