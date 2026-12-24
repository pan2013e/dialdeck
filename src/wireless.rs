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

/// Read Windows' cached battery value for this paired device only. No
/// Bluetooth requests, elevated privileges or hard-coded instance path.
pub fn battery(address: u64) -> Option<u8> {
    use windows_sys::{
        Win32::{
            Devices::{DeviceAndDriverInstallation::*, Properties::DEVPROP_TYPE_BYTE},
            Foundation::DEVPROPKEY,
        },
        core::{GUID, w},
    };
    if address == 0 {
        return None;
    }
    let filter = w!("BTHLE");
    let flags = CM_GETIDLIST_FILTER_ENUMERATOR | CM_GETIDLIST_FILTER_PRESENT;
    let mut length = 0;
    let prefix = format!("BTHLE\\DEV_{address:012X}\\");
    let key = DEVPROPKEY {
        fmtid: GUID::from_u128(0x104ea319_6ee2_4701_bd47_8ddbf425bbe5),
        pid: 2,
    };
    // SAFETY: cfgmgr32 writes into the requested MULTI_SZ buffer. We pass a
    // pointer only to a NUL-terminated entry and supply a one-byte output.
    unsafe {
        if CM_Get_Device_ID_List_SizeW(&mut length, filter, flags) != CR_SUCCESS || length == 0 {
            return None;
        }
        let mut ids = vec![0u16; length as usize];
        if CM_Get_Device_ID_ListW(filter, ids.as_mut_ptr(), length, flags) != CR_SUCCESS {
            return None;
        }
        let entry = ids.split_inclusive(|c| *c == 0).find(|id| {
            id.last() == Some(&0)
                && String::from_utf16_lossy(id)
                    .to_ascii_uppercase()
                    .starts_with(&prefix)
        })?;
        let mut node = 0;
        if CM_Locate_DevNodeW(&mut node, entry.as_ptr(), 0) != CR_SUCCESS {
            return None;
        }
        let (mut kind, mut level, mut bytes) = (0, 0u8, 1);
        if CM_Get_DevNode_PropertyW(node, &key, &mut kind, &mut level, &mut bytes, 0) != CR_SUCCESS
        {
            return None;
        }
        (kind == DEVPROP_TYPE_BYTE && bytes == 1 && level <= 100).then_some(level)
    }
}

fn mini_name(s: &str) -> bool {
    s.eq_ignore_ascii_case("MINI_KEYBOARD") || s.eq_ignore_ascii_case("MINI-KEYBOARD")
}

/// Keep a verified handle only until the next device scan. Reopening it for
/// every status check costs more than checking the whole list of HID devices.
/// We do not request a GATT session or force the peripheral to stay awake.
pub struct Candidate {
    address: u64,
    device: BluetoothLEDevice,
}

impl Candidate {
    fn open(address: u64) -> Option<Self> {
        let device = BluetoothLEDevice::FromBluetoothAddressAsync(address)
            .and_then(|op| op.join())
            .ok()?;
        let candidate = Self { address, device };
        let name = candidate.device.Name().ok()?;
        mini_name(&name.to_string_lossy()).then_some(candidate)
    }
}
impl Drop for Candidate {
    fn drop(&mut self) {
        let _ = self.device.Close();
    }
}

pub fn candidates(api: &mut HidApi) -> Vec<Candidate> {
    if api.add_devices(0x05ac, 0x022c).is_err() {
        return vec![];
    }
    api.device_list()
        .filter(|d| {
            matches!(d.bus_type(), BusType::Bluetooth)
                && d.usage_page() == 1
                && d.usage() == 6
                && d.product_string().is_some_and(mini_name)
        })
        .filter_map(|d| address(&d.path().to_string_lossy().to_ascii_lowercase()))
        .filter_map(Candidate::open)
        .collect()
}
pub fn discover(candidates: &[Candidate]) -> u64 {
    let mut devices = candidates
        .iter()
        .filter(|c| {
            c.device
                .ConnectionStatus()
                .is_ok_and(|s| s == BluetoothConnectionStatus::Connected)
        })
        .map(|c| c.address);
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
        let list = candidates(&mut api);
        let addr = discover(&list);
        assert!(addr != 0, "No verified Bluetooth keyboard");
        println!("Windows battery reading: {:?}", battery(addr));
        let start = std::time::Instant::now();
        for _ in 0..1000 {
            assert_eq!(discover(&list), addr);
        }
        println!("Cached link state: {:?} per query", start.elapsed() / 1000);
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
