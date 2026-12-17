//! The authoritative encounter state and its fixed-tick update.

use std::{fmt, mem, str::FromStr};

use glam::{Vec2, Vec3};

use crate::{Action, Command, Tick, tick_duration};

/// Top speed of the Station 0 marker, in metres per second.
///
/// A placeholder run speed until the M01 body motor replaces the marker.
pub const MARKER_SPEED: f32 = 6.0;

/// Upward speed of a marker hop, in metres per second. Hop height is about 1.3 m.
pub const MARKER_HOP_SPEED: f32 = 5.0;

/// Gravity, in metres per second squared.
pub const GRAVITY: f32 = 9.81;

/// A named starting state that a run, restart or replay begins from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default)]
pub enum Preset {
    /// Station 0: the runway.
    #[default]
    Runway,
}

impl Preset {
    /// Returns the stable name used in recorded takes.
    #[must_use]
    pub fn name(self) -> &'static str {
        match self {
            Self::Runway => "runway",
        }
    }

    fn spawn(self) -> Vec3 {
        match self {
            // Near one end of the 24 m runway, facing down its length (−Z).
            Self::Runway => Vec3::new(0.0, 0.0, 10.0),
        }
    }
}

impl fmt::Display for Preset {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(self.name())
    }
}

/// The error returned when a preset name is not recognised.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsePresetError {
    name: String,
}

impl fmt::Display for ParsePresetError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "unknown preset {:?}", self.name)
    }
}

impl std::error::Error for ParsePresetError {}

impl FromStr for Preset {
    type Err = ParsePresetError;

    fn from_str(name: &str) -> Result<Self, Self::Err> {
        match name {
            "runway" => Ok(Self::Runway),
            _ => Err(ParsePresetError {
                name: name.to_owned(),
            }),
        }
    }
}

/// The controllable placeholder body used before the mannequin exists.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Marker {
    /// World position of the marker's base, in metres.
    pub position: Vec3,
    /// World velocity, in metres per second.
    pub velocity: Vec3,
}

impl Marker {
    fn grounded(self) -> bool {
        self.position.y <= 0.0 && self.velocity.y <= 0.0
    }
}

/// The authoritative state of the encounter at the end of one tick.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Snapshot {
    tick: Tick,
    marker: Marker,
    jump_presses: u32,
}

impl Snapshot {
    /// Returns the tick this snapshot was produced by.
    #[must_use]
    pub fn tick(&self) -> Tick {
        self.tick
    }

    /// Returns the marker.
    #[must_use]
    pub fn marker(&self) -> Marker {
        self.marker
    }

    /// Returns how many jump presses the simulation has received since the run began.
    #[must_use]
    pub fn jump_presses(&self) -> u32 {
        self.jump_presses
    }
}

/// The encounter simulation, holding the previous and current snapshots for interpolation.
#[derive(Debug, Clone, PartialEq)]
pub struct Simulation {
    preset: Preset,
    previous: Snapshot,
    current: Snapshot,
}

impl Simulation {
    /// Creates a simulation at tick zero in `preset`.
    #[must_use]
    pub fn new(preset: Preset) -> Self {
        let start = Snapshot {
            marker: Marker {
                position: preset.spawn(),
                velocity: Vec3::ZERO,
            },
            ..Snapshot::default()
        };
        Self {
            preset,
            previous: start.clone(),
            current: start,
        }
    }

    /// Returns the preset this run started from.
    #[must_use]
    pub fn preset(&self) -> Preset {
        self.preset
    }

    /// Advances the simulation by exactly one fixed tick using `command`.
    ///
    /// # Panics
    ///
    /// Panics if `command` was latched for a different tick than the one being produced.
    pub fn tick(&mut self, command: &Command) {
        let tick = self.current.tick.next();
        assert_eq!(
            command.tick, tick,
            "command latched for {:?} applied to {:?}",
            command.tick, tick
        );
        let next = Snapshot {
            tick,
            marker: step_marker(self.current.marker, command),
            jump_presses: self.current.jump_presses + u32::from(command.pressed(Action::Jump)),
        };
        self.previous = mem::replace(&mut self.current, next);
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

impl Default for Simulation {
    fn default() -> Self {
        Self::new(Preset::default())
    }
}

fn step_marker(marker: Marker, command: &Command) -> Marker {
    let tick_seconds = tick_duration().as_secs_f32();

    let ground_velocity: Vec2 = command.basis.to_world(command.movement) * MARKER_SPEED;
    // Semi-implicit Euler: update velocity, then move with the new velocity.
    let vertical_speed = if !marker.grounded() {
        marker.velocity.y - GRAVITY * tick_seconds
    } else if command.pressed(Action::Jump) {
        MARKER_HOP_SPEED
    } else {
        0.0
    };
    let mut velocity = Vec3::new(ground_velocity.x, vertical_speed, ground_velocity.y);
    let mut position = marker.position + velocity * tick_seconds;
    if position.y <= 0.0 {
        position.y = 0.0;
        velocity.y = 0.0;
    }
    Marker { position, velocity }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{MovementBasis, TICK_HZ};

    fn command(tick: u64) -> Command {
        Command {
            tick: Tick::new(tick),
            ..Command::default()
        }
    }

    #[test]
    fn tick_advances_current_and_keeps_previous() {
        let mut simulation = Simulation::new(Preset::Runway);

        simulation.tick(&command(1));
        simulation.tick(&command(2));

        assert_eq!(simulation.current().tick().count(), 2);
        assert_eq!(simulation.previous().tick().count(), 1);
    }

    #[test]
    #[should_panic(expected = "command latched")]
    fn command_for_the_wrong_tick_panics() {
        Simulation::new(Preset::Runway).tick(&command(5));
    }

    #[test]
    fn full_stick_moves_marker_at_marker_speed_along_the_basis() {
        let mut simulation = Simulation::new(Preset::Runway);
        let start = simulation.current().marker().position;

        for tick in 1..=u64::from(TICK_HZ) {
            simulation.tick(&Command {
                movement: Vec2::Y,
                basis: MovementBasis::new(Vec2::X),
                ..command(tick)
            });
        }

        let travelled = simulation.current().marker().position - start;
        assert!(
            travelled.abs_diff_eq(Vec3::new(MARKER_SPEED, 0.0, 0.0), 1e-3),
            "{travelled}"
        );
    }

    #[test]
    fn jump_press_hops_and_lands() {
        let mut simulation = Simulation::new(Preset::Runway);
        let mut jump = command(1);
        jump.edges.push(crate::ActionEdge::new(
            Action::Jump,
            crate::EdgeKind::Pressed,
        ));

        simulation.tick(&jump);
        assert!(simulation.current().marker().position.y > 0.0);

        for tick in 2..=u64::from(TICK_HZ) * 2 {
            simulation.tick(&command(tick));
        }
        assert_eq!(simulation.current().marker().position.y, 0.0);
        assert_eq!(simulation.current().jump_presses(), 1);
    }
}
