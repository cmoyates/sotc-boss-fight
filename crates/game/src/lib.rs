//! Bevy host for the encounter: drives the simulation tick and presents its snapshots.
//!
//! Results flow one way. Device input is collected once per frame into [`PlayerInput`],
//! each fixed tick latches one command into the simulation, and presentation systems
//! only read snapshots.

mod controls;
mod presentation;

use std::{
    path::{Path, PathBuf},
    time::{Duration, SystemTime},
};

use bevy::{prelude::*, time::TimeSystems};
use encounter::{InputAccumulator, Simulation, TICK_HZ, Take, tick_duration};

pub use controls::{ActivePad, ControlsPlugin, MenuItem, OrbitCamera, PlayState};
pub use presentation::PresentationPlugin;

/// Most ticks one frame may run before the rest of its time is discarded.
///
/// Eight ticks keeps the game real time down to 15 FPS. A larger cap lets a long stall
/// trigger a burst of catch-up work that stalls the next frame too.
pub const MAX_CATCH_UP_TICKS: u32 = 8;

/// The encounter simulation owned by the Bevy world.
///
/// Only the fixed-tick system and restarts mutate it. Presentation reads snapshots and
/// never writes back.
#[derive(Resource, Debug, Default)]
pub struct EncounterSimulation(pub Simulation);

/// Input collected from devices since the last tick.
#[derive(Resource, Debug, Default)]
pub struct PlayerInput(pub InputAccumulator);

/// Every command the simulation has run since the last restart.
#[derive(Resource, Debug, Default)]
pub struct TakeRecorder(pub Take);

/// Where each tick's command comes from.
#[derive(Resource, Debug, Default)]
pub enum TickSource {
    /// Latch commands from [`PlayerInput`].
    #[default]
    Live,
    /// Play back a recorded take, then stop ticking when it runs out.
    Replay(Take),
}

/// Frame time the catch-up cap threw away. Any discarded time invalidates a performance run.
#[derive(Resource, Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct DiscardedTime {
    /// Total real time not simulated since startup.
    pub total: Duration,
    /// Frames that hit the catch-up cap.
    pub capped_frames: u64,
}

/// A request from the pause menu that changes the run.
#[derive(Message, Debug, Clone, Copy, PartialEq, Eq)]
pub enum HarnessRequest {
    /// Restart the current preset from tick zero.
    Restart,
    /// Write the current take to the `takes` folder.
    SaveTake,
}

/// Runs the encounter simulation on Bevy's fixed schedule at [`TICK_HZ`].
#[derive(Debug, Default)]
pub struct SimulationPlugin;

impl Plugin for SimulationPlugin {
    fn build(&self, app: &mut App) {
        app.insert_resource(Time::<Fixed>::from_hz(f64::from(TICK_HZ)))
            .insert_resource(Time::<Virtual>::from_max_delta(
                tick_duration() * MAX_CATCH_UP_TICKS,
            ))
            .init_resource::<EncounterSimulation>()
            .init_resource::<PlayerInput>()
            .init_resource::<TakeRecorder>()
            .init_resource::<TickSource>()
            .init_resource::<DiscardedTime>()
            .init_resource::<OrbitCamera>()
            .add_message::<HarnessRequest>()
            .add_systems(First, track_discarded_time.after(TimeSystems))
            .add_systems(FixedUpdate, advance_simulation)
            .add_systems(Update, handle_harness_requests);
    }
}

fn track_discarded_time(
    real_time: Res<Time<Real>>,
    virtual_time: Res<Time<Virtual>>,
    mut discarded: ResMut<DiscardedTime>,
) {
    if virtual_time.is_paused() {
        return;
    }
    let lost = real_time.delta().saturating_sub(virtual_time.delta());
    if lost > Duration::ZERO {
        discarded.total += lost;
        discarded.capped_frames += 1;
        warn!(
            "frame capped at {MAX_CATCH_UP_TICKS} ticks, discarded {lost:?}; run invalid for performance"
        );
    }
}

fn advance_simulation(
    mut simulation: ResMut<EncounterSimulation>,
    mut input: ResMut<PlayerInput>,
    mut recorder: ResMut<TakeRecorder>,
    source: Res<TickSource>,
) {
    let tick = simulation.0.current().tick().next();
    let command = match &*source {
        TickSource::Live => input.0.latch(tick),
        TickSource::Replay(take) => match take.command(tick) {
            Some(command) => command.clone(),
            None => return,
        },
    };
    simulation.0.tick(&command);
    recorder.0.push(command);
}

fn handle_harness_requests(
    mut requests: MessageReader<HarnessRequest>,
    mut simulation: ResMut<EncounterSimulation>,
    mut input: ResMut<PlayerInput>,
    mut recorder: ResMut<TakeRecorder>,
    mut orbit: ResMut<OrbitCamera>,
    mut discarded: ResMut<DiscardedTime>,
) {
    for request in requests.read() {
        match request {
            HarnessRequest::Restart => {
                let preset = simulation.0.preset();
                simulation.0 = Simulation::new(preset);
                recorder.0 = Take::new(preset);
                input.0.clear();
                *orbit = OrbitCamera::default();
                // A restart starts a new run, which is valid for performance until it stalls.
                *discarded = DiscardedTime::default();
            }
            HarnessRequest::SaveTake => match save_take(&recorder.0) {
                Ok(path) => info!("saved take {}", path.display()),
                Err(error) => error!("saving take failed: {error}"),
            },
        }
    }
}

fn save_take(take: &Take) -> std::io::Result<PathBuf> {
    let folder = Path::new("takes");
    std::fs::create_dir_all(folder)?;
    let seconds = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let path = folder.join(format!("{}-{seconds}.take", take.preset()));
    std::fs::write(&path, take.to_string())?;
    Ok(path)
}
