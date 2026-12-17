//! Replays a recorded take headlessly and prints the final snapshot.
//!
//! Usage: `cargo run -p encounter --bin replay -- <take file> [tick count]`

use std::{env, fs, process::ExitCode};

use encounter::Take;

fn main() -> ExitCode {
    let arguments: Vec<String> = env::args().skip(1).collect();
    let (path, tick_limit) = match arguments.as_slice() {
        [path] => (path, None),
        [path, ticks] => match ticks.parse::<usize>() {
            Ok(ticks) => (path, Some(ticks)),
            Err(error) => {
                eprintln!("tick count {ticks:?}: {error}");
                return ExitCode::FAILURE;
            }
        },
        _ => {
            eprintln!("usage: replay <take file> [tick count]");
            return ExitCode::FAILURE;
        }
    };

    let take: Take = match fs::read_to_string(path)
        .map_err(|error| error.to_string())
        .and_then(|text| {
            text.parse()
                .map_err(|error: encounter::ParseTakeError| error.to_string())
        }) {
        Ok(take) => take,
        Err(error) => {
            eprintln!("{path}: {error}");
            return ExitCode::FAILURE;
        }
    };

    let simulation = take.replay(tick_limit.unwrap_or(take.len()));
    let snapshot = simulation.current();
    let marker = snapshot.marker();
    println!("preset      {}", take.preset());
    println!("tick        {} of {}", snapshot.tick().count(), take.len());
    println!("position    {:?}", marker.position);
    println!("velocity    {:?}", marker.velocity);
    println!("jump presses {}", snapshot.jump_presses());
    ExitCode::SUCCESS
}
