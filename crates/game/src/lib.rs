//! Bevy host for the encounter: drives the simulation tick and presents its snapshots.

use bevy::prelude::*;
use encounter::{Simulation, TICK_HZ};

/// The encounter simulation owned by the Bevy world.
///
/// Only [`advance_simulation`] mutates it. Presentation systems read snapshots and never
/// write back, so results flow one way from simulation to presentation.
#[derive(Resource, Debug, Default)]
pub struct EncounterSimulation(pub Simulation);

/// Runs the encounter simulation on Bevy's fixed schedule at [`TICK_HZ`].
#[derive(Debug, Default)]
pub struct SimulationPlugin;

impl Plugin for SimulationPlugin {
    fn build(&self, app: &mut App) {
        app.insert_resource(Time::<Fixed>::from_hz(f64::from(TICK_HZ)))
            .init_resource::<EncounterSimulation>()
            .add_systems(FixedUpdate, advance_simulation);
    }
}

fn advance_simulation(mut simulation: ResMut<EncounterSimulation>) {
    simulation.0.tick();
}

/// Spawns a placeholder ground, light and camera so the window shows the yard origin.
#[derive(Debug, Default)]
pub struct YardScenePlugin;

impl Plugin for YardScenePlugin {
    fn build(&self, app: &mut App) {
        app.add_systems(Startup, spawn_yard_scene);
    }
}

fn spawn_yard_scene(
    mut commands: Commands,
    mut meshes: ResMut<Assets<Mesh>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
) {
    commands.spawn((
        Mesh3d(meshes.add(Plane3d::default().mesh().size(24.0, 24.0))),
        MeshMaterial3d(materials.add(Color::srgb(0.45, 0.47, 0.5))),
    ));
    commands.spawn((
        DirectionalLight {
            shadow_maps_enabled: true,
            ..default()
        },
        Transform::from_xyz(4.0, 10.0, 6.0).looking_at(Vec3::ZERO, Vec3::Y),
    ));
    commands.spawn((
        Camera3d::default(),
        Transform::from_xyz(-6.0, 4.0, 10.0).looking_at(Vec3::ZERO, Vec3::Y),
    ));
}

#[cfg(test)]
mod tests {
    use super::*;
    use bevy::time::TimeUpdateStrategy;

    fn headless_app() -> App {
        let mut app = App::new();
        app.add_plugins((MinimalPlugins, SimulationPlugin))
            .insert_resource(TimeUpdateStrategy::ManualDuration(
                encounter::tick_duration(),
            ));
        app
    }

    #[test]
    fn simulation_plugin_sets_fixed_rate_to_tick_hz() {
        let mut app = headless_app();
        app.update();
        app.update();

        let timestep = app.world().resource::<Time<Fixed>>().timestep();
        assert_eq!(timestep, encounter::tick_duration());
    }

    #[test]
    fn each_tick_length_frame_advances_the_simulation_once() {
        let mut app = headless_app();
        // The first update only initializes the clocks.
        app.update();
        let ticks_before = app
            .world()
            .resource::<EncounterSimulation>()
            .0
            .current()
            .tick()
            .count();

        for _ in 0..10 {
            app.update();
        }

        let ticks_after = app
            .world()
            .resource::<EncounterSimulation>()
            .0
            .current()
            .tick()
            .count();
        assert_eq!(ticks_after - ticks_before, 10, "ten tick-length frames");
    }
}
