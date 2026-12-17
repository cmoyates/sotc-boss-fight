//! Recorded takes: a preset and one command per tick, replayable without hardware.
//!
//! The text format is line based so failing takes can be diffed and committed:
//!
//! ```text
//! take 1
//! preset runway
//! command <tick> <move x> <move y> <look x> <look y> <held> <forward x> <forward z> <edges>
//! ```
//!
//! Floats are stored as the hex of their bits so a replay reproduces them exactly. Held
//! actions are a hex bit set. Edges are a comma-separated list such as `jump+,jump-`, or
//! `-` when there are none.

use std::{fmt, str::FromStr};

use glam::Vec2;

use crate::{
    Action, ActionEdge, ActionSet, Command, EdgeKind, MovementBasis, Preset, Simulation, Tick,
};

const FORMAT_HEADER: &str = "take 1";

/// A preset and the commands recorded from it, one per tick starting at tick 1.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Take {
    preset: Preset,
    commands: Vec<Command>,
}

impl Take {
    /// Creates an empty take starting from `preset`.
    #[must_use]
    pub fn new(preset: Preset) -> Self {
        Self {
            preset,
            commands: Vec::new(),
        }
    }

    /// Returns the preset the take starts from.
    #[must_use]
    pub fn preset(&self) -> Preset {
        self.preset
    }

    /// Returns the recorded commands in tick order.
    #[must_use]
    pub fn commands(&self) -> &[Command] {
        &self.commands
    }

    /// Returns the number of recorded ticks.
    #[must_use]
    pub fn len(&self) -> usize {
        self.commands.len()
    }

    /// Returns whether no ticks are recorded.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.commands.is_empty()
    }

    /// Returns the command recorded for `tick`, if the take reaches it.
    #[must_use]
    pub fn command(&self, tick: Tick) -> Option<&Command> {
        let index = usize::try_from(tick.count().checked_sub(1)?).ok()?;
        self.commands.get(index)
    }

    /// Appends the command for the next tick.
    ///
    /// # Panics
    ///
    /// Panics if `command` is not for the tick after the last recorded one.
    pub fn push(&mut self, command: Command) {
        let expected = Tick::new(self.commands.len() as u64 + 1);
        assert_eq!(
            command.tick, expected,
            "take recording skipped from {expected:?} to {:?}",
            command.tick
        );
        self.commands.push(command);
    }

    /// Replays the first `tick_count` ticks headlessly, or the whole take if it is shorter.
    #[must_use]
    pub fn replay(&self, tick_count: usize) -> Simulation {
        let mut simulation = Simulation::new(self.preset);
        for command in self.commands.iter().take(tick_count) {
            simulation.tick(command);
        }
        simulation
    }
}

impl fmt::Display for Take {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        writeln!(formatter, "{FORMAT_HEADER}")?;
        writeln!(formatter, "preset {}", self.preset)?;
        for command in &self.commands {
            let forward = command.basis.forward();
            write!(
                formatter,
                "command {} {:08x} {:08x} {:08x} {:08x} {:02x} {:08x} {:08x} ",
                command.tick.count(),
                command.movement.x.to_bits(),
                command.movement.y.to_bits(),
                command.look.x.to_bits(),
                command.look.y.to_bits(),
                command.held.bits(),
                forward.x.to_bits(),
                forward.y.to_bits(),
            )?;
            if command.edges.is_empty() {
                formatter.write_str("-")?;
            }
            for (index, edge) in command.edges.iter().enumerate() {
                if index > 0 {
                    formatter.write_str(",")?;
                }
                let sign = match edge.kind {
                    EdgeKind::Pressed => '+',
                    EdgeKind::Released => '-',
                };
                write!(formatter, "{}{sign}", action_name(edge.action))?;
            }
            writeln!(formatter)?;
        }
        Ok(())
    }
}

/// The error returned when a take file cannot be parsed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParseTakeError {
    line: usize,
    reason: String,
}

impl ParseTakeError {
    fn new(line: usize, reason: impl Into<String>) -> Self {
        Self {
            line,
            reason: reason.into(),
        }
    }

    /// Returns the one-based line the error was found on.
    #[must_use]
    pub fn line(&self) -> usize {
        self.line
    }
}

impl fmt::Display for ParseTakeError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "take line {}: {}", self.line, self.reason)
    }
}

impl std::error::Error for ParseTakeError {}

impl FromStr for Take {
    type Err = ParseTakeError;

