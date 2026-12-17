//! Station 0 greybox, the interpolated marker, the orbit camera and the menu overlay.
//!
//! Everything here reads simulation snapshots and never writes back.

use bevy::prelude::*;

use crate::{DiscardedTime, EncounterSimulation, MenuItem, OrbitCamera, PlayState};

/// Marker capsule radius and cylinder length, in metres. Total height is 1.8 m.
const MARKER_RADIUS: f32 = 0.3;
const MARKER_LENGTH: f32 = 1.2;

/// Height above the marker's base that the camera orbits, in metres.
const CAMERA_FOCUS_HEIGHT: f32 = 1.2;

/// Runway size from the playground spec: 6 m wide (X) by 24 m long (Z).
const RUNWAY_WIDTH: f32 = 6.0;
const RUNWAY_LENGTH: f32 = 24.0;

/// Spawns Station 0 and presents the simulation each frame.
#[derive(Debug, Default)]
pub struct PresentationPlugin;

impl Plugin for PresentationPlugin {
    fn build(&self, app: &mut App) {
        app.add_systems(
            Startup,
            (spawn_runway, spawn_marker_and_camera, spawn_overlay),
        )
        .add_systems(Update, (present_marker_and_camera, update_menu, update_hud));
    }
}

#[derive(Component)]
struct MarkerVisual;

#[derive(Component)]
struct MenuRoot;

#[derive(Component)]
struct MenuTitle;

#[derive(Component)]
struct MenuEntry(usize);

#[derive(Component)]
struct MenuHint;

#[derive(Component)]
struct Hud;

fn spawn_runway(
    mut commands: Commands,
    mut meshes: ResMut<Assets<Mesh>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
) {
    let ground = materials.add(Color::srgb(0.42, 0.44, 0.46));
    let runway = materials.add(Color::srgb(0.55, 0.57, 0.6));
    let line = materials.add(Color::srgb(0.95, 0.95, 0.95));
    let cone = materials.add(Color::srgb(0.95, 0.45, 0.1));
    let block = materials.add(Color::srgb(0.3, 0.45, 0.7));

    commands.spawn((
        Mesh3d(meshes.add(Plane3d::default().mesh().size(60.0, 60.0))),
        MeshMaterial3d(ground),
        Transform::from_xyz(0.0, -0.01, 0.0),
    ));
    commands.spawn((
        Mesh3d(meshes.add(Plane3d::default().mesh().size(RUNWAY_WIDTH, RUNWAY_LENGTH))),
        MeshMaterial3d(runway),
    ));

    // Metre lines across the runway, every fifth one wider.
    let thin_line = meshes.add(Cuboid::new(RUNWAY_WIDTH, 0.01, 0.03));
    let thick_line = meshes.add(Cuboid::new(RUNWAY_WIDTH, 0.01, 0.08));
    for metre in 0..=24_u8 {
        let z = RUNWAY_LENGTH / 2.0 - f32::from(metre);
        let mesh = if metre % 5 == 0 {
            thick_line.clone()
        } else {
            thin_line.clone()
        };
        commands.spawn((
            Mesh3d(mesh),
            MeshMaterial3d(line.clone()),
            Transform::from_xyz(0.0, 0.005, z),
        ));
    }

    // Slalom cones down the centre.
    let cone_mesh = meshes.add(Cylinder::new(0.15, 0.6));
    for (index, z) in [5.0, 2.0, -1.0, -4.0].into_iter().enumerate() {
        let x = if index % 2 == 0 { -0.8 } else { 0.8 };
        commands.spawn((
            Mesh3d(cone_mesh.clone()),
            MeshMaterial3d(cone.clone()),
            Transform::from_xyz(x, 0.3, z),
        ));
    }

    // U-turn box at the far end and a waist-high wall along one edge.
    commands.spawn((
        Mesh3d(meshes.add(Cuboid::new(1.0, 1.0, 1.0))),
        MeshMaterial3d(block.clone()),
        Transform::from_xyz(0.0, 0.5, -10.0),
    ));
    commands.spawn((
        Mesh3d(meshes.add(Cuboid::new(0.2, 1.0, 12.0))),
        MeshMaterial3d(block),
        Transform::from_xyz(RUNWAY_WIDTH / 2.0 + 0.1, 0.5, 0.0),
    ));

    commands.spawn((
        DirectionalLight {
            shadow_maps_enabled: true,
            ..default()
        },
        Transform::from_xyz(4.0, 10.0, 6.0).looking_at(Vec3::ZERO, Vec3::Y),
    ));
}

