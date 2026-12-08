use std::fs::File;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::Path;

use crate::t;

const LOCAL_SIG: u32 = 0x0403_4b50;
const CENTRAL_SIG: u32 = 0x0201_4b50;
const EOCD_SIG: u32 = 0x0605_4b50;
const FLAG_UTF8: u16 = 0x0800;
const DOS_DATE_1980: u16 = 0x0021;

struct CentralEntry {
    name: String,
    crc: u32,
    size: u32,
    offset: u32,
}

/// 仅存储、不压缩的 ZIP 写入器，避免引入额外依赖
pub struct StoreZip {
    file: File,
    entries: Vec<CentralEntry>,
}

impl StoreZip {
    pub fn create(path: &Path) -> Result<Self, String> {
        let file = File::create(path).map_err(|err| t!("backend.zip.createZipFailed", err = err))?;
        Ok(Self {
            file,
            entries: Vec::new(),
        })
    }

    pub fn add_file(&mut self, name: &str, source: &Path) -> Result<(), String> {
        let mut zip_name = normalize_name(name);
        if zip_name.is_empty() {
            zip_name = "file".to_string();
        }
        zip_name = self.unique_name(zip_name);

        let mut input =
            File::open(source).map_err(|err| t!("backend.zip.readZipSourceFailed", err = err))?;
        let size = input
            .metadata()
            .map_err(|err| t!("backend.zip.readFileInfoFailed", err = err))?
            .len();
        if size > u32::MAX as u64 {
            return Err(t!("backend.zip.zipFileTooLarge"));
        }

        let mut crc = 0xFFFF_FFFFu32;
        let mut buffer = [0u8; 64 * 1024];
        loop {
            let read = input
                .read(&mut buffer)
                .map_err(|err| t!("backend.zip.readZipSourceChunkFailed", err = err))?;
            if read == 0 {
                break;
            }
            crc = crc32_update(crc, &buffer[..read]);
        }
        let crc = !crc;

        let offset = self
            .file
            .stream_position()
            .map_err(|err| t!("backend.zip.writeZipFailed", err = err))?;
        if offset > u32::MAX as u64 {
            return Err(t!("backend.zip.zipTooLarge"));
        }

        write_local_header(&mut self.file, &zip_name, crc, size as u32)?;
        input
            .seek(SeekFrom::Start(0))
            .map_err(|err| t!("backend.zip.readZipSourceFailed", err = err))?;
        std::io::copy(&mut input, &mut self.file)
            .map_err(|err| t!("backend.zip.writeZipEntryFailed", err = err))?;

        self.entries.push(CentralEntry {
            name: zip_name,
            crc,
            size: size as u32,
            offset: offset as u32,
        });
        Ok(())
    }

    pub fn finish(mut self) -> Result<(), String> {
        let central_offset = self
            .file
            .stream_position()
            .map_err(|err| t!("backend.zip.writeZipFailed", err = err))?;
        for entry in &self.entries {
            write_central_header(&mut self.file, entry)?;
        }
        let central_end = self
            .file
            .stream_position()
            .map_err(|err| t!("backend.zip.writeZipFailed", err = err))?;
        let central_size = central_end - central_offset;
        if self.entries.len() > u16::MAX as usize
            || central_size > u32::MAX as u64
            || central_offset > u32::MAX as u64
        {
            return Err(t!("backend.zip.zipTooLarge"));
        }
        write_eocd(
            &mut self.file,
            self.entries.len() as u16,
            central_size as u32,
            central_offset as u32,
        )?;
        self.file
            .flush()
            .map_err(|err| t!("backend.zip.saveZipFailed", err = err))?;
        Ok(())
    }

    fn unique_name(&self, name: String) -> String {
        if !self.entries.iter().any(|entry| entry.name == name) {
            return name;
        }
        let (stem, ext) = match name.rfind('.') {
            Some(index) if index > 0 => (&name[..index], &name[index..]),
            _ => (name.as_str(), ""),
        };
        for index in 2..10_000 {
            let candidate = format!("{stem} ({index}){ext}");
            if !self.entries.iter().any(|entry| entry.name == candidate) {
                return candidate;
            }
        }
        name
    }
}

