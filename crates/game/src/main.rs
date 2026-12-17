//! Launches the encounter in a window.

use bevy::prelude::*;
use game::{SimulationPlugin, YardScenePlugin};

fn main() -> AppExit {
    App::new()
        .add_plugins((
            DefaultPlugins.set(WindowPlugin {
                primary_window: Some(Window {
                    title: "One boss fight".into(),
                    ..default()
                }),
                ..default()
            }),
            SimulationPlugin,
            YardScenePlugin,
        ))
        .run()
}
