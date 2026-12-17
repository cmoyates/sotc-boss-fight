//! Player intent: per-tick commands and the accumulator that turns device events into them.
//!
//! The host feeds device events into an [`InputAccumulator`] once per frame. Each simulation
//! tick latches one [`Command`]. Edges go to exactly one tick; analog values and held actions
//! are repeated on every tick until they change, so frames that run zero or several ticks
//! neither lose nor repeat a press.

use std::mem;

use glam::Vec2;

use crate::Tick;

/// Radial stick deadzone, as a fraction of full deflection.
///
/// Starting value from the movement playground's tuning notes. Raising it hides drift on
/// worn sticks but makes creeping harder.
pub const STICK_DEADZONE: f32 = 0.12;

/// A gameplay action the player can hold. Menu input never reaches the simulation.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Action {
    /// South face: jump, hold for a higher arc.
    Jump,
    /// East face: evade on the ground, drop when attached.
    Evade,
    /// Right trigger: brace for a known impulse.
    Brace,
    /// West face: interact.
    Interact,
}

impl Action {
    /// Every action, in bit order.
    pub const ALL: [Self; 4] = [Self::Jump, Self::Evade, Self::Brace, Self::Interact];

    fn bit(self) -> u8 {
        match self {
            Self::Jump => 1 << 0,
            Self::Evade => 1 << 1,
            Self::Brace => 1 << 2,
            Self::Interact => 1 << 3,
        }
    }
}

/// The set of actions held at the end of a frame.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default)]
pub struct ActionSet(u8);

impl ActionSet {
    /// Returns the set with no actions held.
    #[must_use]
    pub fn empty() -> Self {
        Self(0)
    }

    /// Builds a set from its raw bits, ignoring bits no action uses.
    #[must_use]
    pub fn from_bits(bits: u8) -> Self {
        let known = Action::ALL.iter().fold(0, |all, action| all | action.bit());
        Self(bits & known)
    }

    /// Returns the raw bits, for recording.
    #[must_use]
    pub fn bits(self) -> u8 {
        self.0
    }

    /// Returns whether `action` is held.
    #[must_use]
    pub fn contains(self, action: Action) -> bool {
        self.0 & action.bit() != 0
    }

    /// Returns whether no action is held.
    #[must_use]
    pub fn is_empty(self) -> bool {
        self.0 == 0
    }

    fn insert(&mut self, action: Action) {
        self.0 |= action.bit();
    }

    fn remove(&mut self, action: Action) {
        self.0 &= !action.bit();
    }
}

/// Whether an edge is a press or a release.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum EdgeKind {
    /// The action went from released to held.
    Pressed,
    /// The action went from held to released.
    Released,
}

/// One press or release, delivered to exactly one tick.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct ActionEdge {
    /// The action that changed.
    pub action: Action,
    /// The direction it changed in.
    pub kind: EdgeKind,
}

impl ActionEdge {
    /// Creates an edge.
    #[must_use]
    pub fn new(action: Action, kind: EdgeKind) -> Self {
        Self { action, kind }
    }
}

/// The horizontal camera frame that stick input is relative to.
///
/// Sampled when input is collected and stored in the command, so the simulation and
/// replays never read the camera itself.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MovementBasis {
    /// Unit forward direction on the ground plane, as world (x, z).
    forward: Vec2,
}

impl MovementBasis {
    /// Creates a basis facing `forward` on the ground plane, as world (x, z).
    ///
    /// A zero or non-finite `forward` falls back to world −Z.
    #[must_use]
    pub fn new(forward: Vec2) -> Self {
        Self {
            forward: forward.try_normalize().unwrap_or(Vec2::NEG_Y),
        }
    }

    /// Restores a recorded basis bit for bit, without renormalizing.
    pub(crate) fn from_unit(forward: Vec2) -> Self {
        Self { forward }
    }

    /// Returns the unit forward direction as world (x, z).
    #[must_use]
    pub fn forward(self) -> Vec2 {
        self.forward
    }

    /// Returns the unit right direction as world (x, z).
    #[must_use]
    pub fn right(self) -> Vec2 {
        // Y up, so right is forward turned clockwise seen from above.
        Vec2::new(-self.forward.y, self.forward.x)
    }

    /// Converts stick space (x right, y forward) to a world (x, z) direction.
    #[must_use]
    pub fn to_world(self, stick: Vec2) -> Vec2 {
        self.right() * stick.x + self.forward * stick.y
    }
}

impl Default for MovementBasis {
    fn default() -> Self {
        Self::new(Vec2::NEG_Y)
    }
}

