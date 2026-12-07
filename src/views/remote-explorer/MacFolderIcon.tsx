/** macOS 风格的双色文件夹图标 */
export default function MacFolderIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      className="mac-folder-icon"
      width={size}
      height={size}
      viewBox="0 0 20 20"
      aria-hidden="true"
    >
      <path
        className="folder-back"
        d="M2.2 5.4c0-.9.7-1.6 1.6-1.6h3.5l1.5 1.7h7.4c.9 0 1.6.7 1.6 1.6v7.5c0 .9-.7 1.6-1.6 1.6H3.8c-.9 0-1.6-.7-1.6-1.6z"
      />
      <path
        className="folder-front"
        d="M2.2 8.1h15.6v6.5c0 .9-.7 1.6-1.6 1.6H3.8c-.9 0-1.6-.7-1.6-1.6z"
      />
    </svg>
  )
}
