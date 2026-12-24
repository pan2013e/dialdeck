//! Only the 3 + 1, kind 11 layout. No firmware, layout or reset commands.
use anyhow::{Context, Result, ensure};
use hidapi::{HidApi, HidDevice};
use serde::{Deserialize, Serialize};
use std::{fs, path::Path, thread::sleep, time::Duration};

type Rows = Vec<Vec<u8>>;

fn matches_pad(d: &hidapi::DeviceInfo) -> bool {
    d.vendor_id() == 0x514c
        && d.product_id() == 0x8850
        && d.usage_page() == 0xff00
        && d.usage() == 1
}

// Poll only the configuration interface. The identity stays inside the watcher.
pub fn watch(
    wake: std::sync::mpsc::Receiver<()>,
    parked: &std::sync::atomic::AtomicBool,
    notify: impl Fn() -> bool,
) {
    let mut api = HidApi::new().ok();
    let mut previous = None;
    let mut forced = false;
    loop {
        if api.is_none() {
            api = HidApi::new().ok()
        }
        if let Some(ctx) = api.as_mut()
            && ctx
                .reset_devices()
                .and_then(|_| ctx.add_devices(0x514c, 0x8850))
                .is_ok()
        {
            let mut ids: Vec<_> = ctx
                .device_list()
                .filter(|d| matches_pad(d))
                .map(|d| (d.path().to_owned(), d.serial_number().map(String::from)))
                .collect();
            ids.sort();
            if should_refresh(previous.as_ref(), &ids, forced) && !notify() {
                break;
            }
            previous = Some(ids);
        }
        // Windows Raw Input wakes the watcher for device changes. Slow down
        // the safety poll while the settings renderer is absent.
        let interval = if parked.load(std::sync::atomic::Ordering::Relaxed) {
            Duration::from_secs(12)
        } else {
            Duration::from_millis(1200)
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
    let api = HidApi::new()?;
    let mut all = api.device_list().filter(|d| matches_pad(d));
    let info = all.next().context("未检测到 514C:8850，请用 USB 连接")?;
    ensure!(all.next().is_none(), "请只连接一台同型号设备");
    let serial = info.serial_number().unwrap_or_default().to_owned();
    let dev = info.open_device(&api)?;
    send(&dev, &[3, 0xfb, 0xfb, 0xfb])?;
    let r = read(&dev)?;
    ensure!(
        r[..5] == [3, 0xfb, 3, 1, 11],
        "固件或布局不匹配，已禁止写入"
    );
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
    send(d, &[3, 0xfa, 25, 0, 1])?;
    (1..=25)
        .map(|i| {
            let r = read(d)?;
            ensure!(r[..4] == [3, 0xfa, i, 1], "第一层返回了意外槽位");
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

pub fn probe() -> Result<Vec<Option<u8>>> {
    let (d, _) = connect()?;
    Ok(layer(&d)?.iter().map(|r| simple(r)).collect())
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

/// Zero-based layer 0 only. Kind 11 uses FE B0 for lights and FD FE FF
/// to commit. See WonKey internal/ch57/actions.go and ch57x-keyboard-tool PR 175.
/// Mode 1 needs nonzero RGB data on variants with per-key lighting.
fn effect_report(mode: u8) -> Result<[u8; 65]> {
    ensure!(mode <= 5, "Unsupported LED mode");
    let mut report = [0; 65];
    report[..5].copy_from_slice(&[3, 0xfe, 0xb0, 0, mode]);
    if mode == 1 {
        // A soft warm white for the base and the three physical keys.
        for rgb in report[5..17].as_chunks_mut::<3>().0 {
            rgb.copy_from_slice(&[128, 112, 88]);
        }
    }
    Ok(report)
}

/// The device cannot reliably report the current light state. Success means
/// both USB reports were sent; it does not establish the visible effect.
pub fn set_effect(mode: u8) -> Result<()> {
    let report = effect_report(mode)?;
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
            let report = effect_report(mode).unwrap();
            let mut sent = vec![];
            write_effect(&report, |b| {
                sent.push(b.to_vec());
                Ok(())
            })
            .unwrap();
            assert_eq!(sent.len(), 2);
            assert_eq!(sent[0].len(), 65);
            assert_eq!(&sent[0][..5], &[3, 0xfe, 0xb0, 0, mode]);
            assert!(sent[0][5..17].iter().all(|v| (*v == 0) == (mode == 0)));
            assert!(sent[0][17..].iter().all(|v| *v == 0));
            assert_eq!(sent[1], [3, 0xfd, 0xfe, 0xff]);
        }
        assert!(effect_report(6).is_err());
    }

    #[test]
    fn failed_light_write_does_not_commit() {
        let mut calls = 0;
        let report = effect_report(1).unwrap();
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
