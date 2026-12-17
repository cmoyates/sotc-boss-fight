//! M00 harness evidence through the real Bevy schedule, at several display rates.

use std::time::Duration;

use bevy::{
    input::{
        ButtonState, InputPlugin,
        gamepad::{
            GamepadButtonStateChangedEvent, GamepadConnection, GamepadConnectionEvent,
            RawGamepadAxisChangedEvent, RawGamepadButtonChangedEvent, RawGamepadEvent,
        },
    },
    prelude::*,
    time::TimeUpdateStrategy,
};
use encounter::{Action, InputAccumulator, MovementBasis, Preset, Take, Tick, rescale_stick};
use game::{
    ControlsPlugin, DiscardedTime, EncounterSimulation, HarnessRequest, MAX_CATCH_UP_TICKS,
    PlayState, SimulationPlugin, TakeRecorder, TickSource,
};

/// Display rates the same input must give identical results at, in frames per second.
const DISPLAY_RATES: [u32; 4] = [30, 60, 120, 144];

/// Upper bound on frames any test runs, so a stalled clock fails instead of hanging.
const FRAME_LIMIT: usize = 10_000;

fn headless_app(frames_per_second: u32) -> App {
    let mut app = App::new();
    app.add_plugins((
        MinimalPlugins,
        InputPlugin,
        SimulationPlugin,
        ControlsPlugin,
    ))
    .insert_resource(TimeUpdateStrategy::ManualDuration(
        Duration::from_secs(1) / frames_per_second,
    ))
    .insert_resource(PlayState::Running);
    // The first update only initializes the clocks.
    app.update();
    app
}

fn current_tick(app: &App) -> u64 {
    app.world()
        .resource::<EncounterSimulation>()
        .0
        .current()
        .tick()
        .count()
}

fn jump_presses(app: &App) -> u32 {
    app.world()
        .resource::<EncounterSimulation>()
        .0
        .current()
        .jump_presses()
}

fn run_until_tick(app: &mut App, tick: u64) {
    for _ in 0..FRAME_LIMIT {
        if current_tick(app) >= tick {
            return;
        }
        app.update();
    }
    panic!("never reached tick {tick}; stuck at {}", current_tick(app));
}

fn run_more_ticks(app: &mut App, ticks: u64) {
    let target = current_tick(app) + ticks;
    run_until_tick(app, target);
}

fn spawn_pad(app: &mut App) -> Entity {
    app.world_mut().spawn_empty().id()
}

fn pad_button(app: &mut App, pad: Entity, button: GamepadButton, state: ButtonState) {
    app.world_mut()
        .write_message(GamepadButtonStateChangedEvent::new(pad, button, state));
}

fn tap(app: &mut App, pad: Entity, button: GamepadButton) {
    pad_button(app, pad, button, ButtonState::Pressed);
    pad_button(app, pad, button, ButtonState::Released);
    app.update();
}

fn sample_take() -> Take {
    let mut input = InputAccumulator::new();
    let mut take = Take::new(Preset::Runway);
    for tick in 1..=360_u64 {
        #[expect(clippy::cast_precision_loss, reason = "small tick counts")]
        let phase = tick as f32 * 0.03;
        input.set_movement(rescale_stick(Vec2::new(phase.sin(), phase.cos())));
        input.set_basis(MovementBasis::new(Vec2::new(phase.cos(), -1.0)));
        match tick % 90 {
            10 => input.press(Action::Jump),
            25 => input.release(Action::Jump),
            _ => {}
        }
        take.push(input.latch(Tick::new(tick)));
    }
    take
}

#[test]
fn replayed_take_gives_identical_results_at_four_display_rates() {
    let take = sample_take();
    let expected = take.replay(take.len());

    for rate in DISPLAY_RATES {
        let mut app = headless_app(rate);
        app.insert_resource(TickSource::Replay(take.clone()));

        run_until_tick(&mut app, take.len() as u64);

        let simulation = &app.world().resource::<EncounterSimulation>().0;
        assert_eq!(*simulation, expected, "{rate} FPS");
        assert_eq!(app.world().resource::<TakeRecorder>().0, take, "{rate} FPS");
    }
}

#[test]
fn live_press_reaches_exactly_one_tick_at_every_rate_and_frame_phase() {
    for rate in DISPLAY_RATES {
        for frames_before_press in 0..6 {
            let mut app = headless_app(rate);
            let pad = spawn_pad(&mut app);
            for _ in 0..frames_before_press {
                app.update();
            }

            pad_button(&mut app, pad, GamepadButton::South, ButtonState::Pressed);
            app.update();
            app.update();
            pad_button(&mut app, pad, GamepadButton::South, ButtonState::Released);
            let release_tick = current_tick(&app) + 60;
            run_until_tick(&mut app, release_tick);

            assert_eq!(
                jump_presses(&app),
                1,
                "{rate} FPS, press after {frames_before_press} frames"
            );
        }
    }
}

