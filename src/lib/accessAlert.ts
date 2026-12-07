const ACCESS_ALERT_KEY = 'lanlink.accessAlert'

/** 收到远程访问请求时是否自动打开窗口、震动并置顶 */
export function isAccessAlertEnabled(): boolean {
  try {
    return localStorage.getItem(ACCESS_ALERT_KEY) !== 'off'
  } catch {
    return true
  }
}

export function setAccessAlertEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(ACCESS_ALERT_KEY, enabled ? 'on' : 'off')
  } catch {
    // 存储不可用时仅影响本次会话
  }
}