fn normalize_name(name: &str) -> String {
    name.replace('\\', "/")
        .split('/')
        .filter(|part| !part.is_empty() && *part != "." && *part != "..")
        .collect::<Vec<_>>()
        .join("/")
}

fn crc32_update(mut crc: u32, data: &[u8]) -> u32 {
    for &byte in data {
        crc ^= byte as u32;
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xEDB8_8320 & mask);
        }
    }
    crc
}

fn write_local_header(
    file: &mut File,
    name: &str,
    crc: u32,
    size: u32,
) -> Result<(), String> {
    let name_bytes = name.as_bytes();
    let mut header = Vec::with_capacity(30 + name_bytes.len());
    header.extend_from_slice(&LOCAL_SIG.to_le_bytes());
    header.extend_from_slice(&20u16.to_le_bytes());
    header.extend_from_slice(&FLAG_UTF8.to_le_bytes());
    header.extend_from_slice(&0u16.to_le_bytes());
    header.extend_from_slice(&0u16.to_le_bytes());
    header.extend_from_slice(&DOS_DATE_1980.to_le_bytes());
    header.extend_from_slice(&crc.to_le_bytes());
    header.extend_from_slice(&size.to_le_bytes());
    header.extend_from_slice(&size.to_le_bytes());
    header.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
    header.extend_from_slice(&0u16.to_le_bytes());
    header.extend_from_slice(name_bytes);
    file.write_all(&header)
        .map_err(|err| t!("backend.zip.writeZipEntryFailed", err = err))
}

fn write_central_header(file: &mut File, entry: &CentralEntry) -> Result<(), String> {
    let name_bytes = entry.name.as_bytes();
    let mut header = Vec::with_capacity(46 + name_bytes.len());
    header.extend_from_slice(&CENTRAL_SIG.to_le_bytes());
    header.extend_from_slice(&20u16.to_le_bytes());
    header.extend_from_slice(&20u16.to_le_bytes());
    header.extend_from_slice(&FLAG_UTF8.to_le_bytes());
    header.extend_from_slice(&0u16.to_le_bytes());
    header.extend_from_slice(&0u16.to_le_bytes());
    header.extend_from_slice(&DOS_DATE_1980.to_le_bytes());
    header.extend_from_slice(&entry.crc.to_le_bytes());
    header.extend_from_slice(&entry.size.to_le_bytes());
    header.extend_from_slice(&entry.size.to_le_bytes());
    header.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
    header.extend_from_slice(&0u16.to_le_bytes());
    header.extend_from_slice(&0u16.to_le_bytes());
    header.extend_from_slice(&0u16.to_le_bytes());
    header.extend_from_slice(&0u16.to_le_bytes());
    header.extend_from_slice(&0u32.to_le_bytes());
    header.extend_from_slice(&entry.offset.to_le_bytes());
    header.extend_from_slice(name_bytes);
    file.write_all(&header)
        .map_err(|err| t!("backend.zip.writeZipEntryFailed", err = err))
}

fn write_eocd(
    file: &mut File,
    count: u16,
    central_size: u32,
    central_offset: u32,
) -> Result<(), String> {
    let mut header = Vec::with_capacity(22);
    header.extend_from_slice(&EOCD_SIG.to_le_bytes());
    header.extend_from_slice(&0u16.to_le_bytes());
    header.extend_from_slice(&0u16.to_le_bytes());
    header.extend_from_slice(&count.to_le_bytes());
    header.extend_from_slice(&count.to_le_bytes());
    header.extend_from_slice(&central_size.to_le_bytes());
    header.extend_from_slice(&central_offset.to_le_bytes());
    header.extend_from_slice(&0u16.to_le_bytes());
    file.write_all(&header)
        .map_err(|err| t!("backend.zip.writeZipEntryFailed", err = err))
}
