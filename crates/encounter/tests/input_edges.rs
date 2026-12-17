//! M00 fixture: every press reaches exactly one tick, however frames and ticks interleave.

use encounter::{Action, ActionEdge, Command, EdgeKind, InputAccumulator, Tick};

fn latch_ticks(input: &mut InputAccumulator, first_tick: u64, count: u64) -> Vec<Command> {
    (first_tick..first_tick + count)
        .map(|tick| input.latch(Tick::new(tick)))
        .collect()
}

fn jump_presses(commands: &[Command]) -> usize {
    commands
        .iter()
        .flat_map(|command| command.edges.iter())
        .filter(|edge| **edge == ActionEdge::new(Action::Jump, EdgeKind::Pressed))
        .count()
}

#[test]
fn press_in_a_frame_with_zero_ticks_reaches_the_next_tick() {
    let mut input = InputAccumulator::new();

    input.press(Action::Jump);
    // This frame ran zero ticks: nothing latched. The next frame runs one.
    let commands = latch_ticks(&mut input, 1, 1);

    assert_eq!(jump_presses(&commands), 1);
}

#[test]
fn press_before_catch_up_reaches_only_the_first_tick_and_analog_holds() {
    let mut input = InputAccumulator::new();
    input.set_movement(glam::Vec2::new(0.0, 1.0));

    input.press(Action::Jump);
    let commands = latch_ticks(&mut input, 1, 4);

    assert_eq!(jump_presses(&commands[..1]), 1, "first tick gets the press");
    assert_eq!(
        jump_presses(&commands[1..]),
        0,
        "catch-up ticks never repeat it"
    );
    for command in &commands {
        assert!(
            command.held.contains(Action::Jump),
            "tick {:?}",
            command.tick
        );
        assert_eq!(command.movement, glam::Vec2::new(0.0, 1.0));
    }
}

#[test]
fn press_and_release_in_one_frame_deliver_both_edges_in_order() {
    let mut input = InputAccumulator::new();

    input.press(Action::Jump);
    input.release(Action::Jump);
    let command = input.latch(Tick::new(1));

    assert_eq!(
        command.edges,
        vec![
            ActionEdge::new(Action::Jump, EdgeKind::Pressed),
            ActionEdge::new(Action::Jump, EdgeKind::Released),
        ]
    );
    assert!(!command.held.contains(Action::Jump));
}

#[test]
fn clearing_drops_held_actions_and_unconsumed_edges() {
    let mut input = InputAccumulator::new();
    input.set_movement(glam::Vec2::X);
    input.press(Action::Brace);

    input.clear();
    let command = input.latch(Tick::new(1));

    assert!(command.edges.is_empty());
    assert!(command.held.is_empty());
    assert_eq!(command.movement, glam::Vec2::ZERO);
}

#[test]
fn release_without_a_press_is_ignored() {
    // A button held through a pause menu is released after resume; that release must not
    // reach the simulation as an edge it never saw the press for.
    let mut input = InputAccumulator::new();

    input.release(Action::Jump);

    assert!(input.latch(Tick::new(1)).edges.is_empty());
}
