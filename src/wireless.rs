//! Only accept the observed MINI-KEYBOARD HID-over-GATT collection.
//! Its VID/PID alone overlaps unrelated keyboards. Never persist its address.
use hidapi::{BusType, HidApi};
use windows::Devices::Bluetooth::{BluetoothConnectionStatus, BluetoothLEDevice};

fn address(path: &str) -> Option<u64> {
    let id = path.split('#').nth(1)?;
    let id = id
        .strip_prefix("{00001812-0000-1000-8000-00805f9b34fb}_dev_vid&0205ac_pid&022c_rev&011b_")?
        .strip_suffix("&col02")?;
    if id.len() != 12 || !id.bytes().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    u64::from_str_radix(id, 16).ok().filter(|a| *a != 0)
}

pub fn matches(path: &str, allowed: u64) -> bool {
    allowed != 0 && address(path) == Some(allowed)
}

fn connected(addr: u64) -> bool {
    let Ok(dev) = BluetoothLEDevice::FromBluetoothAddressAsync(addr).and_then(|op| op.join())
    else {
        return false;
    };
    let ok = dev
        .Name()
        .is_ok_and(|name| name.to_string_lossy().eq_ignore_ascii_case("MINI-KEYBOARD"))
        && dev
            .ConnectionStatus()
            .is_ok_and(|s| s == BluetoothConnectionStatus::Connected);
    let _ = dev.Close();
    ok
}

pub fn discover(api: &mut HidApi) -> u64 {
    if api.add_devices(0x05ac, 0x022c).is_err() {
        return 0;
    }
    let mut devices = api
        .device_list()
        .filter(|d| {
            matches!(d.bus_type(), BusType::Bluetooth)
                && d.usage_page() == 1
                && d.usage() == 6
                && d.product_string() == Some("MINI_KEYBOARD")
        })
        .filter_map(|d| address(&d.path().to_string_lossy().to_ascii_lowercase()))
        .filter(|a| connected(*a));
    let first = devices.next().unwrap_or_default();
    if devices.next().is_some() { 0 } else { first }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "requires a connected MINI-KEYBOARD over Bluetooth"]
    fn connected_pad() {
        let mut api = HidApi::new().unwrap();
        api.reset_devices().unwrap();
        assert!(discover(&mut api) != 0, "No verified Bluetooth keyboard");
    }
    #[test]
    fn only_verified_keyboard_collection_on_paired_device() {
        let path = r"\\?\hid#{00001812-0000-1000-8000-00805f9b34fb}_dev_vid&0205ac_pid&022c_rev&011b_112233445566&col02#test";
        let paired = 0x112233445566;
        assert!(matches(path, paired));
        assert!(!matches(path, 0));
        assert!(!matches(path, paired + 1));
        assert!(!matches(&path.replace("col02", "col03"), paired));
        assert!(!matches(&path.replace("00001812", "00001813"), paired));
        assert!(!matches("hid#vid_05ac&pid_022c", paired));
    }
}
