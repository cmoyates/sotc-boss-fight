//! Engine-free encounter simulation advanced on a fixed tick.
//!
//! Everything authoritative about the fight lives here: supports, anchors, the rider and
//! the giant. Hosts drive [`Simulation::tick`] at [`TICK_HZ`] and read snapshots to
//! present; they never write simulation state directly. This crate must not depend on an
//! engine, so it runs headless in tests and replays.

use std::time::Duration;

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

/// Index of a simulation tick, counted from the start of a run.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Default)]
pub struct Tick(u64);

impl Tick {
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

/// The authoritative state of the encounter at the end of one tick.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Snapshot {
    tick: Tick,
}

impl Snapshot {
    /// Returns the tick this snapshot was produced by.
    #[must_use]
    pub fn tick(&self) -> Tick {
        self.tick
    }
}

/// The encounter simulation, holding the previous and current snapshots for interpolation.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Simulation {
    previous: Snapshot,
    current: Snapshot,
}

impl Simulation {
    /// Creates a simulation at tick zero.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Advances the simulation by exactly one fixed tick.
    pub fn tick(&mut self) {
        let next = Snapshot {
            tick: self.current.tick.next(),
        };
        self.previous = std::mem::replace(&mut self.current, next);
    }

    /// Returns the snapshot produced by the most recent tick.
    #[must_use]
    pub fn current(&self) -> &Snapshot {
        &self.current
    }

    /// Returns the snapshot from the tick before [`Simulation::current`].
    #[must_use]
    pub fn previous(&self) -> &Snapshot {
        &self.previous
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

    #[test]
    fn tick_advances_current_and_keeps_previous() {
        let mut simulation = Simulation::new();

        simulation.tick();
        simulation.tick();

        assert_eq!(simulation.current().tick().count(), 2);
        assert_eq!(simulation.previous().tick().count(), 1);
    }
}
