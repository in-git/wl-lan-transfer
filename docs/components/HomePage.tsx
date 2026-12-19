"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { homeContent, type Locale } from "@/lib/home-content";
import {
  androidApk,
  androidApkName,
  assetPath,
  windowsInstaller,
  windowsInstallerName,
  windowsPortable,
  windowsPortableName,
} from "@/lib/site";

interface HomePageProps {
  locale: Locale;
  schema: Record<string, unknown>;
}

function WindowsIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M3 3h8.5v8.5H3V3zm9.5 0H21v8.5h-8.5V3zM3 12.5h8.5V21H3v-8.5zm9.5 0H21V21h-8.5v-8.5z" />
    </svg>
  );
}

function AndroidIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M17.6 9.48l1.84-3.18c.16-.31.04-.69-.26-.85-.29-.15-.65-.06-.83.22l-1.88 3.24c-1.33-.62-2.83-.96-4.43-.96s-3.1.34-4.43.96L5.73 5.67c-.19-.29-.58-.38-.87-.2-.28.18-.37.54-.22.83L6.4 9.48C3.3 11.25 1.28 14.44 1 18h22c-.28-3.56-2.3-6.75-5.4-8.52zM7 15.25c-.69 0-1.25-.56-1.25-1.25s.56-1.25 1.25-1.25 1.25.56 1.25 1.25-.56 1.25-1.25 1.25zm10 0c-.69 0-1.25-.56-1.25-1.25s.56-1.25 1.25-1.25 1.25.56 1.25 1.25-.56 1.25-1.25 1.25z" />
    </svg>
  );
}

function ChevronIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M4 6.5 8 10.5l4-4"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function DownloadIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M8 2.5v7.5m0 0-2.8-2.8M8 10l2.8-2.8M3 13h10"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function GlobeIcon() {
  return (
    <svg
      className="lang-globe"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18" />
      <path d="M12 3a14.5 14.5 0 0 1 0 18 14.5 14.5 0 0 1 0-18Z" />
    </svg>
  );
}

function GitHubIcon() {
  return (
    <svg
      className="footer-icon"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
    </svg>
  );
}

function BilibiliIcon() {
  return (
    <svg
      className="footer-icon"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M17.813 4.653h.854c1.51.054 2.769.578 3.773 1.574 1.004.995 1.524 2.249 1.56 3.76v7.36c-.036 1.51-.556 2.769-1.56 3.773s-2.262 1.524-3.773 1.56H5.333c-1.51-.036-2.769-.556-3.773-1.56S.036 18.858 0 17.347v-7.36c.036-1.511.556-2.765 1.56-3.76 1.004-.996 2.262-1.52 3.773-1.574h.774l-1.174-1.12a1.234 1.234 0 0 1-.373-.906c0-.356.124-.658.373-.907l.027-.027c.267-.249.573-.373.92-.373.347 0 .653.124.92.373L9.653 4.44c.071.071.134.142.187.213h4.267a.836.836 0 0 1 .16-.213l2.853-2.747c.267-.249.573-.373.92-.373.347 0 .662.151.929.4.267.249.391.551.391.907 0 .355-.124.657-.373.906zM5.333 7.24c-.746.018-1.373.276-1.88.773-.506.498-.769 1.13-.786 1.894v7.52c.017.764.28 1.395.786 1.893.507.498 1.134.756 1.88.773h13.334c.746-.017 1.373-.275 1.88-.773.506-.498.769-1.129.786-1.893v-7.52c-.017-.765-.28-1.396-.786-1.894-.507-.497-1.134-.755-1.88-.773zM8 11.107c.373 0 .684.124.933.373.25.249.383.569.4.96v1.173c-.017.391-.15.711-.4.96-.249.25-.56.374-.933.374s-.684-.125-.933-.374c-.25-.249-.383-.569-.4-.96V12.44c0-.373.129-.689.386-.947.258-.257.574-.386.947-.386zm8 0c.373 0 .684.124.933.373.25.249.383.569.4.96v1.173c-.017.391-.15.711-.4.96-.249.25-.56.374-.933.374s-.684-.125-.933-.374c-.25-.249-.383-.569-.4-.96V12.44c.017-.391.15-.711.4-.96.249-.249.56-.373.933-.373z" />
    </svg>
  );
}

