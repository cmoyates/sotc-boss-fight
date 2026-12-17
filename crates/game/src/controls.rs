//! Gamepad input, the orbit camera rig and the pause, menu and reconnect flow.
//!
//! Button presses are read from ordered state-change messages, never polled, so a press
//! and release inside one frame both reach the simulation. Menu input never becomes a
//! simulation command.

use std::f32::consts::FRAC_PI_2;

use bevy::{
    input::{
        InputSystems,
        gamepad::{GamepadButtonStateChangedEvent, GamepadConnectionEvent},
    },
    prelude::*,
};
use encounter::{Action, MovementBasis, rescale_stick};

use crate::{HarnessRequest, PlayerInput};

/// Orbit speed at full right-stick deflection, in radians per second.
const LOOK_SPEED: f32 = 3.0;

/// Lowest and highest camera pitch, in radians above the horizon.
const PITCH_RANGE: (f32, f32) = (-0.15, 1.2);

/// What the pad currently drives.
#[derive(Resource, Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum PlayState {
    /// Launched without a controller; starts running when one connects.
    #[default]
    WaitingForController,
    /// The simulation runs and the pad drives the player.
    Running,
    /// The pause menu is open with one item highlighted.
    Paused {
        /// Index into [`MenuItem::ALL`].
        selected: usize,
    },
    /// The controller dropped mid-run; waiting for a reconnect.
    Disconnected,
}

/// An entry in the pause menu.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MenuItem {
    /// Close the menu.
    Resume,
    /// Restart the station from its preset.
    Restart,
    /// Save the take recorded since the last restart.
    SaveTake,
}

impl MenuItem {
    /// Menu entries, top to bottom.
    pub const ALL: [Self; 3] = [Self::Resume, Self::Restart, Self::SaveTake];

    /// Returns the label shown in the menu.
    #[must_use]
    pub fn label(self) -> &'static str {
        match self {
            Self::Resume => "Resume",
            Self::Restart => "Restart station",
            Self::SaveTake => "Save take",
        }
    }
}

/// The pad driving the player: the last to press a button, else the first connected.
#[derive(Resource, Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct ActivePad(pub Option<Entity>);

/// The camera rig orbiting the player. Its yaw sets the movement basis.
#[derive(Resource, Debug, Clone, Copy, PartialEq)]
pub struct OrbitCamera {
    /// Rotation about world up, in radians. Zero looks down −Z.
    pub yaw: f32,
    /// Elevation above the horizon, in radians.
    pub pitch: f32,
    /// Distance from the focus point, in metres.
    pub distance: f32,
}

impl Default for OrbitCamera {
    fn default() -> Self {
        Self {
            yaw: 0.0,
            pitch: 0.35,
            distance: 7.0,
        }
    }
}

impl OrbitCamera {
    /// Returns the horizontal frame stick input is relative to.
    #[must_use]
    pub fn basis(&self) -> MovementBasis {
        MovementBasis::new(Vec2::new(-self.yaw.sin(), -self.yaw.cos()))
    }

    /// Returns the camera position relative to its focus point.
    #[must_use]
    pub fn offset(&self) -> Vec3 {
        let horizontal = self.distance * self.pitch.cos();
        Vec3::new(
            horizontal * self.yaw.sin(),
            self.distance * self.pitch.sin(),
            horizontal * self.yaw.cos(),
        )
    }

    fn orbit(&mut self, look: Vec2, seconds: f32) {
        self.yaw -= look.x * LOOK_SPEED * seconds;
        self.pitch = (self.pitch - look.y * LOOK_SPEED * seconds)
            .clamp(PITCH_RANGE.0, PITCH_RANGE.1.min(FRAC_PI_2));
    }
}

/// Collects gamepad input once per frame and runs the pause menu.
#[derive(Debug, Default)]
pub struct ControlsPlugin;

impl Plugin for ControlsPlugin {
    fn build(&self, app: &mut App) {
        app.init_resource::<PlayState>()
            .init_resource::<OrbitCamera>()
            .init_resource::<ActivePad>()
            .add_systems(
                PreUpdate,
                (
                    disable_axis_deadzones,
                    handle_connections,
                    handle_buttons,
                    collect_sticks,
                    pause_clock_outside_play,
                )
                    .chain()
                    .after(InputSystems),
            );
    }
}

/// Bevy's per-axis deadzone would square off the radial one in [`rescale_stick`].
fn disable_axis_deadzones(mut new_gamepads: Query<&mut GamepadSettings, Added<Gamepad>>) {
    for mut settings in &mut new_gamepads {
        settings.default_axis_settings.set_deadzone_lowerbound(0.0);
        settings.default_axis_settings.set_deadzone_upperbound(0.0);
    }
}

