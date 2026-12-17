//! Engine-free encounter simulation advanced on a fixed tick.
//!
//! Everything authoritative about the fight lives here: supports, anchors, the rider and
//! the giant. Hosts drive [`Simulation::tick`] at [`TICK_HZ`] with one [`Command`] per
//! tick and read snapshots to present; they never write simulation state directly. This
//! crate must not depend on an engine, so it runs headless in tests and replays.

mod input;
mod simulation;
mod take;

use std::time::Duration;

pub use input::{
    Action, ActionEdge, ActionSet, Command, EdgeKind, InputAccumulator, MovementBasis,
    STICK_DEADZONE, rescale_stick,
};
pub use simulation::{
    GRAVITY, MARKER_HOP_SPEED, MARKER_SPEED, Marker, ParsePresetError, Preset, Simulation, Snapshot,
};
pub use take::{ParseTakeError, Take};

/// Simulation ticks per second.
///
/// Fixed at 120 Hz by ADR 0001 to narrow input timing windows and keep contacts tight on
/// fast-moving plates. Every timing window in the encounter is expressed against this
/// rate, so changing it must be followed by rerunning the recorded takes.
pub const TICK_HZ: u32 = 120;

/// Length of one simulation tick.
#[must_use]
pub fn tick_duration() -> Duration {
    Duration::from_secs(1) / TICK_HZ
}

/// Index of a simulation tick, counted from the start of a run. Tick zero is the start state.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Default)]
pub struct Tick(u64);

impl Tick {
    /// Creates a tick from its count.
    #[must_use]
    pub fn new(count: u64) -> Self {
        Self(count)
    }

    /// Returns the raw tick count.
    #[must_use]
    pub fn count(self) -> u64 {
        self.0
    }

    /// Returns the tick after this one.
    #[must_use]
    pub fn next(self) -> Self {
        Self(self.0 + 1)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_second_of_ticks_is_tick_hz_ticks() {
        // 1/120 s is not a whole number of nanoseconds, so allow one ns of rounding per tick.
        let drift = Duration::from_secs(1) - tick_duration() * TICK_HZ;
        assert!(
            drift < Duration::from_nanos(u64::from(TICK_HZ)),
            "drift {drift:?}"
        );
    }
}