export default function HomePage({ locale, schema }: HomePageProps) {
  const content = homeContent[locale];
  const [menuOpen, setMenuOpen] = useState(false);
  const [dropUp, setDropUp] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [toast, setToast] = useState("");
  const [toastVisible, setToastVisible] = useState(false);

  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const closeMenu = useCallback((restoreFocus = false) => {
    setMenuOpen(false);
    if (restoreFocus) buttonRef.current?.focus();
  }, []);

  const focusOption = useCallback((index: number) => {
    const items =
      menuRef.current?.querySelectorAll<HTMLAnchorElement>(".download-option");
    if (!items?.length) return;
    const normalized = (index + items.length) % items.length;
    items[normalized].focus();
  }, []);

  const showToast = useCallback((message: string) => {
    setToast(message);
    setToastVisible(true);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastVisible(false), 2600);
  }, []);

  useLayoutEffect(() => {
    if (!menuOpen || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    setDropUp(rect.bottom > window.innerHeight - 12);
  }, [menuOpen]);

  useEffect(() => {
    const video = videoRef.current;
    if (video && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      setVideoReady(true);
    }
  }, []);

  useEffect(() => {
    if (!menuOpen) return;

    const handleDocumentClick = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) closeMenu();
    };
    const handleDocumentKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeMenu(true);
      }
    };

    document.addEventListener("click", handleDocumentClick);
    document.addEventListener("keydown", handleDocumentKeyDown);
    return () => {
      document.removeEventListener("click", handleDocumentClick);
      document.removeEventListener("keydown", handleDocumentKeyDown);
    };
  }, [menuOpen, closeMenu]);

  useEffect(() => {
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, []);

  const handleButtonKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    setMenuOpen(true);
    requestAnimationFrame(() => focusOption(0));
  };

  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLAnchorElement>(".download-option") ??
        [],
    );
    const index = items.indexOf(document.activeElement as HTMLAnchorElement);

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const offset = event.key === "ArrowDown" ? 1 : -1;
      focusOption(index + offset);
    }
    if (event.key === "Escape") {
      event.preventDefault();
      closeMenu(true);
    }
  };

  const handleMenuClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = (event.target as HTMLElement).closest(".download-option");
    if (!target) return;
    const optionName = target.querySelector("strong")?.textContent;
    if (optionName) showToast(content.downloadToast(optionName));
    closeMenu();
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }}
      />

      <main className="page" data-lv-theme-force="dark">
        <div className="media" aria-hidden="true">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            className={`poster${videoReady ? " poster-hidden" : ""}`}
            src={assetPath("/assets/background-poster.webp")}
            width="1280"
            height="720"
            alt={
              locale === "zh"
                ? "文龙文件传输界面背景"
                : "Wenlong File Transfer interface background"
            }
            fetchPriority="high"
          />
          <video
            ref={videoRef}
            className="video"
            src={assetPath("/assets/background.mp4")}
            autoPlay
            loop
            muted
            playsInline
            preload="auto"
            onLoadedData={() => setVideoReady(true)}
          />
          <span className="media-scrim"></span>
        </div>

        <section className="content" aria-labelledby="desktop-download-title">
          <div className="identity-row">
            <a className="logo-link" href="#" aria-label={content.homeLabel}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                className="brand-logo brand-logo-cn"
                src={assetPath("/assets/logo.png")}
                width="36"
                height="36"
                alt={content.productName}
              />
            </a>
            <span className="brand-divider" aria-hidden="true"></span>
            <div className="product-name" id="desktop-download-title">
              {content.productName}
            </div>
          </div>

          <h1 className="hero-title">{content.heroTitle}</h1>
          <p className="subtitle">{content.subtitle}</p>

          <div className="downloads" role="group" aria-label={content.downloadsLabel}>
            <div
              ref={wrapRef}
              className={`download-wrap${menuOpen ? " open" : ""}${dropUp ? " drop-up" : ""}`}
            >
              <button
                ref={buttonRef}
                id="windows-button"
                className="download-button"
                type="button"
                aria-haspopup="true"
                aria-expanded={menuOpen}
                aria-controls="windows-menu"
                onClick={(event) => {
                  event.stopPropagation();
                  setMenuOpen((open) => !open);
                }}
                onKeyDown={handleButtonKeyDown}
              >
                <span className="platform-icon platform-icon-windows">
                  <WindowsIcon />
                </span>
                <span className="download-copy">
                  <strong>{content.windows.title}</strong>
                  <small>{content.windows.subtitle}</small>
                </span>
                <span className="download-icon download-chevron">
                  <ChevronIcon />
                </span>
              </button>
              <div
                ref={menuRef}
                className="download-menu"
                id="windows-menu"
                role="menu"
                aria-labelledby="windows-button"
                hidden={!menuOpen}
                onClick={handleMenuClick}
                onKeyDown={handleMenuKeyDown}
              >
                <a
                  className="download-option"
                  role="menuitem"
                  href={assetPath(windowsInstaller)}
                  download={windowsInstallerName}
                >
                  <span className="download-option-copy">
                    <strong>{content.msi.title}</strong>
                    <small>{content.msi.description}</small>
                  </span>
                  <span className="download-option-badge">{content.msi.badge}</span>
                </a>
                <a
                  className="download-option"
                  role="menuitem"
                  href={assetPath(windowsPortable)}
                  download={windowsPortableName}
                >
                  <span className="download-option-copy">
                    <strong>{content.portable.title}</strong>
                    <small>{content.portable.description}</small>
                  </span>
                </a>
              </div>
            </div>

            <a
              className="download-button"
              href={assetPath(androidApk)}
              download={androidApkName}
            >
              <span className="platform-icon platform-icon-android">
                <AndroidIcon />
              </span>
              <span className="download-copy">
                <strong>{content.android.title}</strong>
                <small>{content.android.subtitle}</small>
              </span>
              <span className="download-icon">
                <DownloadIcon />
              </span>
            </a>

            <button className="download-button" type="button" disabled>
              <span className="platform-icon platform-icon-online">
                <GlobeIcon />
              </span>
              <span className="download-copy">
                <strong>{content.online.title}</strong>
                <small>{content.online.subtitle}</small>
              </span>
              <span className="download-icon">
                <DownloadIcon />
              </span>
            </button>
          </div>

          <p className="seo-copy">{content.seoCopy}</p>
        </section>
      </main>

      <div className="lang-switcher">
        <a
          className="lang-button"
          href={assetPath(content.language.href)}
          lang={content.language.hrefLang}
          hrefLang={content.language.hrefLang}
          aria-label={content.language.label}
        >
          <GlobeIcon />
          <span>{content.language.text}</span>
        </a>
      </div>

      <footer className="site-footer">
        <a
          className="footer-link"
          href="https://beian.mps.gov.cn/#/query/webSearch?code=44011202003613"
          target="_blank"
          rel="noopener noreferrer"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            className="footer-icon footer-icon-badge"
            src={assetPath("/assets/beian-gongan.png")}
            alt=""
            width="15"
            height="16"
          />
          粤公网安备44011202003613号
        </a>
        <span className="footer-divider" aria-hidden="true"></span>
        <a
          className="footer-link"
          href="https://github.com/in-git/wl-lan-transfer"
          target="_blank"
          rel="noopener noreferrer"
        >
          <GitHubIcon />
          <span>{content.footer.openSource}</span>
        </a>
        <span className="footer-divider" aria-hidden="true"></span>
        <a
          className="footer-link"
          href="https://space.bilibili.com/3706965849016893"
          target="_blank"
          rel="noopener noreferrer"
        >
          <BilibiliIcon />
          <span>{content.footer.bilibili}</span>
        </a>
        <span className="footer-divider" aria-hidden="true"></span>
        <a className="footer-link" href={assetPath("/privacy.html")}>
          <span>{content.footer.privacy}</span>
        </a>
      </footer>

      <div
        className={`toast${toastVisible ? " show" : ""}`}
        role="status"
        aria-live="polite"
      >
        {toast}
      </div>
    </>
  );
}
