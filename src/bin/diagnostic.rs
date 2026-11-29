use std::io::{self, IsTerminal};
use std::process::ExitCode;

fn main() -> ExitCode {
    let status = match evo75_keylab::scan_receiver() {
        Ok(collections) => {
            if collections.is_empty() {
                println!("Aucun périphérique Evo75 (VID 36B0) détecté.");
            }
            for item in collections {
                let via_tag = if item.via_ready { "VIA" } else { "-" };
                println!(
                    "{} [{}] | {:04X}:{:04X} | interface {} | page 0x{:04X} | usage 0x{:04X} | {}",
                    item.product,
                    item.connection,
                    item.vendor_id,
                    item.product_id,
                    item.interface,
                    item.usage_page,
                    item.usage,
                    via_tag
                );
            }
            ExitCode::SUCCESS
        }
        Err(error) => {
            eprintln!("Le diagnostic HID a échoué : {error}");
            ExitCode::FAILURE
        }
    };

    if io::stdin().is_terminal() && io::stdout().is_terminal() {
        println!("\nAppuie sur Entrée pour fermer.");
        let _ = io::stdin().read_line(&mut String::new());
    }
    status
}
