//! Only the 3 + 1, kind 11 layout. No firmware, layout or reset commands.
use crate::lighting::Palette;
use anyhow::{Context, Result, ensure};
use hidapi::{HidApi, HidDevice};
use serde::{Deserialize, Serialize};
use std::{fs, path::Path, thread::sleep, time::Duration};

type Rows = Vec<Vec<u8>>;

const USB_VENDOR: u16 = 0x514c;
const USB_PRODUCT: u16 = 0x8850;
const LAYOUT: [u8; 5] = [3, 0xfb, 3, 1, 11];

#[cfg(windows)]
pub fn keyboard_path(name: &str) -> bool {
    let id = name.split('#').nth(1).unwrap_or_default();
    let prefix = format!("vid_{USB_VENDOR:04x}&pid_{USB_PRODUCT:04x}&mi_01");
    id.strip_prefix(&prefix)
        .is_some_and(|suffix| suffix.is_empty() || suffix.starts_with('&'))
}

fn matches_pad(d: &hidapi::DeviceInfo) -> bool {
    d.vendor_id() == USB_VENDOR
        && d.product_id() == USB_PRODUCT
        && d.usage_page() == 0xff00
        && d.usage() == 1
}

// Poll only the configuration interface. The identity stays inside the watcher.
pub fn watch(
    wake: std::sync::mpsc::Receiver<()>,
    parked: &std::sync::atomic::AtomicBool,
    notify: impl Fn(Option<(u64, Option<u8>)>) -> bool,
) {
    let mut api = HidApi::new().ok();
    let mut previous = None;
    let mut forced = false;
    #[cfg(windows)]
    let mut radio = (0, None);
    #[cfg(windows)]
    let mut checked = std::time::Instant::now();
    #[cfg(windows)]
    let mut candidates = vec![];
    let mut scanned = None::<std::time::Instant>;
    loop {
        let idle = parked.load(std::sync::atomic::Ordering::Relaxed);
        let interval = if cfg!(windows) {
            Duration::from_secs(if idle { 30 } else { 12 })
        } else {
            Duration::from_millis(1200)
        };
        if api.is_none() {
            api = HidApi::new().ok();
        }
        if (forced || scanned.is_none_or(|t| t.elapsed() >= interval))
            && let Some(ctx) = api.as_mut()
            && ctx
                .reset_devices()
                .and_then(|_| ctx.add_devices(USB_VENDOR, USB_PRODUCT))
                .is_ok()
        {
            scanned = Some(std::time::Instant::now());
            #[cfg(windows)]
            {
                candidates.clear();
                candidates = crate::wireless::candidates(ctx);
            }
            let mut ids: Vec<_> = ctx
                .device_list()
                .filter(|d| matches_pad(d))
                .map(|d| (d.path().to_owned(), d.serial_number().map(String::from)))
                .collect();
            ids.sort();
            if should_refresh(previous.as_ref(), &ids, forced) && !notify(None) {
                break;
            }
            previous = Some(ids);
        }
        // Raw Input notifies hotplug. Between scans only check link state
        // for known paired devices. The battery is an independent slow cache.
        #[cfg(windows)]
        let interval = {
            let addr = crate::wireless::discover(&candidates);
            if addr != radio.0 || (addr != 0 && checked.elapsed() >= Duration::from_secs(60)) {
                let next = (addr, crate::wireless::battery(addr));
                checked = std::time::Instant::now();
                if radio != next && !notify(Some(next)) {
                    break;
                }
                radio = next;
            }
            if candidates.is_empty() {
                interval
            } else {
                Duration::from_millis(if idle { 3000 } else { 1200 })
            }
        };
        forced = match wake.recv_timeout(interval) {
            Ok(()) => {
                sleep(Duration::from_millis(140));
                while wake.try_recv().is_ok() {}
                true
            }
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => false,
            Err(_) => break,
        };
    }
}
fn should_refresh<T: PartialEq>(old: Option<&T>, current: &T, forced: bool) -> bool {
    forced || old.is_some_and(|prior| prior != current)
}

fn connect() -> Result<(HidDevice, String)> {
    // HidApi::new already populates its device list. add_devices would append duplicates.
    let api = HidApi::new()?;
    let mut all = api.device_list().filter(|d| matches_pad(d));
    let info = all.next().context("未检测到 514C:8850，请用 USB 连接")?;
    ensure!(all.next().is_none(), "请只连接一台同型号设备");
    let serial = info.serial_number().unwrap_or_default().to_owned();
    let dev = info.open_device(&api)?;
    send(&dev, &[3, 0xfb, 0xfb, 0xfb])?;
    let r = read(&dev)?;
    ensure!(r[..5] == LAYOUT, "固件或布局不匹配，已禁止写入");
    Ok((dev, serial))
}

