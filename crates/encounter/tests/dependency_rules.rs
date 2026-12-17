//! Enforces ADR 0001's dependency rules by reading the workspace `Cargo.lock`.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;

/// One `[[package]]` entry: its name, version and the names of its dependencies.
struct LockedPackage {
    name: String,
    version: String,
    dependency_names: Vec<String>,
}

fn locked_packages() -> Vec<LockedPackage> {
    let lockfile_path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../Cargo.lock");
    let lockfile = fs::read_to_string(&lockfile_path)
        .unwrap_or_else(|error| panic!("reading {}: {error}", lockfile_path.display()));

    lockfile
        .split("[[package]]")
        .skip(1)
        .map(parse_package_block)
        .collect()
}

fn parse_package_block(block: &str) -> LockedPackage {
    let field = |key: &str| {
        block
            .lines()
            .find_map(|line| line.strip_prefix(&format!("{key} = \"")))
            .and_then(|rest| rest.strip_suffix('"'))
            .unwrap_or_default()
            .to_owned()
    };
    let dependency_names = block
        .split_once("dependencies = [")
        .map(|(_, rest)| rest.split_once(']').map_or(rest, |(list, _)| list))
        .unwrap_or_default()
        .lines()
        .filter_map(|line| line.trim().trim_end_matches(',').strip_prefix('"'))
        .filter_map(|entry| entry.strip_suffix('"'))
        // An entry is `name` or `name version` when several versions are locked.
        .filter_map(|entry| entry.split_whitespace().next())
        .map(str::to_owned)
        .collect();

    LockedPackage {
        name: field("name"),
        version: field("version"),
        dependency_names,
    }
}

#[test]
fn encounter_never_depends_on_bevy() {
    let packages = locked_packages();
    let dependencies_by_name: BTreeMap<&str, Vec<&str>> =
        packages.iter().fold(BTreeMap::new(), |mut map, package| {
            map.entry(package.name.as_str())
                .or_default()
                .extend(package.dependency_names.iter().map(String::as_str));
            map
        });

    let mut reachable: BTreeSet<&str> = BTreeSet::new();
    let mut pending = vec!["encounter"];
    while let Some(name) = pending.pop() {
        if reachable.insert(name) {
            pending.extend(dependencies_by_name.get(name).into_iter().flatten());
        }
    }

    assert!(
        reachable.contains("parry3d"),
        "dependency walk is broken: encounter should reach parry3d"
    );
    let bevy_crates: Vec<&str> = reachable
        .into_iter()
        .filter(|name| name.starts_with("bevy"))
        .collect();
    assert!(
        bevy_crates.is_empty(),
        "encounter must stay engine-free (ADR 0001) but reaches {bevy_crates:?}"
    );
}

#[test]
fn bevy_and_parry_share_one_glam() {
    let glam_versions: Vec<String> = locked_packages()
        .into_iter()
        .filter(|package| package.name == "glam")
        .map(|package| package.version)
        .collect();
    assert_eq!(
        glam_versions.len(),
        1,
        "expected one glam shared by bevy and parry3d, found {glam_versions:?}"
    );
}
