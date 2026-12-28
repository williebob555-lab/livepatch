use crate::{Answer, Event, PROTOCOL, Reply, Request};
use std::collections::BTreeMap;
use std::any::TypeId;
use ts_rs::{Config, TS, TypeVisitor};

struct Collect<'a> {
    config: &'a Config,
    found: BTreeMap<String, String>,
    seen: Vec<TypeId>,
}

impl TypeVisitor for Collect<'_> {
    fn visit<T: TS + 'static + ?Sized>(&mut self) {
        if self.seen.contains(&TypeId::of::<T>()) {
            return;
        }
        self.seen.push(TypeId::of::<T>());
        if T::output_path().is_some() {
            let docs = T::docs().unwrap_or_default();
            self.found.insert(T::ident(self.config), format!("{docs}export {}\n", T::decl(self.config)));
        }
        T::visit_dependencies(self);
    }
}

/// The whole of `packages/protocol/src/generated.ts`.
pub fn generate() -> String {
    let config = Config::default();
    let mut types = Collect { config: &config, found: BTreeMap::new(), seen: Vec::new() };
    types.visit::<Request>();
    types.visit::<Reply>();
    types.visit::<Answer>();
    types.visit::<Event>();
    let mut out = String::from(
        "// Written by `cargo run -p lp-protocol --example typescript`. Do not edit.\n// The explanations are in crates/lp-protocol.\n\n",
    );
    out += &format!("export const PROTOCOL = {PROTOCOL};\n");
    for text in types.found.values() {
        out.push('\n');
        out += text;
    }
    out
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_typescript_is_up_to_date() {
        let there = include_str!("../../../packages/protocol/src/generated.ts");
        assert!(
            there == super::generate(),
            "run `cargo run -p lp-protocol --example typescript` and commit the result"
        );
    }
}
