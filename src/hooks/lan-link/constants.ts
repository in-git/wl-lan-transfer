/** 聊天历史分页大小 */
export const PAGE_SIZE = 30
/** 距窗口底部小于该距离视为输入框（composer）拖放区域 */
export const COMPOSER_DROP_ZONE = 280
/** 远程访问申请等待对方授权的时限 */
export const ACCESS_REQUEST_TIMEOUT = 30_000
/** 一次发送/拖入超过该文件数（>5）时进入批量模式，聊天页只显示一张批次卡片 */
export const BATCH_SEND_DIALOG_THRESHOLD = 5
/** PC 端拖入输入框超过该文件数（>50）时立即弹出全屏进度模态框，不等元信息扫描完成 */
export const DROP_BATCH_PREVIEW_THRESHOLD = 50
/** 展开后的文件数超过该值时走后端持有路径的 bulk 建批通道，与后端 BULK_BATCH_THRESHOLD 一致 */
export const BULK_BATCH_THRESHOLD = 2000