fn handle_connections(
    mut connections: MessageReader<GamepadConnectionEvent>,
    connected_gamepads: Query<Entity, With<Gamepad>>,
    mut active_pad: ResMut<ActivePad>,
    mut state: ResMut<PlayState>,
    mut input: ResMut<PlayerInput>,
) {
    // A pad plugged in before launch may connect before this system first reads messages.
    if *state == PlayState::WaitingForController
        && let Some(pad) = connected_gamepads.iter().next()
    {
        active_pad.0 = Some(pad);
        *state = PlayState::Running;
        input.0.clear();
    }
    for connection in connections.read() {
        let pad = connection.gamepad;
        if connection.connected() {
            active_pad.0.get_or_insert(pad);
        } else if active_pad.0 == Some(pad) || active_pad.0.is_none() {
            // Bevy removed `Gamepad` from the dropped pad before this system ran.
            active_pad.0 = connected_gamepads.iter().find(|other| *other != pad);
            input.0.clear();
        } else {
            // An idle pad dropped; the one in the player's hands keeps playing.
            continue;
        }
        let next = match (*state, connection.connected(), active_pad.0) {
            (PlayState::WaitingForController, true, _) => PlayState::Running,
            (PlayState::Disconnected, true, _) => PlayState::Paused { selected: 0 },
            (PlayState::Running | PlayState::Paused { .. }, false, None) => PlayState::Disconnected,
            (current, _, _) => current,
        };
        if next != *state {
            *state = next;
            input.0.clear();
        }
    }
}

fn handle_buttons(
    mut button_changes: MessageReader<GamepadButtonStateChangedEvent>,
    mut active_pad: ResMut<ActivePad>,
    mut state: ResMut<PlayState>,
    mut input: ResMut<PlayerInput>,
    mut requests: MessageWriter<HarnessRequest>,
) {
    for change in button_changes.read() {
        let pressed = change.state.is_pressed();
        if pressed && active_pad.0 != Some(change.entity) {
            // The last pad to press a button drives the player, sticks included.
            active_pad.0 = Some(change.entity);
            input.0.clear();
        }
        match *state {
            PlayState::Running if pressed && change.button == GamepadButton::Start => {
                *state = PlayState::Paused { selected: 0 };
                input.0.clear();
            }
            PlayState::Running => {
                if let Some(action) = action_for(change.button) {
                    if pressed {
                        input.0.press(action);
                    } else {
                        input.0.release(action);
                    }
                }
            }
            PlayState::Paused { selected } if pressed => {
                if let Some(next) = navigate_menu(selected, change.button, &mut requests) {
                    *state = next;
                    input.0.clear();
                }
            }
            _ => {}
        }
    }
}

/// Applies one menu press. Returns the new state if the press changed it.
fn navigate_menu(
    selected: usize,
    button: GamepadButton,
    requests: &mut MessageWriter<HarnessRequest>,
) -> Option<PlayState> {
    let item_count = MenuItem::ALL.len();
    match button {
        GamepadButton::DPadUp => Some(PlayState::Paused {
            selected: (selected + item_count - 1) % item_count,
        }),
        GamepadButton::DPadDown => Some(PlayState::Paused {
            selected: (selected + 1) % item_count,
        }),
        GamepadButton::East | GamepadButton::Start => Some(PlayState::Running),
        GamepadButton::South => match MenuItem::ALL[selected] {
            MenuItem::Resume => Some(PlayState::Running),
            MenuItem::Restart => {
                requests.write(HarnessRequest::Restart);
                Some(PlayState::Running)
            }
            MenuItem::SaveTake => {
                requests.write(HarnessRequest::SaveTake);
                None
            }
        },
        _ => None,
    }
}

fn action_for(button: GamepadButton) -> Option<Action> {
    match button {
        GamepadButton::South => Some(Action::Jump),
        GamepadButton::East => Some(Action::Evade),
        GamepadButton::RightTrigger2 => Some(Action::Brace),
        GamepadButton::West => Some(Action::Interact),
        _ => None,
    }
}

fn collect_sticks(
    gamepads: Query<&Gamepad>,
    active_pad: Res<ActivePad>,
    state: Res<PlayState>,
    real_time: Res<Time<Real>>,
    mut orbit: ResMut<OrbitCamera>,
    mut input: ResMut<PlayerInput>,
) {
    if *state != PlayState::Running {
        return;
    }
    let active = active_pad.0.and_then(|pad| gamepads.get(pad).ok());
    let Some(gamepad) = active.or_else(|| gamepads.iter().next()) else {
        return;
    };
    let look = rescale_stick(gamepad.right_stick());
    let seconds = real_time.delta_secs();
    orbit.orbit(look, seconds);
    input.0.add_look(look * seconds);
    input.0.set_movement(rescale_stick(gamepad.left_stick()));
    input.0.set_basis(orbit.basis());
}

fn pause_clock_outside_play(state: Res<PlayState>, mut virtual_time: ResMut<Time<Virtual>>) {
    if !state.is_changed() {
        return;
    }
    if *state == PlayState::Running {
        virtual_time.unpause();
    } else {
        virtual_time.pause();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_orbit_faces_down_negative_z() {
        let orbit = OrbitCamera::default();

        assert!(orbit.basis().forward().abs_diff_eq(Vec2::NEG_Y, 1e-6));
        assert!(orbit.offset().z > 0.0, "camera sits behind, at +Z");
    }

    #[test]
    fn camera_offset_is_opposite_the_movement_forward() {
        let orbit = OrbitCamera {
            yaw: 1.1,
            ..OrbitCamera::default()
        };
        let forward = orbit.basis().forward();
        let offset = orbit.offset();

        let alignment = Vec2::new(offset.x, offset.z).normalize().dot(forward);
        assert!((alignment + 1.0).abs() < 1e-5, "{alignment}");
    }

    #[test]
    fn right_stick_right_turns_the_view_right() {
        let mut orbit = OrbitCamera::default();
        let right_before = orbit.basis().right();

        orbit.orbit(Vec2::X, 0.1);

        assert!(orbit.basis().forward().dot(right_before) > 0.0);
    }
}
