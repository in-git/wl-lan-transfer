import type { Metadata } from "next";
import { basePath, siteUrl } from "./site";
import type { Locale } from "./home-content";

const zhUrl = `${siteUrl}/`;
const enUrl = `${siteUrl}/en/`;
const ogImage = `${siteUrl}/assets/background-poster.webp`;

const alternateLanguages = {
  "zh-Hans": zhUrl,
  en: enUrl,
  "x-default": enUrl,
};

const icons: Metadata["icons"] = {
  icon: [
    { url: `${basePath}/assets/favicon.ico`, sizes: "any" },
    { url: `${basePath}/assets/icon-192.png`, type: "image/png", sizes: "192x192" },
  ],
  apple: [{ url: `${basePath}/assets/apple-touch-icon.png` }],
};

export const homeMetadata: Record<Locale, Metadata> = {
  zh: {
    title: "局域网传输工具 - 文龙文件传输，开源免费文件互传",
    description:
      "文龙文件传输是一款开源免费的局域网传输工具，同一 Wi-Fi 下自动发现设备，支持 Windows 与 Android 之间高速互传文件、图片、视频和消息，点对点直传不经过云端，无需注册登录。",
    keywords: "文龙文件传输",
    authors: [{ name: "文龙文件传输" }],
    applicationName: "文龙文件传输",
    robots: "index, follow, max-image-preview:large, max-snippet:-1",
    icons,
    alternates: {
      canonical: zhUrl,
      languages: alternateLanguages,
    },
    openGraph: {
      type: "website",
      siteName: "文龙文件传输",
      locale: "zh_CN",
      title: "局域网传输工具 - 文龙文件传输，开源免费文件互传",
      description:
        "开源免费的局域网传输工具，同一 Wi-Fi 下自动发现设备，Windows 与 Android 互传文件、图片、视频和消息，点对点直传不经过云端，无需注册登录。",
      url: zhUrl,
      images: [{ url: ogImage, width: 1280, height: 720 }],
    },
    twitter: {
      card: "summary_large_image",
      title: "局域网传输工具 - 文龙文件传输",
      description:
        "开源免费的局域网传输工具，Windows 与 Android 之间文件、图片、视频与消息点对点直传。",
      images: [ogImage],
    },
  },
  en: {
    title:
      "LAN File Transfer - Wenlong File Transfer, Free & Open Source File Sharing",
    description:
      "Wenlong File Transfer is a free, open-source LAN file transfer tool. It automatically discovers devices on the same Wi-Fi and transfers files, photos, videos and messages between Windows and Android. Peer-to-peer over your local network, no cloud, no sign-up.",
    keywords: "Wenlong File Transfer, LAN file transfer",
    authors: [{ name: "Wenlong File Transfer" }],
    applicationName: "Wenlong File Transfer",
    robots: "index, follow, max-image-preview:large, max-snippet:-1",
    icons,
    alternates: {
      canonical: enUrl,
      languages: alternateLanguages,
    },
    openGraph: {
      type: "website",
      siteName: "Wenlong File Transfer",
      locale: "en_US",
      title:
        "LAN File Transfer - Wenlong File Transfer, Free & Open Source File Sharing",
      description:
        "Free, open-source LAN file transfer: automatically discover devices on the same Wi-Fi and share files, photos, videos and messages between Windows and Android. Peer-to-peer, no cloud, no sign-up.",
      url: enUrl,
      images: [{ url: ogImage, width: 1280, height: 720 }],
    },
    twitter: {
      card: "summary_large_image",
      title: "LAN File Transfer - Wenlong File Transfer",
      description:
        "Free, open-source peer-to-peer file transfer between Windows and Android over your local network.",
      images: [ogImage],
    },
  },
};

export const softwareSchemas: Record<Locale, Record<string, unknown>> = {
  zh: {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "文龙文件传输",
    alternateName: "局域网传输工具",
    description:
      "开源免费的局域网传输工具，同一 Wi-Fi 下自动发现设备，支持 Windows 与 Android 之间互传文件、图片、视频和消息，点对点直传不经过云端。",
    applicationCategory: "UtilitiesApplication",
    operatingSystem: "Windows 10 及以上, Android 7.0 及以上",
    url: "https://github.com/in-git/wl-lan-transfer",
    codeRepository: "https://github.com/in-git/wl-lan-transfer",
    downloadUrl: "https://github.com/in-git/wl-lan-transfer",
    inLanguage: "zh-CN",
    isAccessibleForFree: true,
    offers: {
      "@type": "Offer",
      price: "0",
      priceCurrency: "CNY",
    },
    featureList: [
      "局域网内自动发现设备",
      "Windows 与 Android 互传文件",
      "图片、视频与消息点对点直传",
      "不经过云端，无需注册登录",
      "开源免费",
    ],
  },
  en: {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "Wenlong File Transfer",
    alternateName: "LAN Transfer Tool",
    description:
      "Free, open-source LAN file transfer tool that automatically discovers devices on the same Wi-Fi and transfers files, photos, videos and messages between Windows and Android. Peer-to-peer, no cloud, no sign-up.",
    applicationCategory: "UtilitiesApplication",
    operatingSystem: "Windows 10 or later, Android 7.0 or later",
    url: "https://github.com/in-git/wl-lan-transfer",
    codeRepository: "https://github.com/in-git/wl-lan-transfer",
    downloadUrl: "https://github.com/in-git/wl-lan-transfer",
    inLanguage: "en",
    isAccessibleForFree: true,
    offers: {
      "@type": "Offer",
      price: "0",
      priceCurrency: "CNY",
    },
    featureList: [
      "Automatic device discovery on the local network",
      "File transfer between Windows and Android",
      "Peer-to-peer transfer of photos, videos and messages",
      "No cloud relay, no sign-up required",
      "Free and open source",
    ],
  },
};

export const privacyMetadata: Metadata = {
  title: "隐私政策 - 文龙文件传输",
  description:
    "文龙文件传输隐私政策：局域网点对点传输，不要求账号，不上传聊天内容或文件到开发者服务器。",
  icons,
  alternates: {
    canonical: `${siteUrl}/privacy.html`,
  },
};
