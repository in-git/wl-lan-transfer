// Windows 下始终以 GUI 子系统编译。右键菜单由 Explorer 直接拉起本程序，
// 若使用控制台子系统就会附带一个黑色 cmd 窗口；GUI 子系统不会产生该窗口。
#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

fn main() {
    lanlink_lib::run()
}
