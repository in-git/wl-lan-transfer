import adobeIllustrator from 'material-icon-theme/icons/adobe-illustrator.svg'
import adobePhotoshop from 'material-icon-theme/icons/adobe-photoshop.svg'
import android from 'material-icon-theme/icons/android.svg'
import audio from 'material-icon-theme/icons/audio.svg'
import c from 'material-icon-theme/icons/c.svg'
import console from 'material-icon-theme/icons/console.svg'
import cpp from 'material-icon-theme/icons/cpp.svg'
import css from 'material-icon-theme/icons/css.svg'
import dart from 'material-icon-theme/icons/dart.svg'
import database from 'material-icon-theme/icons/database.svg'
import disc from 'material-icon-theme/icons/disc.svg'
import docker from 'material-icon-theme/icons/docker.svg'
import document from 'material-icon-theme/icons/document.svg'
import exe from 'material-icon-theme/icons/exe.svg'
import figma from 'material-icon-theme/icons/figma.svg'
import file from 'material-icon-theme/icons/file.svg'
import font from 'material-icon-theme/icons/font.svg'
import git from 'material-icon-theme/icons/git.svg'
import go from 'material-icon-theme/icons/go.svg'
import html from 'material-icon-theme/icons/html.svg'
import image from 'material-icon-theme/icons/image.svg'
import java from 'material-icon-theme/icons/java.svg'
import javascript from 'material-icon-theme/icons/javascript.svg'
import json from 'material-icon-theme/icons/json.svg'
import kotlin from 'material-icon-theme/icons/kotlin.svg'
import license from 'material-icon-theme/icons/license.svg'
import lock from 'material-icon-theme/icons/lock.svg'
import log from 'material-icon-theme/icons/log.svg'
import lua from 'material-icon-theme/icons/lua.svg'
import markdown from 'material-icon-theme/icons/markdown.svg'
import nodejs from 'material-icon-theme/icons/nodejs.svg'
import pdf from 'material-icon-theme/icons/pdf.svg'
import php from 'material-icon-theme/icons/php.svg'
import powershell from 'material-icon-theme/icons/powershell.svg'
import powerpoint from 'material-icon-theme/icons/powerpoint.svg'
import python from 'material-icon-theme/icons/python.svg'
import react from 'material-icon-theme/icons/react.svg'
import reactTs from 'material-icon-theme/icons/react_ts.svg'
import readme from 'material-icon-theme/icons/readme.svg'
import ruby from 'material-icon-theme/icons/ruby.svg'
import rust from 'material-icon-theme/icons/rust.svg'
import sass from 'material-icon-theme/icons/sass.svg'
import swift from 'material-icon-theme/icons/swift.svg'
import svg from 'material-icon-theme/icons/svg.svg'
import table from 'material-icon-theme/icons/table.svg'
import typescript from 'material-icon-theme/icons/typescript.svg'
import video from 'material-icon-theme/icons/video.svg'
import vue from 'material-icon-theme/icons/vue.svg'
import word from 'material-icon-theme/icons/word.svg'
import xml from 'material-icon-theme/icons/xml.svg'
import yaml from 'material-icon-theme/icons/yaml.svg'
import zip from 'material-icon-theme/icons/zip.svg'

/**
 * 文件图标来自 material-icon-theme（MIT）
 * https://github.com/material-extensions/vscode-material-icon-theme
 */
const EXT_ICONS: Record<string, string> = {
  pdf,
  doc: word,
  docx: word,
  rtf: word,
  xls: table,
  xlsx: table,
  csv: table,
  ppt: powerpoint,
  pptx: powerpoint,
  txt: document,
  log,
  md: markdown,
  png: image,
  jpg: image,
  jpeg: image,
  gif: image,
  webp: image,
  bmp: image,
  heic: image,
  svg,
  mp4: video,
  mkv: video,
  mov: video,
  avi: video,
  webm: video,
  mp3: audio,
  wav: audio,
  flac: audio,
  aac: audio,
  m4a: audio,
  zip,
  rar: zip,
  '7z': zip,
  tar: zip,
  gz: zip,
  iso: disc,
  js: javascript,
  mjs: javascript,
  cjs: javascript,
  jsx: react,
  ts: typescript,
  tsx: reactTs,
  html,
  htm: html,
  css,
  scss: sass,
  sass,
  less: sass,
  json,
  py: python,
  rs: rust,
  go,
  java,
  kt: kotlin,
  swift,
  php,
  dart,
  sh: console,
  bash: console,
  zsh: console,
  bat: console,
  cmd: console,
  ps1: powershell,
  exe,
  dll: exe,
  apk: android,
  db: database,
  sqlite: database,
  psd: adobePhotoshop,
  ai: adobeIllustrator,
  fig: figma,
  ttf: font,
  otf: font,
  woff: font,
  woff2: font,
  yaml,
  yml: yaml,
  xml,
  c,
  h: c,
  cpp,
  cc: cpp,
  hpp: cpp,
  rb: ruby,
  lua,
  vue,
  lock,
}

const NAME_ICONS: Record<string, string> = {
  'package.json': nodejs,
  'package-lock.json': nodejs,
  'yarn.lock': lock,
  'pnpm-lock.yaml': lock,
  dockerfile: docker,
  'docker-compose.yml': docker,
  'docker-compose.yaml': docker,
  '.gitignore': git,
  '.gitattributes': git,
}

export default function MaterialFileIcon({
  fileName,
  size = 44,
}: {
  fileName?: string | null
  size?: number
}) {
  const name = (fileName ?? '').toLowerCase()
  const ext = name.includes('.') ? name.split('.').pop() ?? '' : ''
  let icon = NAME_ICONS[name] ?? EXT_ICONS[ext] ?? file
  if (!NAME_ICONS[name] && name.startsWith('readme')) icon = readme
  else if (!NAME_ICONS[name] && name.startsWith('license')) icon = license
  return (
    <img
      className="material-file-icon"
      src={icon}
      width={size}
      height={size}
      alt=""
      draggable={false}
      loading="lazy"
    />
  )
}