#[test]
fn press_and_release_inside_one_frame_still_reaches_the_simulation() {
    let mut app = headless_app(30);
    let pad = spawn_pad(&mut app);

    tap(&mut app, pad, GamepadButton::South);
    run_more_ticks(&mut app, 10);

    assert_eq!(jump_presses(&app), 1);
}

#[test]
fn long_frame_runs_at_most_the_catch_up_cap_and_records_discarded_time() {
    let mut app = headless_app(60);
    app.insert_resource(TimeUpdateStrategy::ManualDuration(Duration::from_millis(
        200,
    )));
    let before = current_tick(&app);

    app.update();

    let ran = current_tick(&app) - before;
    assert_eq!(ran, u64::from(MAX_CATCH_UP_TICKS));
    let discarded = *app.world().resource::<DiscardedTime>();
    assert_eq!(discarded.capped_frames, 1);
    assert!(
        discarded.total > Duration::from_millis(130),
        "{discarded:?}"
    );
}

#[test]
fn menu_presses_never_reach_the_simulation() {
    let mut app = headless_app(120);
    let pad = spawn_pad(&mut app);

    tap(&mut app, pad, GamepadButton::Start);
    assert_eq!(
        *app.world().resource::<PlayState>(),
        PlayState::Paused { selected: 0 }
    );
    let paused_at = current_tick(&app);
    for _ in 0..30 {
        app.update();
    }
    assert!(
        current_tick(&app) <= paused_at + 1,
        "clock froze while paused"
    );

    // South confirms Resume; neither it nor its release may become a jump.
    tap(&mut app, pad, GamepadButton::South);
    assert_eq!(*app.world().resource::<PlayState>(), PlayState::Running);
    run_more_ticks(&mut app, 60);

    assert_eq!(jump_presses(&app), 0);
}

#[test]
fn disconnect_pauses_clears_held_input_and_reconnect_resumes_from_the_pad() {
    let mut app = headless_app(60);
    let pad = spawn_pad(&mut app);
    pad_button(
        &mut app,
        pad,
        GamepadButton::RightTrigger2,
        ButtonState::Pressed,
    );
    app.update();

    app.world_mut().write_message(GamepadConnectionEvent::new(
        pad,
        GamepadConnection::Disconnected,
    ));
    app.update();

    assert_eq!(
        *app.world().resource::<PlayState>(),
        PlayState::Disconnected
    );
    let frozen_at = current_tick(&app);
    for _ in 0..30 {
        app.update();
    }
    assert!(
        current_tick(&app) <= frozen_at + 1,
        "clock froze while disconnected"
    );
    let pending = app
        .world_mut()
        .resource_mut::<game::PlayerInput>()
        .0
        .latch(Tick::new(0));
    assert!(pending.held.is_empty(), "held brace was cleared");

    app.world_mut().write_message(GamepadConnectionEvent::new(
        pad,
        GamepadConnection::Connected {
            name: "test pad".to_owned(),
            vendor_id: None,
            product_id: None,
        },
    ));
    app.update();
    assert_eq!(
        *app.world().resource::<PlayState>(),
        PlayState::Paused { selected: 0 }
    );

    tap(&mut app, pad, GamepadButton::South);
    assert_eq!(*app.world().resource::<PlayState>(), PlayState::Running);
    let resumed_at = current_tick(&app);
    run_until_tick(&mut app, resumed_at + 10);
}

#[test]
fn restart_returns_to_tick_zero_with_an_empty_take() {
    let mut app = headless_app(60);
    run_until_tick(&mut app, 30);

    app.world_mut().write_message(HarnessRequest::Restart);
    app.update();

    // The restart runs in Update, after this frame's ticks.
    assert_eq!(current_tick(&app), 0);
    assert!(app.world().resource::<TakeRecorder>().0.is_empty());
}

/// Connects a pad through Bevy's own connection handling, as `bevy_gilrs` would.
fn connect_real_pad(app: &mut App) -> Entity {
    let pad = spawn_pad(app);
    app.world_mut().write_message(GamepadConnectionEvent::new(
        pad,
        GamepadConnection::Connected {
            name: "test pad".to_owned(),
            vendor_id: None,
            product_id: None,
        },
    ));
    app.update();
    pad
}

