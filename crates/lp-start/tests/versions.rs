use lp_start::{Part, TRIES, Version, Versions};
use std::fs;
use std::path::Path;

fn versions(name: &str) -> Versions {
    let root = std::env::temp_dir().join(format!("lp-start-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    let all = Versions { system: root.join("system"), data: root.join("data"), state: root.join("state") };
    put(&all.system.join("version"), "0.2.1\n");
    put(&all.state.join("patch.json"), "mine");
    all
}

fn put(path: &Path, text: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

fn add(all: &Versions, version: &str) {
    put(&all.data.join("versions").join(version).join("core"), "");
}

fn start(all: &Versions, part: Part) -> String {
    all.choose(part, None).unwrap().version.to_string()
}

#[test]
fn the_newest_is_started_by_number_and_not_by_letters() {
    let all = versions("newest");
    assert_eq!(start(&all, Part::Core), "0.2.1");
    for version in ["0.2.0", "0.2.9", "0.2.10", "0.3.0.part", "odd"] {
        add(&all, version);
    }
    fs::create_dir_all(all.data.join("versions/0.4.0")).unwrap();
    assert_eq!(start(&all, Part::Core), "0.2.10");
}

#[test]
fn a_newer_package_wins_over_what_came_by_itself() {
    let all = versions("package");
    add(&all, "0.2.2");
    put(&all.system.join("version"), "0.3.0");
    assert_eq!(all.choose(Part::Core, None).unwrap().folder, all.system);
}

#[test]
fn one_that_never_works_is_given_up_with_the_setup_as_before() {
    let all = versions("fails");
    add(&all, "0.2.2");
    for _ in 0..TRIES {
        assert_eq!(start(&all, Part::Core), "0.2.2");
        put(&all.state.join("patch.json"), "changed by 0.2.2");
    }
    assert_eq!(start(&all, Part::Core), "0.2.1");
    assert_eq!(fs::read_to_string(all.state.join("patch.json")).unwrap(), "mine");
    // For good, and the next one gets its chance.
    assert_eq!(start(&all, Part::Core), "0.2.1");
    add(&all, "0.2.3");
    assert_eq!(start(&all, Part::Core), "0.2.3");
}

#[test]
fn one_that_has_worked_is_kept() {
    let all = versions("works");
    add(&all, "0.2.2");
    put(&all.choose(Part::Core, None).unwrap().on_trial.unwrap(), "");
    for _ in 0..5 {
        assert_eq!(all.choose(Part::Core, None).unwrap().on_trial, None);
    }
    // Its window still has to show that it works.
    assert!(all.choose(Part::Window, None).unwrap().on_trial.is_some());
}

#[test]
fn a_window_fits_to_the_core_that_runs() {
    let all = versions("fits");
    add(&all, "0.2.2");
    let running = Version::read("0.2.1");
    assert_eq!(all.choose(Part::Window, running).unwrap().version.to_string(), "0.2.1");
}
