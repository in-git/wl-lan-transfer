import { assetPath } from "@/lib/site";

export default function PrivacyPage() {
  return (
    <main>
      <a className="back" href={assetPath("/")}>
        ← 返回首页
      </a>
      <h1>隐私政策</h1>
      <p className="meta">
        生效日期：2026 年 12 月 11 日 · 适用于 Windows 桌面端与 Android 客户端
      </p>

      <p>
        本政策说明「文龙文件传输」（以下简称“本应用”）如何处理你的信息。本应用由个人开发者运营，联系方式见文末。
      </p>

      <h2>1. 我们处理哪些信息</h2>
      <p>
        本应用不要求注册账号，不收集手机号、邮箱或实名信息，也不会将你的聊天内容或文件上传到开发者服务器。
      </p>
      <p>为完成局域网发现与传输，本应用会在本机处理以下信息：</p>
      <ul>
        <li>
          设备与连接信息：设备名称、昵称、局域网 IP 地址、端口、设备标识，以及设备在线状态。
        </li>
        <li>
          你主动发送或接收的内容：文本消息、图片、视频、文件，以及消息记录、备注、收藏和信任关系。
        </li>
        <li>应用设置：接收目录、语言、开机自启、更新检查等偏好。</li>
      </ul>
      <p>
        上述信息仅保存在本机。只有当你选择某台设备并发送或共享时，相关数据才会通过局域网传输给该设备。
      </p>

      <h2>2. 我们如何使用这些信息</h2>
      <ul>
        <li>在同一局域网内发现设备、建立连接并显示在线状态。</li>
        <li>在你选择的设备之间传输消息、图片、视频和文件。</li>
        <li>保存聊天记录、备注、收藏、信任关系和你的应用设置，供你下次打开时继续使用。</li>
        <li>提供托盘、通知、开机自启和版本更新等本地功能。</li>
      </ul>

      <h2>3. 共享与披露</h2>
      <p>
        本应用不向开发者服务器、云端服务或第三方出售、出租或共享你的聊天内容与文件。数据只会在以下情况传输：你主动选择的目标设备；或法律法规明确要求时。
      </p>

      <h2>4. 存储与保留</h2>
      <p>
        桌面端数据默认保存在本机应用数据目录，接收的文件默认保存在系统「下载」目录下的「文龙文件传输」文件夹。聊天记录、备注和设置保存在本地数据库或本地文件中。
      </p>
      <p>
        你可以在设置中修改接收目录、导出或删除本地数据。卸载 Microsoft Store
        版本时，Windows
        会删除该应用包内的本地数据；免安装版卸载不会自动删除你手动保存到下载目录的文件。
      </p>

      <h2>5. 网络与权限</h2>
      <ul>
        <li>
          <strong>局域网</strong>：使用 UDP 发现和 HTTP
          传输，在同一局域网内的设备之间通信，不经过互联网中转。
        </li>
        <li>
          <strong>文件</strong>：仅访问你主动选择、发送或接收的文件与目录。
        </li>
        <li>
          <strong>开机自启</strong>：可选功能，可在应用设置或 Windows“启动”设置中开启或关闭。
        </li>
        <li>
          <strong>通知与托盘</strong>：用于传输状态和消息提醒，可在系统设置中关闭。
        </li>
      </ul>
      <p>
        首次启动时 Windows
        防火墙可能询问是否允许局域网访问；如果拒绝，应用将无法发现设备或传输文件。
      </p>

      <h2>6. 安全</h2>
      <p>
        本应用采用点对点直连，不经过云端中转。请仅在可信的局域网中使用，不要在不可信网络传输敏感文件。
      </p>

      <h2>7. 第三方服务</h2>
      <p>
        通过 Microsoft Store 安装时，Microsoft
        可能按照其隐私声明处理商店账户、下载、崩溃等数据，这部分数据不由本应用控制。通过
        GitHub Issues 反馈问题时，GitHub 按其隐私政策处理你提交的内容。
      </p>

      <h2>8. 儿童</h2>
      <p>本应用不面向 13 岁以下儿童，也不会有意收集儿童个人信息。</p>

      <h2>9. 政策变更</h2>
      <p>本政策更新后会在本页面发布，并更新页面顶部的生效日期。</p>

      <h2>10. 联系我们</h2>
      <p>
        隐私问题或数据相关请求，请通过{" "}
        <a
          href="https://github.com/in-git/wl-lan-transfer/issues"
          target="_blank"
          rel="noopener noreferrer"
        >
          GitHub Issues
        </a>{" "}
        联系。
      </p>

      <hr />

      <section lang="en">
        <h2>English Summary</h2>
        <p>
          Wenlong File Transfer is a peer-to-peer LAN file transfer app. It does
          not require an account and does not upload your messages or files to
          the developer&apos;s servers. Device names, nicknames, LAN addresses,
          messages, files and settings are processed locally and are only sent
          to devices you choose on the same local network. Received files are
          saved under Downloads/文龙文件传输 by default. The Microsoft Store
          version is updated by Microsoft Store; the portable version can
          receive updates from other devices on the LAN. Microsoft Store and
          GitHub may process data under their own privacy statements. Contact:{" "}
          <a href="https://github.com/in-git/wl-lan-transfer/issues">
            GitHub Issues
          </a>
          .
        </p>
      </section>

      <footer>文龙文件传输 · 本页同时用于 Microsoft Store 隐私政策链接</footer>
    </main>
  );
}
