use evo75_keylab::{evo75_connection, is_via_interface, matches_evo75_name};
use hidapi::{DeviceInfo, HidApi, HidDevice};
use hidparser::{Report, parse_report_descriptor};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;

static TRANSACTION: Mutex<()> = Mutex::new(());

const GET_VERSION: u8 = 0x01;
const SET: u8 = 0x07;
const GET: u8 = 0x08;
const SAVE: u8 = 0x09;
const UNHANDLED: u8 = 0xff;

const CHANNEL_STRIP: u8 = 0x02;
const CHANNEL_MATRIX: u8 = 0x03;

const VAL_BRIGHTNESS: u8 = 0x01;
const VAL_EFFECT: u8 = 0x02;
const VAL_SPEED: u8 = 0x03;
const VAL_COLOR: u8 = 0x04;

const MATRIX_MAX_BRIGHTNESS: u8 = 180;
const STRIP_MAX_BRIGHTNESS: u8 = 105;
const STRIP_MAX_SPEED: u8 = 4;

#[derive(Clone, Copy)]
struct ReportIds {
    input: u8,
    output: u8,
}

#[derive(Clone, Copy)]
enum Output {
    Interrupt,
    Control,
}

impl Output {
    fn label(self) -> &'static str {
        match self {
            Self::Interrupt => "Interrupt",
            Self::Control => "Contrôle",
        }
    }
}