fn send(d: &HidDevice, bytes: &[u8]) -> Result<()> {
    let mut buf = [0; 65];
    buf[..bytes.len()].copy_from_slice(bytes);
    ensure!(d.write(&buf)? == 65, "HID 报告不完整");
    Ok(())
}

fn read(d: &HidDevice) -> Result<Vec<u8>> {
    let mut r = vec![0; 65];
    ensure!(
        d.read_timeout(&mut r, 1000)? == 65,
        "设备响应超时或长度异常"
    );
    Ok(r)
}

fn layer(d: &HidDevice) -> Result<Rows> {
    read_layer(d, 1)
}

fn read_layer(d: &HidDevice, n: u8) -> Result<Rows> {
    send(d, &[3, 0xfa, 25, 0, n])?;
    (1..=25)
        .map(|i| {
            let r = read(d)?;
            ensure!(r[..4] == [3, 0xfa, i, n], "Unexpected layer {n} slot");
            Ok(r)
        })
        .collect()
}

fn simple(r: &[u8]) -> Option<u8> {
    if r.len() == 65
        && r[4] == 1
        && r[5] <= 1
        && r[6..9] == [1, 0, 0]
        && r[10..].iter().all(|v| *v == 0)
    {
        Some(r[9])
    } else {
        None
    }
}

/// Bit 0..2 identify compatible layers. No layer is reported on switch.
#[derive(Default, Debug)]
pub struct LayerMap {
    pub codes: Vec<Option<u8>>,
    pub masks: Vec<u8>,
    pub letters: u32,
}
impl LayerMap {
    fn from_codes(codes: Vec<Option<u8>>, others: Option<[Vec<Option<u8>>; 2]>) -> Self {
        let mut map = Self {
            codes,
            masks: vec![0; 128],
            letters: 0,
        };
        let Some([second, third]) = others else {
            return map;
        };
        let mut slots = Vec::new();
        for key in 104..=109 {
            let mut iter = map
                .codes
                .iter()
                .enumerate()
                .filter(|(_, code)| **code == Some(key));
            let Some((i, _)) = iter.next() else {
                return map;
            };
            if iter.next().is_some() {
                return map;
            }
            slots.push(i);
        }
        // Ignore phantom slots from the larger layout. A complex mapping
        // cannot be identified by a single key, so prefer unknown.
        for (layer, rows) in [&map.codes, &second, &third].iter().enumerate() {
            for &slot in &slots {
                let Some(Some(code)) = rows.get(slot) else {
                    map.masks.fill(0);
                    map.letters = 0;
                    return map;
                };
                if let Some(m) = map.masks.get_mut(*code as usize) {
                    *m |= 1 << layer;
                }
                if (4..=29).contains(code) {
                    map.letters |= 1u32 << (*code - 4);
                }
            }
        }
        map
    }
    pub fn candidates(&self, k: u8) -> u8 {
        self.masks.get(k as usize).copied().unwrap_or_default()
    }
}

fn wireless_row(slot: u8, index: u8) -> Vec<u8> {
    let mut row = vec![0; 65];
    row[..21].copy_from_slice(&[
        3,
        250,
        slot,
        3,
        1,
        0,
        4,
        0,
        0,
        241,
        0,
        50,
        242,
        0,
        50,
        243,
        0,
        50,
        63 + index,
        0,
        50,
    ]);
    row
}

fn probe_code(row: &[u8]) -> Option<u8> {
    if row.len() == 65 && (63..=68).contains(&row[18]) && row == wireless_row(row[2], row[18] - 63)
    {
        return Some(row[18]);
    }
    simple(row)
}

pub fn probe() -> Result<LayerMap> {
    let (d, _) = connect()?;
    let codes = |n| -> Result<Vec<Option<u8>>> {
        Ok(read_layer(&d, n)?.iter().map(|r| probe_code(r)).collect())
    };
    let first = codes(1)?;
    let others = if cfg!(windows) && (104..=109).all(|k| first.contains(&Some(k))) {
        codes(2).and_then(|second| Ok([second, codes(3)?])).ok()
    } else {
        None
    };
    Ok(LayerMap::from_codes(first, others))
}

#[derive(Serialize, Deserialize)]
struct Backup {
    serial: String,
    rows: Rows,
    slots: [usize; 6],
}

