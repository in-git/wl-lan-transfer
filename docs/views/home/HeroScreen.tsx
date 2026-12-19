"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, Download, Globe } from "lucide-react";
import { FaAndroid, FaGithub, FaWindows } from "react-icons/fa";
import { SiBilibili } from "react-icons/si";
import ScrollDownButton from "@/components/ui/ScrollDownButton";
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

interface HeroScreenProps {
  locale: Locale;
  schema: Record<string, unknown>;
  nextTargetId: string;
}

export default function HeroScreen({ locale, schema, nextTargetId }: HeroScreenProps) {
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

      <section className="page snap-start snap-always" data-lv-theme-force="dark">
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
                  <FaWindows aria-hidden="true" />
                </span>
                <span className="download-copy">
                  <strong>{content.windows.title}</strong>
                  <small>{content.windows.subtitle}</small>
                </span>
                <span className="download-icon download-chevron">
                  <ChevronDown aria-hidden="true" />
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
                <FaAndroid aria-hidden="true" />
              </span>
              <span className="download-copy">
                <strong>{content.android.title}</strong>
                <small>{content.android.subtitle}</small>
              </span>
              <span className="download-icon">
                <Download aria-hidden="true" />
              </span>
            </a>

            <button className="download-button" type="button" disabled>
              <span className="platform-icon platform-icon-online">
                <Globe aria-hidden="true" />
              </span>
              <span className="download-copy">
                <strong>{content.online.title}</strong>
                <small>{content.online.subtitle}</small>
              </span>
              <span className="download-icon">
                <Download aria-hidden="true" />
              </span>
            </button>
          </div>

          <p className="seo-copy">{content.seoCopy}</p>
        </section>

        <ScrollDownButton
          targetId={nextTargetId}
          label={content.nextPageLabel}
          className="absolute bottom-[calc(92px+env(safe-area-inset-bottom))] left-1/2 z-[4] -translate-x-1/2"
        />

        <div className="lang-switcher">
          <a
            className="lang-button"
            href={assetPath(content.language.href)}
            lang={content.language.hrefLang}
            hrefLang={content.language.hrefLang}
            aria-label={content.language.label}
          >
            <Globe className="lang-globe" strokeWidth={1.6} aria-hidden="true" />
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
            <FaGithub className="footer-icon" aria-hidden="true" />
            <span>{content.footer.openSource}</span>
          </a>
          <span className="footer-divider" aria-hidden="true"></span>
          <a
            className="footer-link"
            href="https://space.bilibili.com/3706965849016893"
            target="_blank"
            rel="noopener noreferrer"
          >
            <SiBilibili className="footer-icon" aria-hidden="true" />
            <span>{content.footer.bilibili}</span>
          </a>
          <span className="footer-divider" aria-hidden="true"></span>
          <a className="footer-link" href={assetPath("/privacy.html")}>
            <span>{content.footer.privacy}</span>
          </a>
        </footer>
      </section>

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