/// Everything the simulation reads from the player for one tick.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Command {
    /// The tick this command drives.
    pub tick: Tick,
    /// Deadzone-rescaled movement stick, x right and y forward, length at most 1.
    pub movement: Vec2,
    /// Look stick input accumulated since the previous tick.
    pub look: Vec2,
    /// Actions held at the end of the latched frame.
    pub held: ActionSet,
    /// Presses and releases since the previous tick, in arrival order.
    pub edges: Vec<ActionEdge>,
    /// Camera frame the movement stick is relative to.
    pub basis: MovementBasis,
}

impl Command {
    /// Returns whether this command carries a press of `action`.
    #[must_use]
    pub fn pressed(&self, action: Action) -> bool {
        self.edges
            .iter()
            .any(|edge| edge.action == action && edge.kind == EdgeKind::Pressed)
    }
}

/// Collects device input between ticks and latches it into [`Command`]s.
#[derive(Debug, Clone, Default)]
pub struct InputAccumulator {
    held: ActionSet,
    pending_edges: Vec<ActionEdge>,
    movement: Vec2,
    look: Vec2,
    basis: MovementBasis,
}

impl InputAccumulator {
    /// Creates an accumulator with nothing held.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Records a press. A press of an action already held is ignored.
    pub fn press(&mut self, action: Action) {
        if self.held.contains(action) {
            return;
        }
        self.held.insert(action);
        self.pending_edges
            .push(ActionEdge::new(action, EdgeKind::Pressed));
    }

    /// Records a release. A release of an action not held is ignored.
    pub fn release(&mut self, action: Action) {
        if !self.held.contains(action) {
            return;
        }
        self.held.remove(action);
        self.pending_edges
            .push(ActionEdge::new(action, EdgeKind::Released));
    }

    /// Sets the movement stick from an already rescaled value.
    pub fn set_movement(&mut self, movement: Vec2) {
        self.movement = movement.clamp_length_max(1.0);
    }

    /// Adds look stick input to what the next tick receives.
    pub fn add_look(&mut self, look: Vec2) {
        self.look += look;
    }

    /// Sets the camera frame that movement is relative to.
    pub fn set_basis(&mut self, basis: MovementBasis) {
        self.basis = basis;
    }

    /// Produces the command for `tick`, consuming pending edges and look input.
    pub fn latch(&mut self, tick: Tick) -> Command {
        Command {
            tick,
            movement: self.movement,
            look: mem::take(&mut self.look),
            held: self.held,
            edges: mem::take(&mut self.pending_edges),
            basis: self.basis,
        }
    }

    /// Drops held actions, unconsumed edges and analog input, keeping the camera basis.
    ///
    /// Used on pause, resume, restart and controller disconnect so no stale input leaks
    /// into the simulation.
    pub fn clear(&mut self) {
        *self = Self {
            basis: self.basis,
            ..Self::default()
        };
    }
}

/// Applies the radial [`STICK_DEADZONE`] and rescales the remaining range to 0..=1.
#[must_use]
pub fn rescale_stick(raw: Vec2) -> Vec2 {
    let magnitude = raw.length();
    if !magnitude.is_finite() || magnitude <= STICK_DEADZONE {
        return Vec2::ZERO;
    }
    let rescaled = ((magnitude - STICK_DEADZONE) / (1.0 - STICK_DEADZONE)).min(1.0);
    raw / magnitude * rescaled
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stick_inside_deadzone_is_zero() {
        assert_eq!(rescale_stick(Vec2::new(0.08, 0.08)), Vec2::ZERO);
    }

    #[test]
    fn stick_rescales_continuously_from_the_deadzone_edge() {
        let just_outside = rescale_stick(Vec2::new(STICK_DEADZONE + 0.001, 0.0));
        assert!(
            just_outside.x > 0.0 && just_outside.x < 0.01,
            "{just_outside}"
        );
        assert!((rescale_stick(Vec2::Y).y - 1.0).abs() < 1e-6);
    }

    #[test]
    fn diagonal_stick_is_no_longer_than_full_deflection() {
        let corner = rescale_stick(Vec2::new(1.0, 1.0));
        assert!((corner.length() - 1.0).abs() < 1e-6, "{corner}");
    }

    #[test]
    fn stick_keeps_its_direction() {
        let rescaled = rescale_stick(Vec2::new(0.3, 0.4));
        assert!(rescaled.normalize().abs_diff_eq(Vec2::new(0.6, 0.8), 1e-6));
    }

    #[test]
    fn basis_maps_stick_forward_and_right() {
        let basis = MovementBasis::new(Vec2::NEG_Y);
        assert_eq!(basis.to_world(Vec2::Y), Vec2::NEG_Y);
        assert_eq!(basis.to_world(Vec2::X), Vec2::X);
    }

    #[test]
    fn action_set_bits_round_trip() {
        let mut set = ActionSet::empty();
        set.insert(Action::Jump);
        set.insert(Action::Interact);
        assert_eq!(ActionSet::from_bits(set.bits()), set);
    }
}