fn raw_axis(app: &mut App, pad: Entity, axis: GamepadAxis, value: f32) {
    app.world_mut()
        .write_message(RawGamepadEvent::from(RawGamepadAxisChangedEvent::new(
            pad, axis, value,
        )));
}

fn raw_button(app: &mut App, pad: Entity, button: GamepadButton, value: f32) {
    app.world_mut()
        .write_message(RawGamepadEvent::from(RawGamepadButtonChangedEvent::new(
            pad, button, value,
        )));
}

fn marker_velocity(app: &App) -> Vec3 {
    app.world()
        .resource::<EncounterSimulation>()
        .0
        .current()
        .marker()
        .velocity
}

#[test]
fn raw_full_stick_up_moves_the_marker_away_from_the_camera_at_full_speed() {
    let mut app = headless_app(60);
    let pad = connect_real_pad(&mut app);

    raw_axis(&mut app, pad, GamepadAxis::LeftStickY, 1.0);
    run_more_ticks(&mut app, 10);

    let velocity = marker_velocity(&app);
    assert!(
        velocity.abs_diff_eq(Vec3::new(0.0, 0.0, -encounter::MARKER_SPEED), 1e-4),
        "{velocity}"
    );
}

#[test]
fn raw_small_off_axis_stick_keeps_its_direction() {
    // A per-axis deadzone of 0.05 would zero the x component and move straight ahead.
    let mut app = headless_app(60);
    let pad = connect_real_pad(&mut app);

    raw_axis(&mut app, pad, GamepadAxis::LeftStickX, 0.04);
    raw_axis(&mut app, pad, GamepadAxis::LeftStickY, 0.2);
    run_more_ticks(&mut app, 10);

    let velocity = marker_velocity(&app);
    assert!(velocity.z < 0.0, "{velocity}");
    let ratio = velocity.x / -velocity.z;
    assert!((ratio - 0.2).abs() < 1e-4, "x/z ratio {ratio}");
}

#[test]
fn raw_south_press_and_release_give_one_jump() {
    let mut app = headless_app(144);
    let pad = connect_real_pad(&mut app);

    raw_button(&mut app, pad, GamepadButton::South, 1.0);
    app.update();
    raw_button(&mut app, pad, GamepadButton::South, 0.0);
    run_more_ticks(&mut app, 30);

    assert_eq!(jump_presses(&app), 1);
}

#[test]
fn pad_connected_before_launch_starts_the_run() {
    let mut app = headless_app(60);
    app.insert_resource(PlayState::WaitingForController);
    app.world_mut().spawn(Gamepad::default());

    app.update();

    assert_eq!(*app.world().resource::<PlayState>(), PlayState::Running);
}

#[test]
fn unplugging_an_idle_second_pad_keeps_playing() {
    let mut app = headless_app(60);
    let pad_in_hand = connect_real_pad(&mut app);
    let idle_pad = connect_real_pad(&mut app);
    raw_button(&mut app, pad_in_hand, GamepadButton::West, 1.0);
    app.update();

    app.world_mut().write_message(GamepadConnectionEvent::new(
        idle_pad,
        GamepadConnection::Disconnected,
    ));
    app.update();

    assert_eq!(*app.world().resource::<PlayState>(), PlayState::Running);
    run_more_ticks(&mut app, 5);
}

#[test]
fn unplugging_the_active_pad_hands_over_to_another_connected_pad() {
    let mut app = headless_app(60);
    let first_pad = connect_real_pad(&mut app);
    let second_pad = connect_real_pad(&mut app);
    raw_button(&mut app, first_pad, GamepadButton::West, 1.0);
    app.update();

    app.world_mut().write_message(GamepadConnectionEvent::new(
        first_pad,
        GamepadConnection::Disconnected,
    ));
    app.update();

    assert_eq!(*app.world().resource::<PlayState>(), PlayState::Running);
    assert_eq!(
        app.world().resource::<game::ActivePad>().0,
        Some(second_pad)
    );
}

#[test]
fn sticks_follow_the_pad_that_last_pressed_a_button() {
    let mut app = headless_app(60);
    let _idle_pad = connect_real_pad(&mut app);
    let pad_in_hand = connect_real_pad(&mut app);

    raw_button(&mut app, pad_in_hand, GamepadButton::West, 1.0);
    raw_axis(&mut app, pad_in_hand, GamepadAxis::LeftStickY, 1.0);
    run_more_ticks(&mut app, 10);

    assert!(marker_velocity(&app).z < -1.0, "{}", marker_velocity(&app));
}