    fn from_str(text: &str) -> Result<Self, Self::Err> {
        let mut lines = text
            .lines()
            .enumerate()
            .map(|(index, line)| (index + 1, line.trim()))
            .filter(|(_, line)| !line.is_empty());

        match lines.next() {
            Some((_, FORMAT_HEADER)) => {}
            Some((line, _)) => {
                return Err(ParseTakeError::new(line, "expected header `take 1`"));
            }
            None => return Err(ParseTakeError::new(1, "empty take")),
        }

        let (preset_line, preset_text) = lines
            .next()
            .ok_or_else(|| ParseTakeError::new(2, "missing preset line"))?;
        let preset = preset_text
            .strip_prefix("preset ")
            .ok_or_else(|| ParseTakeError::new(preset_line, "expected `preset <name>`"))?
            .parse::<Preset>()
            .map_err(|error| ParseTakeError::new(preset_line, error.to_string()))?;

        let mut take = Self::new(preset);
        for (line, text) in lines {
            let command =
                parse_command(text).map_err(|reason| ParseTakeError::new(line, reason))?;
            let expected = Tick::new(take.len() as u64 + 1);
            if command.tick != expected {
                return Err(ParseTakeError::new(
                    line,
                    format!(
                        "expected tick {}, found {}",
                        expected.count(),
                        command.tick.count()
                    ),
                ));
            }
            take.push(command);
        }
        Ok(take)
    }
}

fn parse_command(text: &str) -> Result<Command, String> {
    let fields: Vec<&str> = text.split_whitespace().collect();
    let [
        "command",
        tick,
        move_x,
        move_y,
        look_x,
        look_y,
        held,
        forward_x,
        forward_z,
        edges,
    ] = fields.as_slice()
    else {
        return Err(format!("expected a command with 9 fields, found {text:?}"));
    };
    let tick = tick
        .parse::<u64>()
        .map_err(|error| format!("tick {tick:?}: {error}"))?;
    let held = u8::from_str_radix(held, 16).map_err(|error| format!("held {held:?}: {error}"))?;
    Ok(Command {
        tick: Tick::new(tick),
        movement: Vec2::new(parse_float_bits(move_x)?, parse_float_bits(move_y)?),
        look: Vec2::new(parse_float_bits(look_x)?, parse_float_bits(look_y)?),
        held: ActionSet::from_bits(held),
        edges: parse_edges(edges)?,
        basis: MovementBasis::from_unit(Vec2::new(
            parse_float_bits(forward_x)?,
            parse_float_bits(forward_z)?,
        )),
    })
}

fn parse_float_bits(hex: &str) -> Result<f32, String> {
    u32::from_str_radix(hex, 16)
        .map(f32::from_bits)
        .map_err(|error| format!("float bits {hex:?}: {error}"))
}

fn parse_edges(text: &str) -> Result<Vec<ActionEdge>, String> {
    if text == "-" {
        return Ok(Vec::new());
    }
    text.split(',')
        .map(|edge| {
            let (name, kind) = if let Some(name) = edge.strip_suffix('+') {
                (name, EdgeKind::Pressed)
            } else if let Some(name) = edge.strip_suffix('-') {
                (name, EdgeKind::Released)
            } else {
                return Err(format!("edge {edge:?} must end in + or -"));
            };
            let action = Action::ALL
                .into_iter()
                .find(|action| action_name(*action) == name)
                .ok_or_else(|| format!("unknown action {name:?}"))?;
            Ok(ActionEdge::new(action, kind))
        })
        .collect()
}

fn action_name(action: Action) -> &'static str {
    match action {
        Action::Jump => "jump",
        Action::Evade => "evade",
        Action::Brace => "brace",
        Action::Interact => "interact",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{InputAccumulator, rescale_stick};

    fn sample_take() -> Take {
        let mut input = InputAccumulator::new();
        let mut take = Take::new(Preset::Runway);
        for tick in 1..=300_u64 {
            #[expect(clippy::cast_precision_loss, reason = "small tick counts")]
            let phase = tick as f32 * 0.05;
            input.set_movement(rescale_stick(Vec2::new(phase.sin(), phase.cos())));
            input.set_basis(MovementBasis::new(Vec2::new(phase.cos(), -1.0)));
            input.add_look(Vec2::new(0.1, -0.2));
            if tick % 50 == 0 {
                input.press(Action::Jump);
            }
            if tick % 50 == 7 {
                input.release(Action::Jump);
            }
            take.push(input.latch(Tick::new(tick)));
        }
        take
    }

    #[test]
    fn text_round_trip_is_exact() {
        let take = sample_take();

        let parsed: Take = take.to_string().parse().expect("own output parses");

        assert_eq!(parsed, take);
    }

    #[test]
    fn replay_from_text_matches_replay_from_memory() {
        let take = sample_take();
        let parsed: Take = take.to_string().parse().expect("own output parses");

        assert_eq!(parsed.replay(take.len()), take.replay(take.len()));
    }

    #[test]
    fn replay_stops_at_the_requested_tick() {
        let take = sample_take();

        assert_eq!(take.replay(42).current().tick().count(), 42);
    }

    #[test]
    fn skipped_tick_is_rejected_with_its_line() {
        let text = "take 1\npreset runway\ncommand 2 0 0 0 0 00 0 bf800000 -\n";

        let error = text.parse::<Take>().expect_err("tick 2 cannot come first");

        assert_eq!(error.line(), 3);
    }

    #[test]
    fn unknown_preset_is_rejected() {
        assert!("take 1\npreset moon\n".parse::<Take>().is_err());
    }
}