fn spawn_marker_and_camera(
    mut commands: Commands,
    mut meshes: ResMut<Assets<Mesh>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
) {
    commands.spawn((
        MarkerVisual,
        Mesh3d(meshes.add(Capsule3d::new(MARKER_RADIUS, MARKER_LENGTH))),
        MeshMaterial3d(materials.add(Color::srgb(0.85, 0.2, 0.25))),
        Transform::default(),
    ));
    commands.spawn((Camera3d::default(), Transform::default()));
}

fn present_marker_and_camera(
    simulation: Res<EncounterSimulation>,
    fixed_time: Res<Time<Fixed>>,
    orbit: Res<OrbitCamera>,
    mut marker: Single<&mut Transform, (With<MarkerVisual>, Without<Camera3d>)>,
    mut camera: Single<&mut Transform, (With<Camera3d>, Without<MarkerVisual>)>,
) {
    let alpha = fixed_time.overstep_fraction();
    let previous = simulation.0.previous().marker().position;
    let current = simulation.0.current().marker().position;
    let base = previous.lerp(current, alpha);

    let half_height = MARKER_RADIUS + MARKER_LENGTH / 2.0;
    marker.translation = base + Vec3::Y * half_height;

    let focus = base + Vec3::Y * CAMERA_FOCUS_HEIGHT;
    **camera = Transform::from_translation(focus + orbit.offset()).looking_at(focus, Vec3::Y);
}

fn spawn_overlay(mut commands: Commands) {
    commands
        .spawn((
            MenuRoot,
            Node {
                width: Val::Percent(100.0),
                height: Val::Percent(100.0),
                position_type: PositionType::Absolute,
                flex_direction: FlexDirection::Column,
                justify_content: JustifyContent::Center,
                align_items: AlignItems::Center,
                row_gap: Val::Px(14.0),
                ..default()
            },
            BackgroundColor(Color::srgba(0.0, 0.0, 0.0, 0.6)),
            GlobalZIndex(10),
        ))
        .with_children(|menu| {
            menu.spawn((MenuTitle, Text::new(""), TextFont::from_font_size(40.0)));
            for (index, item) in MenuItem::ALL.into_iter().enumerate() {
                menu.spawn((
                    MenuEntry(index),
                    Text::new(item.label()),
                    TextFont::from_font_size(28.0),
                ));
            }
            menu.spawn((
                MenuHint,
                Text::new(""),
                TextFont::from_font_size(18.0),
                TextColor(Color::srgb(0.75, 0.75, 0.75)),
            ));
        });

    commands.spawn((
        Hud,
        Text::new(""),
        TextFont::from_font_size(16.0),
        Node {
            position_type: PositionType::Absolute,
            left: Val::Px(12.0),
            top: Val::Px(10.0),
            ..default()
        },
    ));
}

fn update_menu(
    state: Res<PlayState>,
    mut root: Single<&mut Node, With<MenuRoot>>,
    mut title: Single<&mut Text, (With<MenuTitle>, Without<MenuEntry>, Without<MenuHint>)>,
    mut hint: Single<&mut Text, (With<MenuHint>, Without<MenuEntry>, Without<MenuTitle>)>,
    mut entries: Query<(&MenuEntry, &mut Node, &mut TextColor), Without<MenuRoot>>,
) {
    if !state.is_changed() {
        return;
    }
    let (title_text, hint_text, selected) = match *state {
        PlayState::Running => ("", "", None),
        PlayState::WaitingForController => ("Connect a controller", "", None),
        PlayState::Disconnected => (
            "Controller disconnected",
            "Reconnect it to continue. Input was cleared.",
            None,
        ),
        PlayState::Paused { selected } => (
            "Paused",
            "D-pad to choose · South to confirm · East or Menu to resume",
            Some(selected),
        ),
    };
    root.display = if *state == PlayState::Running {
        Display::None
    } else {
        Display::Flex
    };
    title.0 = title_text.to_owned();
    hint.0 = hint_text.to_owned();
    for (entry, mut node, mut color) in &mut entries {
        node.display = if selected.is_some() {
            Display::Flex
        } else {
            Display::None
        };
        color.0 = if selected == Some(entry.0) {
            Color::srgb(1.0, 0.8, 0.2)
        } else {
            Color::WHITE
        };
    }
}

fn update_hud(
    simulation: Res<EncounterSimulation>,
    discarded: Res<DiscardedTime>,
    mut hud: Single<&mut Text, With<Hud>>,
) {
    let snapshot = simulation.0.current();
    let speed = snapshot.marker().velocity.with_y(0.0).length();
    hud.0 = format!(
        "tick {}  speed {speed:.2} m/s  jumps {}  discarded {:.1} ms in {} frames",
        snapshot.tick().count(),
        snapshot.jump_presses(),
        discarded.total.as_secs_f64() * 1000.0,
        discarded.capped_frames,
    );
}
