use std::collections::{HashMap, HashSet};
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
    pub upload_cancels: Mutex<HashSet<String>>,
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
            upload_cancels: Mutex::new(HashSet::new()),
        }
    }

    pub fn mark_upload_cancelled(&self, id: &str) {
        self.upload_cancels.lock().unwrap().insert(id.to_string());
    }

    pub fn is_upload_cancelled(&self, id: &str) -> bool {
        self.upload_cancels.lock().unwrap().contains(id)
    }

    pub fn clear_upload_cancel(&self, id: &str) {
        self.upload_cancels.lock().unwrap().remove(id);
    }

    pub fn nickname(&self) -> String {
        self.nickname.read().unwrap().clone()
    }

    pub fn is_started(&self) -> bool {
        self.started.load(Ordering::SeqCst)
    }
}
