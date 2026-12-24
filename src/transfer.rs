use crate::actions::{Config, Profile};
use anyhow::{Result, ensure};
use serde::{Deserialize, Serialize};
use std::{fs, io::Read, path::Path};

const FORMAT: &str = "dialdeck/v1";
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Portable {
    format: String,
    profiles: Vec<Profile>,
}

pub fn export(c: &Config) -> Result<String> {
    let mut file = Portable {
        format: FORMAT.into(),
        profiles: c.profiles.clone(),
    };
    for p in &mut file.profiles {
        p.lighting = false;
        if let Some(scene) = &mut p.scene {
            scene.enabled = false;
        }
        p.port = None;
    }
    c.validate()?;
    Ok(serde_json::to_string_pretty(&file)?)
}

pub fn import(text: &str) -> Result<Config> {
    ensure!(text.len() <= 4 * 1024 * 1024, "File exceeds 4 MiB");
    let data: Portable = serde_json::from_str(text.trim_start_matches('\u{feff}'))?;
    ensure!(data.format == FORMAT, "Expected format dialdeck/v1");
    let mut c = Config {
        profiles: data.profiles,
        language: "system".into(),
        theme: Default::default(),
        software_rendering: false,
        knob_left: false,
        paused: false,
        pinned: None,
    };
    for p in &mut c.profiles {
        p.lighting = false;
        if let Some(scene) = &mut p.scene {
            scene.enabled = false;
        }
        p.port = None;
        ensure!(
            !p.name.chars().any(char::is_control),
            "Invalid profile name"
        );
    }
    c.validate()?;
    ensure!(
        c.profiles[0].app.is_empty() && c.profiles[0].title.is_empty(),
        "First profile must be the default without a matcher"
    );
    Ok(c)
}

pub fn load(path: &Path) -> Result<Config> {
    let mut text = String::new();
    fs::File::open(path)?
        .take(4 * 1024 * 1024 + 1)
        .read_to_string(&mut text)?;
    import(&text)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn file_roundtrip() {
        let mut c = crate::actions::catalog();
        c.profiles[1].lighting = true;
        c.profiles[1].scene = Some(crate::lighting::Scene {
            enabled: true,
            palette: Default::default(),
        });
        c.profiles[1].port = Some(64444);
        c.pinned = Some(1);
        let text = export(&c).unwrap();
        assert!(!text.contains("64444"));
        let preview = serde_json::from_str::<Portable>(&text).unwrap();
        assert!(!preview.profiles[1].scene.unwrap().enabled);
        let untrusted = text
            .replace("\"lighting\": false", "\"lighting\": true")
            .replace("\"enabled\": false", "\"enabled\": true")
            .replace("\"port\": null", "\"port\": 9888");
        let safe = import(&untrusted).unwrap();
        assert!(
            safe.profiles
                .iter()
                .all(|p| !p.lighting && p.port.is_none())
        );
        assert!(!safe.profiles[1].scene.unwrap().enabled);
        c.profiles[0].scene = c.profiles[1].scene;
        assert!(c.validate().is_err());
        assert!(safe.pinned.is_none());
        assert!(import(&text.replace(FORMAT, "other")).is_err());
        assert!(import(&text.replace("Ctrl+Shift+G", "F15")).is_err());
    }
}
