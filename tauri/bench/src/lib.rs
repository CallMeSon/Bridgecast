//! Bridgecast Rust/Tauri performance prototype harness.
//!
//! All four targets mirror or copy the relevant Rust hot paths into this crate so production code
//! under `tauri/src-tauri/src/` stays untouched.

pub mod broadcast;
pub mod frames;
pub mod library;
pub mod stats;
pub mod thumbnails;

#[global_allocator]
static GLOBAL: stats::CountingAllocator = stats::CountingAllocator;
