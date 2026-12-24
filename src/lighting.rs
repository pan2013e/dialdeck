//! Observed on the 3-key kind-11 unit: static RGB starts at offset 5,
//! including report ID. The larger K8850 layout must not be assumed here.
use anyhow::{Result, ensure};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::Path,
    time::{Duration, Instant},
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Zone {
    pub color: [u8; 3],
    pub enabled: bool,
    pub brightness: u8,
}

impl Zone {
    pub fn rgb(self) -> [u8; 3] {
        if !self.enabled {
            return [0; 3];
        }
        self.color
            .map(|v| ((u16::from(v) * u16::from(self.brightness) + 50) / 100) as u8)
    }
}

impl Default for Zone {
    fn default() -> Self {
        Self {
            color: [128, 112, 88],
            enabled: true,
            brightness: 100,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize, Default)]
#[serde(transparent)]
pub struct Palette(pub [Zone; 3]);

pub type Patch = [Option<[u8; 3]>; 3];

impl Palette {
    pub fn oriented(mut self, left: bool) -> Self {
        if left {
            self.0.swap(0, 2);
        }
        self
    }
    /// Preserve a partial mask, but make the master On button useful even
    /// after applying a palette with all three zones set to zero.
    pub fn power_on(mut self) -> Self {
        if self.0.iter().all(|z| z.rgb() == [0; 3]) {
            for zone in &mut self.0 {
                zone.enabled = true;
                if zone.brightness == 0 {
                    zone.brightness = 100;
                }
                if zone.rgb() == [0; 3] {
                    *zone = Zone::default();
                }
            }
        }
        self
    }

    pub fn with_patch(mut self, patch: Patch) -> Self {
        for (zone, color) in self.0.iter_mut().zip(patch) {
            if let Some(rgb) = color {
                zone.enabled = rgb != [0; 3];
                if zone.enabled {
                    zone.color = rgb;
                    zone.brightness = 100;
                }
            }
        }
        self
    }

    pub fn validate(self) -> Result<()> {
        ensure!(
            self.0.iter().all(|z| z.brightness <= 100),
            "Brightness must be 0–100"
        );
        Ok(())
    }

    pub fn load(dir: &Path) -> Self {
        fs::read(dir.join("backlight.json"))
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Self>(&bytes).ok())
            .filter(|p| p.validate().is_ok())
            .unwrap_or_default()
    }

    pub fn save(self, dir: &Path) -> Result<()> {
        self.validate()?;
        let tmp = dir.join("backlight.tmp");
        fs::write(&tmp, serde_json::to_vec_pretty(&self)?)?;
        fs::rename(tmp, dir.join("backlight.json"))?;
        Ok(())
    }

    pub fn encode(self, report: &mut [u8; 65]) -> Result<()> {
        self.validate()?;
        for (index, zone) in self.0.iter().enumerate() {
            let offset = 5 + 3 * index;
            report[offset..offset + 3].copy_from_slice(&zone.rgb());
        }
        Ok(())
    }
}

/// Only static, calibrated key colors can follow the foreground.
#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Scene {
    #[serde(default)]
    pub enabled: bool,
    pub palette: Palette,
}

#[derive(Default)]
pub struct Follower {
    primed: bool,
    target: Option<(usize, Palette)>,
    since: Option<Instant>,
    last: Option<Instant>,
    sent: Option<[[u8; 3]; 3]>,
}
impl Follower {
    pub fn reset(&mut self) {
        *self = Self {
            last: self.last,
            ..Default::default()
        };
    }
    pub fn interrupt(&mut self) {
        self.since = None;
        self.sent = None;
    }
    /// Observe every sample, including departures. Consume a stable transition
    /// once, even when a device write fails. Never replay on a fresh connection.
    pub fn poll(
        &mut self,
        target: Option<(usize, Palette)>,
        available: bool,
        now: Instant,
    ) -> Option<Palette> {
        if !self.primed || self.target != target {
            self.since = self.primed.then_some(now);
            self.primed = true;
            self.target = target;
            return None;
        }
        let (_, palette) = target?;
        if !available
            || now.duration_since(self.since?) < Duration::from_millis(1200)
            || self
                .last
                .is_some_and(|t| now.duration_since(t) < Duration::from_secs(15))
        {
            return None;
        }
        self.since = None;
        let rgb = palette.0.map(Zone::rgb);
        if self.sent == Some(rgb) {
            return None;
        }
        self.last = Some(now);
        self.sent = Some(rgb);
        Some(palette)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn follow_only_stable_entries_with_spacing_and_no_replay() {
        let mut f = Follower::default();
        let t = Instant::now();
        let a = Some((1, Palette::default()));
        let b = Some((
            2,
            Palette::default().with_patch([Some([1, 2, 3]), None, None]),
        ));
        let mut poll = |ms, target, available| {
            f.poll(target, available, t + Duration::from_millis(ms))
                .is_some()
        };
        assert!(!poll(0, a, true));
        assert!(!poll(2000, a, true));
        assert!(!poll(2100, None, true));
        assert!(!poll(2200, b, true));
        assert!(!poll(3000, a, true));
        assert!(!poll(4200, a, false));
        assert!(poll(4300, a, true));
        assert!(!poll(4400, b, true));
        assert!(!poll(6500, b, true));
        assert!(!poll(7000, None, true));
        assert!(!poll(20000, a, true));
        assert!(!poll(22000, a, true));
        assert!(!poll(23000, b, true));
        assert!(poll(24200, b, true));
        f.reset();
        assert!(f.poll(a, true, t + Duration::from_secs(60)).is_none());
        assert!(f.poll(a, true, t + Duration::from_secs(90)).is_none());
    }

    #[test]
    fn observed_key_colors_follow_the_three_first_rgb_triplets() {
        let mut scene = Palette::default();
        for (zone, color) in scene
            .0
            .iter_mut()
            .zip([[118, 105, 0], [135, 0, 0], [0, 120, 0]])
        {
            zone.color = color;
        }
        let mut out = [0; 65];
        scene.encode(&mut out).unwrap();
        assert_eq!(&out[5..14], &[118, 105, 0, 135, 0, 0, 0, 120, 0]);
        assert_eq!(scene.oriented(true).0[0], scene.0[2]);
        assert_eq!(scene.oriented(true).oriented(true), scene);
        scene.0[0].brightness = 50;
        scene.0[1].enabled = false;
        scene.encode(&mut out).unwrap();
        assert_eq!(&out[5..14], &[59, 53, 0, 0, 0, 0, 0, 120, 0]);
        scene.0[1].enabled = true;
        assert_eq!(scene.0[1].rgb(), [135, 0, 0]);
    }
    #[test]
    fn master_power_restores_last_palette() {
        let mut scene = Palette::default();
        scene.0[0].enabled = false;
        assert_eq!(scene.power_on(), scene);
        scene.0[1].brightness = 0;
        scene.0[2].color = [0; 3];
        assert!(scene.power_on().0.iter().all(|z| z.rgb() != [0; 3]));
    }

    #[test]
    fn reject_out_of_range_and_incomplete_scenes() {
        let mut scene = Palette::default();
        scene.0[2].brightness = 101;
        assert!(scene.encode(&mut [0; 65]).is_err());
        assert!(serde_json::from_str::<Palette>("[]").is_err());
        assert!(
            serde_json::from_str::<Zone>(r#"{"color":[256,0,0],"enabled":true,"brightness":50}"#)
                .is_err()
        );
    }
}