fn resolve(rows: &Rows, codes: [u8; 6]) -> Result<[usize; 6]> {
    let mut slots = [0; 6];
    for (i, k) in codes.into_iter().enumerate() {
        ensure!(
            (4..=29).contains(&k) && !codes[..i].contains(&k),
            "校准需要六个不同的字母"
        );
        let mut found = rows
            .iter()
            .enumerate()
            .filter(|(_, r)| simple(r) == Some(k));
        slots[i] = found
            .next()
            .context("第一层没有对应的单键，请检查当前层")?
            .0;
        ensure!(found.next().is_none(), "存在重复键码，无法确定物理位置");
    }
    Ok(slots)
}

fn packet(row: &[u8]) -> Result<Vec<u8>> {
    ensure!(
        simple(row).is_some() && row[..2] == [3, 250] && (1..=25).contains(&row[2]) && row[3] == 1,
        "不支持的原始记录"
    );
    let mut p = row.to_vec();
    p[1] = 0xfd;
    Ok(p)
}

fn plan_update(current: &Rows, b: &Backup, restore: bool) -> Result<Rows> {
    ensure!(current.len() == 25 && b.rows.len() == 25, "备份不完整");
    let mut next = current.clone();
    for (i, &s) in b.slots.iter().enumerate() {
        ensure!(s < 25 && !b.slots[..i].contains(&s), "无效备份索引");
        let orig = &b.rows[s];
        packet(orig)?;
        ensure!(
            orig[2] as usize == s + 1 && (4..=29).contains(&orig[9]),
            "备份槽位无效"
        );
        let target = 104 + i as u8;
        ensure!(
            current[s] == *orig || (restore && simple(&current[s]) == Some(target)),
            "槽位 {} 已由其他配置修改，停止操作",
            s + 1
        );
        next[s] = orig.clone();
        if !restore {
            next[s][5] = 0;
            next[s][9] = target;
        }
    }
    Ok(next)
}

fn update(d: &HidDevice, b: &Backup, restore: bool) -> Result<()> {
    let mut current = layer(d)?;
    let next = plan_update(&current, b, restore)?;
    for s in b.slots {
        if current[s] == next[s] {
            continue;
        }
        send(d, &packet(&next[s])?)?;
        sleep(Duration::from_millis(40));
        send(d, &[3, 0xfd, 0xfe, 0xff])?;
        sleep(Duration::from_millis(1000));
        let check = layer(d)?;
        ensure!(
            if restore {
                check[s] == next[s]
            } else {
                simple(&check[s]) == simple(&next[s])
            } && (0..25).all(|j| j == s || current[j] == check[j]),
            "槽位 {} 回读不符，已停止。请保留备份并检查设备。",
            s + 1
        );
        current = check;
    }
    Ok(())
}

fn plan_radio(rows: &Rows, backup: &Backup, restore: bool) -> Result<Rows> {
    ensure!(
        rows.len() == 25 && backup.rows.len() == 25,
        "Incomplete layer 3"
    );
    let mut next = rows.clone();
    for (i, &s) in backup.slots.iter().enumerate() {
        ensure!(s < 25 && !backup.slots[..i].contains(&s), "Invalid slot");
        let original = &backup.rows[s];
        ensure!(
            simple(original).is_some_and(|k| (4..=29).contains(&k))
                && original[..4] == [3, 250, (s + 1) as u8, 3],
            "Layer 3 must use simple letter keys"
        );
        let expected = wireless_row((s + 1) as u8, i as u8);
        ensure!(
            rows[s] == *original || (restore && rows[s] == expected),
            "Layer 3 slot {} changed",
            s + 1
        );
        next[s] = if restore { original.clone() } else { expected };
    }
    Ok(next)
}

pub fn change_radio(dir: &Path, restore: bool) -> Result<()> {
    use std::io::Write;
    ensure!(cfg!(windows), "Windows only");
    let (d, serial) = connect()?;
    ensure!(!serial.is_empty(), "Missing serial number");
    let path = dir.join("wireless-layer.json");
    let mut rows = read_layer(&d, 3)?;
    let backup = if restore {
        let b: Backup = serde_json::from_slice(&fs::read(&path)?)?;
        ensure!(b.serial == serial, "Device does not match backup");
        b
    } else {
        let first = layer(&d)?;
        let mut slots = [0; 6];
        for (i, slot) in slots.iter_mut().enumerate() {
            let matches: Vec<_> = first
                .iter()
                .enumerate()
                .filter(|(_, r)| simple(r) == Some(104 + i as u8))
                .collect();
            ensure!(matches.len() == 1, "Set up layer 1 first");
            *slot = matches[0].0;
        }
        Backup {
            serial,
            rows: rows.clone(),
            slots,
        }
    };
    let next = plan_radio(&rows, &backup, restore)?;
    if !restore {
        let bytes = serde_json::to_vec_pretty(&backup)?;
        let mut file = fs::File::create_new(&path)?;
        file.write_all(&bytes)?;
        file.sync_all()?;
    }
    for s in backup.slots {
        if rows[s] == next[s] {
            continue;
        }
        let mut report = next[s].clone();
        report[1] = 0xfd;
        send(&d, &report)?;
        sleep(Duration::from_millis(40));
        send(&d, &[3, 0xfd, 0xfe, 0xff])?;
        sleep(Duration::from_millis(1000));
        rows[s] = next[s].clone();
        ensure!(
            read_layer(&d, 3)? == rows,
            "Layer 3 verification failed. Keep the backup."
        );
    }
    if restore {
        fs::rename(path, dir.join("last-wireless-restored.json"))?;
    }
    Ok(())
}

