export type Locale = "zh" | "en";

export interface HomeContent {
  productName: string;
  heroTitle: string;
  heroTitleImage?: string;
  subtitle: string;
  downloadsLabel: string;
  homeLabel: string;
  windows: {
    title: string;
    subtitle: string;
  };
  msi: {
    title: string;
    description: string;
    badge: string;
  };
  portable: {
    title: string;
    description: string;
  };
  android: {
    title: string;
    subtitle: string;
  };
  online: {
    title: string;
    subtitle: string;
  };
  nextPageLabel: string;
  intro: {
    title: string;
    subtitle: string;
    playLabel: string;
    pauseLabel: string;
  };
  seoCopy: string;
  language: {
    href: string;
    hrefLang: string;
    label: string;
    text: string;
  };
  footer: {
    openSource: string;
    bilibili: string;
    privacy: string;
  };
  downloadToast: (option: string) => string;
}

export const homeContent: Record<Locale, HomeContent> = {
  zh: {
    productName: "文龙文件传输",
    heroTitle: "传文件，如此简单",
    heroTitleImage: "/assets/hero-title.png",
    subtitle:
      "手机PC多端互传，无需注册登录免费无广，开源安全，局域网自动发现设备",
    downloadsLabel: "下载客户端",
    homeLabel: "返回首页",
    windows: {
      title: "下载 Windows 版",
      subtitle: "Windows 10 及以上版本",
    },
    msi: {
      title: "MSI 安装版",
      description: "标准安装流程，自动创建快捷方式",
      badge: "推荐",
    },
    portable: {
      title: "免安装版（exe）",
      description: "解压即用，无需安装",
    },
    android: {
      title: "下载 Android 版",
      subtitle: "Android 7.0 及以上版本",
    },
    online: {
      title: "在线传文件",
      subtitle: "暂未开放",
    },
    nextPageLabel: "下一页",
    intro: {
      title: "快速、稳定、安全的传输体验",
      subtitle: "手机电脑多端互传，局域网自动发现设备",
      playLabel: "播放介绍视频",
      pauseLabel: "暂停视频",
    },
    seoCopy:
      "文龙文件传输是一款开源免费的局域网传输工具：同一 Wi-Fi 下自动发现设备，Windows 与 Android 互传文件、图片、视频和消息；点对点直传不经过云端，无需注册登录。",
    language: {
      href: "/en/",
      hrefLang: "en",
      label: "Switch to English",
      text: "English",
    },
    footer: {
      openSource: "开源地址",
      bilibili: "B站",
      privacy: "隐私政策",
    },
    downloadToast: (option) => `开始下载：${option}`,
  },
  en: {
    productName: "Wenlong File Transfer",
    heroTitle: "Send files as fast as copy and paste",
    subtitle:
      "Share between phone and PC with no sign-up, no ads, fully open source and secure. Devices are discovered automatically on your LAN.",
    downloadsLabel: "Download clients",
    homeLabel: "Back to home",
    windows: {
      title: "Download for Windows",
      subtitle: "Windows 10 or later",
    },
    msi: {
      title: "MSI installer",
      description: "Standard setup with shortcuts",
      badge: "Recommended",
    },
    portable: {
      title: "Portable (exe)",
      description: "No installation required",
    },
    android: {
      title: "Download for Android",
      subtitle: "Android 7.0 or later",
    },
    online: {
      title: "Transfer Online",
      subtitle: "Not available yet",
    },
    nextPageLabel: "Next page",
    intro: {
      title: "Fast, stable, secure transfers",
      subtitle: "Share files between phone and PC with automatic LAN discovery",
      playLabel: "Play intro video",
      pauseLabel: "Pause video",
    },
    seoCopy:
      "Wenlong File Transfer is a free, open-source LAN file transfer tool. It automatically discovers devices on the same Wi-Fi and transfers files, photos, videos and messages between Windows and Android — peer-to-peer over your local network, with no cloud relay, no sign-up and no ads.",
    language: {
      href: "/",
      hrefLang: "zh-Hans",
      label: "切换到中文",
      text: "中文",
    },
    footer: {
      openSource: "Open Source",
      bilibili: "Bilibili",
      privacy: "Privacy Policy",
    },
    downloadToast: (option) => `Downloading: ${option}`,
  },
};
