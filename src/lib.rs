use hidapi::{DeviceInfo, HidApi, HidError};
use serde::Serialize;

pub const EVOWORKS_VID: u16 = 0x36b0;
pub const RECEIVER_PID: u16 = 0x3002;
pub const VIA_USAGE_PAGE: u16 = 0xff60;
pub const VIA_USAGE: u16 = 0x0061;

pub fn evo75_connection(device: &DeviceInfo) -> Option<&'static str> {
    if device.vendor_id() != EVOWORKS_VID {
        return None;
    }
    if device.product_id() == RECEIVER_PID {
        Some("2,4 GHz")
    } else {
        Some("USB")
    }
}

pub fn matches_evo75_name(device: &DeviceInfo) -> bool {
    let Some(product) = device.product_string() else {
        return false;
    };
    let compact: String = product
        .to_ascii_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect();
    compact.contains("evo75")
}

pub fn is_via_interface(device: &DeviceInfo) -> bool {
    (device.usage_page(), device.usage()) == (VIA_USAGE_PAGE, VIA_USAGE)
}

#[derive(Serialize)]
pub struct Collection {
    pub product: String,
    pub manufacturer: String,
    pub connection: &'static str,
    pub vendor_id: u16,
    pub product_id: u16,
    pub interface: i32,
    pub usage_page: u16,
    pub usage: u16,
    pub via_ready: bool,
}

pub fn scan_receiver() -> Result<Vec<Collection>, HidError> {
    let api = HidApi::new()?;
    let mut collections: Vec<_> = api
        .device_list()
        .filter_map(|device| {
            let connection = evo75_connection(device)?;
            let fallback = match connection {
                "USB" => "EVO75 USB",
                _ => "EVO75 2.4G",
            };
            Some(Collection {
                product: device.product_string().unwrap_or(fallback).to_owned(),
                manufacturer: device.manufacturer_string().unwrap_or("").to_owned(),
                connection,
                vendor_id: device.vendor_id(),
                product_id: device.product_id(),
                interface: device.interface_number(),
                usage_page: device.usage_page(),
                usage: device.usage(),
                via_ready: is_via_interface(device),
            })
        })
        .collect();
    collections.sort_by_key(|item| {
        (
            item.connection != "USB",
            !item.via_ready,
            item.product_id,
            item.interface,
            item.usage_page,
            item.usage,
        )
    });
    Ok(collections)
}