pub fn change(dir: &Path, calibration: Option<[u8; 6]>) -> Result<()> {
    let (d, serial) = connect()?;
    ensure!(
        !serial.is_empty(),
        "设备没有序列号，无法安全配对备份。可用厂商工具设置 F13–F18"
    );
    let path = dir.join("original.json");
    if let Some(codes) = calibration {
        let rows = layer(&d)?;
        ensure!(
            rows.iter()
                .filter_map(|r| simple(r))
                .all(|k| !(104..=109).contains(&k)),
            "已有 F13–F18 映射，请先检查第一层"
        );
        let slots = resolve(&rows, codes)?;
        let b = Backup {
            serial,
            rows,
            slots,
        };
        let mut f = fs::File::create_new(&path).context("无法创建备份。若已绑定，请先恢复")?;
        serde_json::to_writer(&mut f, &b)?;
        f.sync_all()?;
        update(&d, &b, false)
    } else {
        let b: Backup = serde_json::from_slice(&fs::read(&path)?)?;
        ensure!(b.serial == serial, "设备序列号与备份不符");
        update(&d, &b, true)?;
        fs::rename(&path, dir.join("last-restored.json"))?;
        Ok(())
    }
}

/// This unit uses RGB triplets 5..8, 8..11 and 11..14 for the three keys.
/// The USB indicator did not follow these channels. Do not guess at its controls.
fn effect_report(mode: u8, palette: Palette) -> Result<[u8; 65]> {
    ensure!(mode <= 5, "Unsupported LED mode");
    let mut report = [0; 65];
    report[..5].copy_from_slice(&[3, 0xfe, 0xb0, 0, mode]);
    if mode == 1 {
        palette.encode(&mut report)?;
    }
    Ok(report)
}

/// USB delivery does not establish the visible effect.
pub fn set_effect(mode: u8, palette: Palette) -> Result<()> {
    let report = effect_report(mode, palette)?;
    let (d, _) = connect()?;
    write_effect(&report, |buf| send(&d, buf))
}

fn write_effect(report: &[u8; 65], mut write: impl FnMut(&[u8]) -> Result<()>) -> Result<()> {
    write(report)?;
    sleep(Duration::from_millis(40));
    write(&[3, 0xfd, 0xfe, 0xff])
}

#[cfg(test)]
mod tests {
    #[test]
    fn lights_target_only_the_first_layer() {
        for mode in [0, 1] {
            let report = effect_report(mode, Palette::default()).unwrap();
            let mut sent = vec![];
            write_effect(&report, |b| {
                sent.push(b.to_vec());
                Ok(())
            })
            .unwrap();
            assert_eq!(sent.len(), 2);
            assert_eq!(sent[0].len(), 65);
            assert_eq!(&sent[0][..5], &[3, 0xfe, 0xb0, 0, mode]);
            assert!(sent[0][5..14].iter().all(|v| (*v == 0) == (mode == 0)));
            assert!(sent[0][14..].iter().all(|v| *v == 0));
            assert_eq!(sent[1], [3, 0xfd, 0xfe, 0xff]);
        }
        assert!(effect_report(6, Palette::default()).is_err());
    }

    #[test]
    fn failed_light_write_does_not_commit() {
        let mut calls = 0;
        let report = effect_report(1, Palette::default()).unwrap();
        assert!(
            write_effect(&report, |_| {
                calls += 1;
                anyhow::bail!("offline")
            })
            .is_err()
        );
        assert_eq!(calls, 1);
        assert!(
            write_effect(&report, |b| {
                ensure!(b.len() == 65, "commit failed");
                Ok(())
            })
            .is_err()
        );
    }