struct Session {
    device: HidDevice,
    output: Output,
    ids: ReportIds,
    connection: &'static str,
    product: String,
    product_id: u16,
    version: u16,
    descriptor: String,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
pub struct ZoneState {
    pub effect: u8,
    pub brightness: u8,
    pub speed: u8,
    pub hue: u8,
    pub saturation: u8,
}

#[derive(Deserialize)]
pub struct LightingRequest {
    pub keys: ZoneState,
    pub strip: Option<ZoneState>,
}

#[derive(Serialize)]
pub struct ViaReport {
    pub connection: &'static str,
    pub product: String,
    pub product_id: u16,
    pub version: u16,
    pub transport: &'static str,
    pub descriptor: String,
    pub keys: ZoneState,
    pub strip: Option<ZoneState>,
    pub message: String,
}

fn describe(reports: &[Report]) -> String {
    if reports.is_empty() {
        return "aucun".into();
    }
    reports
        .iter()
        .map(|r| {
            let id = r.report_id.map(u32::from).unwrap_or(0);
            format!("ID {id} / {} bits", r.size_in_bits)
        })
        .collect::<Vec<_>>()
        .join(", ")
}

fn find_via_report_id(reports: &[Report]) -> Option<u8> {
    reports
        .iter()
        .find(|r| r.size_in_bits == 256 || r.size_in_bits == 264)
        .and_then(|r| u8::try_from(r.report_id.map(u32::from).unwrap_or(0)).ok())
}

fn inspect_best_effort(device: &HidDevice) -> (ReportIds, String) {
    let fallback = ReportIds {
        input: 0,
        output: 0,
    };
    let mut raw = vec![0; hidapi::MAX_REPORT_DESCRIPTOR_SIZE];
    let Ok(len) = device.get_report_descriptor(&mut raw) else {
        return (fallback, "Descripteur HID non exposé (ID 0)".into());
    };
    let Ok(d) = parse_report_descriptor(&raw[..len]) else {
        return (fallback, format!("Descripteur {len} octets (ID 0)"));
    };
    let summary = format!(
        "Entrée : {} · Sortie : {}",
        describe(&d.input_reports),
        describe(&d.output_reports)
    );
    let ids = ReportIds {
        input: find_via_report_id(&d.input_reports).unwrap_or(0),
        output: find_via_report_id(&d.output_reports).unwrap_or(0),
    };
    (ids, summary)
}

fn exchange(
    device: &HidDevice,
    output: Output,
    ids: ReportIds,
    command: &[u8],
) -> Result<[u8; 32], String> {
    let mut packet = [0u8; 33];
    packet[0] = ids.output;
    packet[1..1 + command.len()].copy_from_slice(command);
    let id = command[0];
    match output {
        Output::Interrupt => {
            let written = device
                .write(&packet)
                .map_err(|e| format!("Envoi interrupt 0x{id:02X} : {e}"))?;
            if written != packet.len() {
                return Err(format!("Envoi interrupt 0x{id:02X} incomplet."));
            }
        }
        Output::Control => device
            .send_output_report(&packet)
            .map_err(|e| format!("Envoi contrôle 0x{id:02X} : {e}"))?,
    }
    let mut raw = [0u8; 33];
    let count = device
        .read_timeout(&mut raw, 1500)
        .map_err(|e| format!("Lecture après 0x{id:02X} : {e}"))?;
    if count == 0 {
        return Err(format!("Aucune réponse à 0x{id:02X} sous 1,5 s."));
    }
    let offset = usize::from(ids.input != 0 || (count == 33 && raw[0] == 0));
    if count < 32 + offset || (offset == 1 && raw[0] != ids.input) {
        return Err(format!("Rapport entrant inattendu ({count} octets)."));
    }
    let mut reply = [0u8; 32];
    reply.copy_from_slice(&raw[offset..offset + 32]);
    if reply[0] == UNHANDLED {
        return Err(format!("Commande 0x{id:02X} non prise en charge."));
    }
    let header_len = match id {
        GET_VERSION => 1,
        SAVE => 2,
        _ => 3,
    };
    if reply[..header_len] != command[..header_len] {
        return Err(format!(
            "Réponse inattendue ({count} octets, commande 0x{:02X}).",
            reply[0]
        ));
    }
    Ok(reply)
}

fn read_scalar(
    device: &HidDevice,
    output: Output,
    ids: ReportIds,
    channel: u8,
    value_id: u8,
) -> Result<u8, String> {
    let first = exchange(device, output, ids, &[GET, channel, value_id, 0x11])?;
    let second = exchange(device, output, ids, &[GET, channel, value_id, 0xaa])?;
    if first[3] != second[3] {
        return Err(format!("Canal {channel} valeur {value_id} absent (écho)."));
    }
    Ok(first[3])
}

fn read_color(
    device: &HidDevice,
    output: Output,
    ids: ReportIds,
    channel: u8,
) -> Result<[u8; 2], String> {
    let first = exchange(device, output, ids, &[GET, channel, VAL_COLOR, 0x11, 0x22])?;
    let second = exchange(device, output, ids, &[GET, channel, VAL_COLOR, 0xaa, 0xbb])?;
    if first[3..5] != second[3..5] {
        return Err(format!("Couleur canal {channel} non confirmée (écho)."));
    }
    Ok([first[3], first[4]])
}

fn pct_to_hw(pct: u8, max: u8) -> u8 {
    let clamped = u16::from(pct.min(100));
    ((clamped * u16::from(max) + 50) / 100) as u8
}

fn hw_to_pct(val: u8, max: u8) -> u8 {
    if max == 0 {
        return 0;
    }
    let clamped = u16::from(val.min(max));
    ((clamped * 100 + u16::from(max) / 2) / u16::from(max)) as u8
}

fn decode_matrix_brightness(wire: u8) -> u8 {
    let scaled = (u16::from(wire) * u16::from(MATRIX_MAX_BRIGHTNESS) + 254) / 255;
    let raw = scaled.min(u16::from(MATRIX_MAX_BRIGHTNESS)) as u8;
    hw_to_pct(raw, MATRIX_MAX_BRIGHTNESS)
}

fn read_zone(
    device: &HidDevice,
    output: Output,
    ids: ReportIds,
    channel: u8,
) -> Result<ZoneState, String> {
    let raw_brightness = read_scalar(device, output, ids, channel, VAL_BRIGHTNESS)?;
    let effect = read_scalar(device, output, ids, channel, VAL_EFFECT)?;
    let raw_speed = read_scalar(device, output, ids, channel, VAL_SPEED)?;
    let [hue, saturation] = read_color(device, output, ids, channel)?;
    let brightness = if channel == CHANNEL_MATRIX {
        decode_matrix_brightness(raw_brightness)
    } else {
        hw_to_pct(raw_brightness, STRIP_MAX_BRIGHTNESS)
    };
    let speed = if channel == CHANNEL_MATRIX {
        hw_to_pct(raw_speed, 255)
    } else {
        hw_to_pct(raw_speed, STRIP_MAX_SPEED)
    };
    Ok(ZoneState {
        effect,
        brightness,
        speed,
        hue,
        saturation,
    })
}

fn write_zone(
    device: &HidDevice,
    output: Output,
    ids: ReportIds,
    channel: u8,
    zone: ZoneState,
) -> Result<(), String> {
    let hw_brightness = if channel == CHANNEL_MATRIX {
        pct_to_hw(zone.brightness, MATRIX_MAX_BRIGHTNESS)
    } else {
        pct_to_hw(zone.brightness, STRIP_MAX_BRIGHTNESS)
    };
    let hw_speed = if channel == CHANNEL_MATRIX {
        pct_to_hw(zone.speed, 255)
    } else {
        pct_to_hw(zone.speed, STRIP_MAX_SPEED)
    };
    exchange(
        device,
        output,
        ids,
        &[SET, channel, VAL_EFFECT, zone.effect],
    )?;
    if zone.effect != 0 {
        exchange(
            device,
            output,
            ids,
            &[SET, channel, VAL_BRIGHTNESS, hw_brightness],
        )?;
        exchange(device, output, ids, &[SET, channel, VAL_SPEED, hw_speed])?;
        exchange(
            device,
            output,
            ids,
            &[SET, channel, VAL_COLOR, zone.hue, zone.saturation],
        )?;
    }
    let _ = exchange(device, output, ids, &[SAVE, channel]);
    Ok(())
}

fn pick_endpoint(api: &HidApi) -> Result<(&DeviceInfo, &'static str), String> {
    let mut usb = Vec::new();
    let mut receivers = Vec::new();
    for device in api.device_list() {
        if !is_via_interface(device) {
            continue;
        }
        match evo75_connection(device) {
            Some("USB") => usb.push(device),
            Some("2,4 GHz") => receivers.push(device),
            _ => {}
        }
    }
    if !usb.is_empty() {
        usb.sort_by_key(|d| (!matches_evo75_name(d), d.interface_number()));
        return Ok((usb[0], "USB"));
    }
    if !receivers.is_empty() {
        receivers.sort_by_key(|d| (d.interface_number() != 1, d.interface_number()));
        return Ok((receivers[0], "2,4 GHz"));
    }
    Err("Aucune interface VIA détectée. Branche l’Evo75 en USB-C (mode filaire).".into())
}

fn open_session(api: &HidApi) -> Result<Session, String> {
    let (info, connection) = pick_endpoint(api)?;
    let fallback = match connection {
        "USB" => "EVO75 USB",
        _ => "EVO75 2.4G",
    };
    let product = info.product_string().unwrap_or(fallback).to_owned();
    let product_id = info.product_id();
    let open = || {
        info.open_device(api)
            .map_err(|e| format!("Ouverture HID ({connection}) : {e}"))
    };
    let device = open()?;
    let (ids, descriptor) = inspect_best_effort(&device);
    let (device, output, answer) = match exchange(&device, Output::Interrupt, ids, &[GET_VERSION]) {
        Ok(answer) => (device, Output::Interrupt, answer),
        Err(first) => {
            drop(device);
            let device = open()?;
            let answer =
                exchange(&device, Output::Control, ids, &[GET_VERSION]).map_err(|second| {
                    if connection == "2,4 GHz" {
                        format!(
                            "Dongle 2,4 GHz (36B0:{product_id:04X}) présent, mais il ne relaie pas VIA. Branche l’Evo75 en USB-C en mode filaire. ({first})"
                        )
                    } else {
                        format!(
                            "Échec du handshake VIA USB (36B0:{product_id:04X}). Interrupt : {first} · Contrôle : {second}"
                        )
                    }
                })?;
            (device, Output::Control, answer)
        }
    };
    let version = u16::from_be_bytes([answer[1], answer[2]]);
    if !(11..=13).contains(&version) {
        return Err(format!(
            "Protocole VIA 0x{version:04X} détecté (VIA V3 / 11..13 requis)."
        ));
    }
    Ok(Session {
        device,
        output,
        ids,
        connection,
        product,
        product_id,
        version,
        descriptor,
    })
}

pub fn probe() -> Result<ViaReport, String> {
    let _guard = TRANSACTION.lock().map_err(|e| e.to_string())?;
    let api = HidApi::new().map_err(|e| e.to_string())?;
    let s = open_session(&api)?;
    let keys = read_zone(&s.device, s.output, s.ids, CHANNEL_MATRIX)
        .map_err(|e| format!("VIA V{} répond, mais RGB Matrix échoue : {e}", s.version))?;
    let strip = read_zone(&s.device, s.output, s.ids, CHANNEL_STRIP).ok();
    let message = if strip.is_some() {
        format!(
            "{} · VIA V{} actif · Touches et bandeau synchronisés.",
            s.connection, s.version
        )
    } else {
        format!(
            "{} · VIA V{} actif · Touches synchronisées (bandeau via Fn).",
            s.connection, s.version
        )
    };
    Ok(ViaReport {
        connection: s.connection,
        product: s.product,
        product_id: s.product_id,
        version: s.version,
        transport: s.output.label(),
        descriptor: s.descriptor,
        keys,
        strip,
        message,
    })
}

pub fn apply(request: LightingRequest) -> Result<ViaReport, String> {
    let _guard = TRANSACTION.lock().map_err(|e| e.to_string())?;
    let api = HidApi::new().map_err(|e| e.to_string())?;
    let s = open_session(&api)?;
    write_zone(&s.device, s.output, s.ids, CHANNEL_MATRIX, request.keys)?;
    let mut strip_applied = false;
    if let Some(strip_req) = request.strip {
        if read_zone(&s.device, s.output, s.ids, CHANNEL_STRIP).is_ok() {
            write_zone(&s.device, s.output, s.ids, CHANNEL_STRIP, strip_req)?;
            strip_applied = true;
        }
    }
    let keys = read_zone(&s.device, s.output, s.ids, CHANNEL_MATRIX)
        .map_err(|e| format!("Écriture envoyée, mais relecture impossible : {e}"))?;
    let strip = read_zone(&s.device, s.output, s.ids, CHANNEL_STRIP).ok();
    let message = if strip_applied {
        format!(
            "{} · VIA V{} · Touches et bandeau enregistrés en EEPROM.",
            s.connection, s.version
        )
    } else {
        format!(
            "{} · VIA V{} · Touches enregistrées en EEPROM.",
            s.connection, s.version
        )
    };
    Ok(ViaReport {
        connection: s.connection,
        product: s.product,
        product_id: s.product_id,
        version: s.version,
        transport: s.output.label(),
        descriptor: s.descriptor,
        keys,
        strip,
        message,
    })
}
