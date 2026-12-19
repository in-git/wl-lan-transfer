pub(crate) mod capture;
mod color;
pub(crate) mod finish;
mod hover;
pub(crate) mod hotkey;
pub(crate) mod overlay;
mod state;

pub use hotkey::spawn_screenshot_hotkey;
pub(crate) use overlay::{ensure_overlay, handle_overlay_closed};
pub(crate) use state::cleanup_stale_temp_files;