    #[test]
    fn layer_evidence_only_uses_bound_slots_and_preserves_ambiguity() {
        let first = vec![
            Some(104),
            Some(105),
            Some(106),
            Some(4),
            Some(107),
            Some(108),
            Some(109),
        ];
        let factory = vec![
            Some(4),
            Some(5),
            Some(6),
            Some(7),
            Some(19),
            Some(20),
            Some(21),
        ];
        let mut last = factory.clone();
        last[1] = Some(110);
        let map = LayerMap::from_codes(first.clone(), Some([factory.clone(), last]));
        assert_eq!(map.candidates(104), 1);
        assert_eq!(map.candidates(4), 6);
        assert_eq!(map.candidates(5), 2);
        assert_eq!(map.candidates(110), 4);
        assert_eq!(map.candidates(7), 0);
        assert_eq!(map.letters & 8, 0);
        assert_eq!(LayerMap::from_codes(first, None).candidates(104), 0);
    }
    #[test]
    fn third_layer_restore_is_scoped_and_rejects_conflicts() {
        let rows: Rows = (1..=25)
            .map(|s| {
                let mut r = vec![0; 65];
                r[..10].copy_from_slice(&[3, 250, s, 3, 1, 1, 1, 0, 0, s + 3]);
                r
            })
            .collect();
        let b = Backup {
            rows: rows.clone(),
            slots: [0, 1, 2, 15, 16, 17],
            serial: "test".into(),
        };
        let mut next = plan_radio(&rows, &b, false).unwrap();
        for (i, s) in b.slots.iter().enumerate() {
            assert_eq!(probe_code(&next[*s]), Some(63 + i as u8));
            assert_eq!(next[*s][3], 3);
        }
        assert_eq!(next[7], rows[7]);
        next[0] = rows[0].clone();
        assert_eq!(plan_radio(&next, &b, true).unwrap(), rows);
        next[1][18] = 4;
        assert!(plan_radio(&next, &b, true).is_err());
    }
    #[test]
    #[cfg(windows)]
    fn match_only_the_keyboard_interface() {
        assert!(keyboard_path(r"\\?\hid#vid_514c&pid_8850&mi_01&col02#test"));
        assert!(!keyboard_path(r"\\?\hid#vid_514c&pid_8850&mi_00#test"));
        assert!(!keyboard_path(r"\\?\hid#vid_514c&pid_8850&mi_011#test"));
    }
    #[test]
    fn refresh_on_attach_detach_and_fast_replug() {
        let empty = Vec::<u8>::new();
        let pad = vec![1];
        assert!(!super::should_refresh(None, &pad, false));
        assert!(!super::should_refresh(Some(&pad), &pad, false));
        assert!(super::should_refresh(Some(&pad), &empty, false));
        assert!(super::should_refresh(Some(&empty), &pad, false));
        assert!(super::should_refresh(Some(&pad), &pad, true));
    }
    use super::*;
    #[test]
    fn restore_partial_update_and_reject_conflicts() {
        let rows: Rows = (1..=25)
            .map(|i| {
                let mut r = vec![0; 65];
                r[..10].copy_from_slice(&[3, 250, i, 1, 1, 1, 1, 0, 0, i + 3]);
                r
            })
            .collect();
        let backup = Backup {
            serial: "test".into(),
            rows: rows.clone(),
            slots: [2, 1, 0, 18, 17, 16],
        };
        let mut written = plan_update(&rows, &backup, false).unwrap();
        assert_eq!(written[2][9], 104);
        assert_eq!(written[16][9], 109);
        assert_eq!(written[10], rows[10]);
        written[16] = rows[16].clone();
        assert_eq!(plan_update(&written, &backup, true).unwrap(), rows);
        written[1][9] = 0x40;
        assert!(plan_update(&written, &backup, true).is_err());
    }
    #[test]
    fn match_by_code() {
        let mut rows = Rows::new();
        for i in 1..=25 {
            let mut r = vec![0; 65];
            r[..10].copy_from_slice(&[3, 250, i, 1, 1, 1, 1, 0, 0, i + 3]);
            rows.push(r)
        }
        assert_eq!(
            resolve(&rows, [4, 5, 6, 22, 21, 20]).unwrap(),
            [0, 1, 2, 18, 17, 16]
        );
        assert!(resolve(&rows, [4, 4, 6, 22, 21, 20]).is_err());
        assert_eq!(packet(&rows[0]).unwrap()[..4], [3, 253, 1, 1]);
        rows[1][6] = 2;
        assert!(resolve(&rows, [4, 5, 6, 22, 21, 20]).is_err());
        assert!(packet(&rows[1]).is_err());
    }
}
