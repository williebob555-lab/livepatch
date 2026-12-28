fn main() -> std::io::Result<()> {
    let to = concat!(env!("CARGO_MANIFEST_DIR"), "/../../packages/protocol/src/generated.ts");
    std::fs::write(to, lp_protocol::typescript::generate())
}
