use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU16, Ordering};
use std::sync::{Mutex, RwLock};

use crate::history::History;
use crate::model::Peer;
use crate::util::Config;

pub struct AppState {
    pub self_id: String,
    pub nickname: RwLock<String>,
    pub http_port: AtomicU16,
    pub udp_port: u16,
    pub peers: Mutex<HashMap<String, Peer>>,
    pub client: reqwest::Client,
    pub data_dir: PathBuf,
    pub download_dir: RwLock<PathBuf>,
    pub started: AtomicBool,
    pub history: History,
}

impl AppState {
    pub fn new(config: Config, data_dir: PathBuf, download_dir: PathBuf, history: History) -> Self {
        let client = reqwest::Client::builder()
            .connect_timeout(std::time::Duration::from_secs(8))
            .build()
            .expect("build reqwest client");

        Self {
            self_id: config.self_id,
            nickname: RwLock::new(config.nickname),
            http_port: AtomicU16::new(crate::model::HTTP_PORT_BASE),
            udp_port: crate::model::UDP_PORT,
            peers: Mutex::new(HashMap::new()),
            client,
            data_dir,
            download_dir: RwLock::new(download_dir),
            started: AtomicBool::new(false),
            history,
        }
    }

    pub fn nickname(&self) -> String {
        self.nickname.read().unwrap().clone()
    }

    pub fn is_started(&self) -> bool {
        self.started.load(Ordering::SeqCst)
    }
}
