import type { IconType } from 'react-icons'
import {
  FaCode,
  FaCss3Alt,
  FaFile,
  FaFileArchive,
  FaFileAudio,
  FaFileExcel,
  FaFileImage,
  FaFilePdf,
  FaFilePowerpoint,
  FaFileVideo,
  FaFileWord,
  FaHtml5,
  FaJs,
  FaMarkdown,
  FaPhp,
  FaPython,
  FaReact,
  FaRegFileAlt,
  FaRust,
  FaTerminal,
} from 'react-icons/fa'
import { SiFlutter, SiGoland, SiKotlin, SiSwift, SiTypescript } from 'react-icons/si'

const ICONS: Record<string, { icon: IconType; color: string }> = {
  pdf: { icon: FaFilePdf, color: '#e34f4f' },
  doc: { icon: FaFileWord, color: '#2b579a' },
  docx: { icon: FaFileWord, color: '#2b579a' },
  xls: { icon: FaFileExcel, color: '#217346' },
  xlsx: { icon: FaFileExcel, color: '#217346' },
  ppt: { icon: FaFilePowerpoint, color: '#b7472a' },
  pptx: { icon: FaFilePowerpoint, color: '#b7472a' },
  txt: { icon: FaRegFileAlt, color: '#6e6e73' },
  md: { icon: FaMarkdown, color: '#4b5563' },
  csv: { icon: FaFileExcel, color: '#217346' },
  png: { icon: FaFileImage, color: '#34c759' },
  jpg: { icon: FaFileImage, color: '#34c759' },
  jpeg: { icon: FaFileImage, color: '#34c759' },
  gif: { icon: FaFileImage, color: '#34c759' },
  webp: { icon: FaFileImage, color: '#34c759' },
  bmp: { icon: FaFileImage, color: '#34c759' },
  svg: { icon: FaFileImage, color: '#34c759' },
  heic: { icon: FaFileImage, color: '#34c759' },
  mp4: { icon: FaFileVideo, color: '#af52de' },
  mkv: { icon: FaFileVideo, color: '#af52de' },
  mov: { icon: FaFileVideo, color: '#af52de' },
  avi: { icon: FaFileVideo, color: '#af52de' },
  webm: { icon: FaFileVideo, color: '#af52de' },
  mp3: { icon: FaFileAudio, color: '#ff9500' },
  wav: { icon: FaFileAudio, color: '#ff9500' },
  flac: { icon: FaFileAudio, color: '#ff9500' },
  aac: { icon: FaFileAudio, color: '#ff9500' },
  m4a: { icon: FaFileAudio, color: '#ff9500' },
  zip: { icon: FaFileArchive, color: '#ff9500' },
  rar: { icon: FaFileArchive, color: '#ff9500' },
  '7z': { icon: FaFileArchive, color: '#ff9500' },
  tar: { icon: FaFileArchive, color: '#ff9500' },
  gz: { icon: FaFileArchive, color: '#ff9500' },
  iso: { icon: FaFileArchive, color: '#ff9500' },
  js: { icon: FaJs, color: '#f7df1e' },
  jsx: { icon: FaReact, color: '#61dafb' },
  ts: { icon: SiTypescript, color: '#3178c6' },
  tsx: { icon: FaReact, color: '#61dafb' },
  html: { icon: FaHtml5, color: '#e34f26' },
  htm: { icon: FaHtml5, color: '#e34f26' },
  css: { icon: FaCss3Alt, color: '#1572b6' },
  scss: { icon: FaCss3Alt, color: '#cd6799' },
  json: { icon: FaCode, color: '#6e6e73' },
  py: { icon: FaPython, color: '#3776ab' },
  rs: { icon: FaRust, color: '#dea584' },
  go: { icon: SiGoland, color: '#00add8' },
  java: { icon: FaCode, color: '#e76f00' },
  kt: { icon: SiKotlin, color: '#a97bff' },
  swift: { icon: SiSwift, color: '#f05138' },
  php: { icon: FaPhp, color: '#777bb4' },
  dart: { icon: SiFlutter, color: '#0175c2' },
  sh: { icon: FaTerminal, color: '#4eaa25' },
  bat: { icon: FaTerminal, color: '#6e6e73' },
  exe: { icon: FaTerminal, color: '#6e6e73' },
}

const FALLBACK = { icon: FaFile, color: '#8e8e93' }

export function resolveFileIcon(fileName?: string | null) {
  const ext = (fileName?.split('.').pop() ?? '').toLowerCase()
  return ICONS[ext] ?? FALLBACK
}

export default function FileTypeIcon({
  fileName,
  size = 22,
}: {
  fileName?: string | null
  size?: number
}) {
  const { icon: Icon, color } = resolveFileIcon(fileName)
  return <Icon size={size} style={{ color }} aria-hidden="true" />
}
