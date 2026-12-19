"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, Download, Globe } from "lucide-react";
import { FaAndroid, FaWindows } from "react-icons/fa";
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
  onNextPage: () => void;
}

const downloadButtonBaseClass =
  "relative isolate flex h-[76px] min-w-0 items-center gap-3 rounded-[24px] border border-white/[0.08] bg-white/20 py-[15px] pl-[15px] pr-[23px] text-left text-white no-underline backdrop-blur-[20px] transition-[border-color,background-color,color] duration-[160ms] [font:inherit] [&>*]:relative [&>*]:z-[1] after:pointer-events-none after:absolute after:left-[59px] after:top-[15px] after:h-11 after:w-[186px] after:rounded-full after:bg-[image:radial-gradient(ellipse_at_18%_50%,rgba(255,126,41,0.36)_0,rgba(255,191,148,0.2)_32%,transparent_62%),radial-gradient(ellipse_at_80%_50%,rgba(35,217,250,0.36)_0,rgba(31,126,249,0.18)_38%,transparent_68%)] after:bg-white/20 after:opacity-0 after:blur-[20px] after:[-webkit-filter:blur(20px)] after:transition-opacity after:duration-[160ms] after:content-[''] motion-reduce:after:transition-none";

const downloadButtonEnabledClass = `${downloadButtonBaseClass} group/btn cursor-pointer hover:bg-white hover:text-black active:bg-white active:text-black hover:after:opacity-100 active:after:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-white`;

const downloadButtonDisabledClass = `${downloadButtonBaseClass} cursor-not-allowed opacity-[0.55]`;

const platformIconClass =
  "inline-flex h-11 w-11 flex-none items-center justify-center rounded-xl bg-white/[0.08] transition-colors duration-[160ms] group-hover/btn:bg-black/5 group-active/btn:bg-black/5";

const downloadCopyClass =
  "flex min-w-0 flex-1 flex-col items-start gap-[6px] pr-1";

const downloadCopyTitleClass =
  "max-w-full truncate text-sm font-medium leading-[18px] [font-family:PingFang_SC,var(--font-family)]";

const downloadCopySubtitleClass =
  "max-w-full truncate text-xs leading-3 tracking-[0.6px] text-white/60 transition-colors duration-[160ms] [font-family:PingFang_SC,var(--font-family)] group-hover/btn:text-[#8c8c8c] group-active/btn:text-[#8c8c8c]";

const downloadIconClass =
  "inline-flex h-5 w-5 flex-none items-center justify-center text-white/[0.85] opacity-70 transition-[color,opacity] duration-[160ms] group-hover/btn:text-[#737373] group-hover/btn:opacity-100 group-active/btn:text-[#737373] group-active/btn:opacity-100";

const downloadOptionClass =
  "group/opt flex items-center justify-between gap-3 rounded-xl px-3 py-[10px] text-white no-underline transition-[background-color,color] duration-[160ms] hover:bg-white hover:text-black focus-visible:bg-white focus-visible:text-black focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";

const downloadOptionTitleClass = "text-[13px] font-medium leading-[17px]";

const downloadOptionSubtitleClass =
  "text-[11px] leading-[14px] tracking-[0.4px] text-white/60 transition-colors duration-[160ms] group-hover/opt:text-[#8c8c8c] group-focus-visible/opt:text-[#8c8c8c]";

const downloadOptionBadgeClass =
  "flex-none rounded-full bg-white/[0.12] px-2 py-[3px] text-[10px] leading-[14px] tracking-[0.4px] transition-colors duration-[160ms] group-hover/opt:bg-black/[0.08] group-focus-visible/opt:bg-black/[0.08]";

export default function HeroScreen({ locale, schema, onNextPage }: HeroScreenProps) {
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

  const heroTitleClass =
    locale === "en"
      ? "text-[clamp(32px,3.8vw,54px)]"
      : "text-[clamp(32px,6.2vw,64px)] max-[760px]:text-[clamp(30px,9vw,40px)]";

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }}
      />

      <section
        className="relative isolate flex min-h-screen w-full min-w-0 max-w-[100vw] items-center justify-center overflow-hidden bg-[#05080a] text-white max-[760px]:min-h-dvh max-[760px]:flex-col [@media(max-height:740px)]:flex-col"
        data-lv-theme-force="dark"
      >
        <div className="absolute inset-0 h-full w-full overflow-hidden bg-[#05080a]" aria-hidden="true">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            className={`absolute inset-0 z-[1] block h-full w-full max-w-none object-cover object-center transition-opacity duration-[240ms] ease-[ease] motion-reduce:opacity-100 motion-reduce:transition-none ${
              videoReady ? "opacity-0" : "opacity-100"
            }`}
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
            className="absolute inset-0 z-0 block h-full w-full max-w-none object-cover object-center motion-reduce:hidden"
            src={assetPath("/assets/background.mp4")}
            autoPlay
            loop
            muted
            playsInline
            preload="auto"
            onLoadedData={() => setVideoReady(true)}
          />
          <span className="pointer-events-none absolute inset-0 z-[2] h-full w-full bg-black/50"></span>
        </div>

        <section
          className="relative left-[0.38px] z-[3] flex w-[min(100%,972px)] flex-col items-center px-6 py-12 text-center max-[760px]:w-full max-[760px]:px-[18px] max-[760px]:pb-10 max-[760px]:pt-16 [@media(min-width:1921px)_and_(min-height:1175px)]:scale-[min(0.0520833333vw,0.0851788756vh)]"
          aria-labelledby="desktop-download-title"
        >
          <div className="inline-flex items-center justify-center">
            <a
              className="inline-flex items-center text-inherit no-underline focus-visible:rounded-[4px] focus-visible:outline-2 focus-visible:outline-offset-[5px] focus-visible:outline-white"
              href="#"
              aria-label={content.homeLabel}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                className="block h-9 w-9 flex-none max-[760px]:h-6 max-[760px]:w-6"
                src={assetPath("/assets/logo.png")}
                width="36"
                height="36"
                alt={content.productName}
              />
            </a>
            <div
              className="ml-[15.75px] translate-y-[2px] whitespace-nowrap text-2xl font-normal leading-8 [font-family:FZYaShiHeiS,var(--font-family)] [font-synthesis:none] max-[760px]:ml-[10px] max-[760px]:text-lg max-[760px]:leading-6"
              id="desktop-download-title"
            >
              {content.productName}
            </div>
          </div>

          <h1
            className={`mt-3 whitespace-nowrap font-medium leading-[1.25] text-white [font-family:PingFang_SC,var(--font-family)] max-[760px]:mt-4 max-[760px]:max-w-full max-[760px]:whitespace-normal ${heroTitleClass}`}
          >
            {content.heroTitleImage ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                className="mx-auto block h-auto w-[clamp(320px,60vw,860px)] max-w-full"
                src={assetPath(content.heroTitleImage)}
                alt={content.heroTitle}
                width="1080"
                height="266"
                fetchPriority="high"
              />
            ) : (
              content.heroTitle
            )}
          </h1>
          <p className="mt-3 text-base font-normal leading-6 text-white/55 [font-family:PingFang_SC,var(--font-family)] max-[760px]:mt-[10px] max-[760px]:max-w-[520px] max-[760px]:text-sm max-[760px]:leading-[22px]">
            {content.subtitle}
          </p>

          <div
            className="mt-12 flex w-full flex-wrap justify-center gap-3 max-[760px]:mt-8 max-[760px]:w-[min(100%,400px)] max-[760px]:flex-col"
            role="group"
            aria-label={content.downloadsLabel}
          >
            <div ref={wrapRef} className="relative w-[300px] max-[760px]:w-full">
              <button
                ref={buttonRef}
                id="windows-button"
                className={`${downloadButtonEnabledClass} w-full`}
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
                <span className={platformIconClass}>
                  <FaWindows className="block size-6 shrink-0" aria-hidden="true" />
                </span>
                <span className={downloadCopyClass}>
                  <strong className={downloadCopyTitleClass}>{content.windows.title}</strong>
                  <small className={downloadCopySubtitleClass}>
                    {content.windows.subtitle}
                  </small>
                </span>
                <span className={downloadIconClass}>
                  <ChevronDown
                    className={`h-[15.8347px] w-[15px] shrink-0 transition-transform duration-[160ms] ${
                      menuOpen ? "rotate-180" : ""
                    }`}
                    aria-hidden="true"
                  />
                </span>
              </button>
              <div
                ref={menuRef}
                className={`absolute inset-x-0 z-[5] flex-col gap-1 rounded-[18px] border border-white/[0.12] bg-[rgba(18,22,27,0.94)] p-[6px] shadow-[0_18px_48px_rgba(0,0,0,0.45)] backdrop-blur-[20px] ${
                  menuOpen ? "flex" : "hidden"
                } ${
                  dropUp
                    ? "bottom-[calc(100%_+_8px)] top-auto mt-0"
                    : "top-full mt-2"
                }`}
                id="windows-menu"
                role="menu"
                aria-labelledby="windows-button"
                hidden={!menuOpen}
                onClick={handleMenuClick}
                onKeyDown={handleMenuKeyDown}
              >
                <a
                  className={`download-option ${downloadOptionClass}`}
                  role="menuitem"
                  href={assetPath(windowsInstaller)}
                  download={windowsInstallerName}
                >
                  <span className="flex min-w-0 flex-col gap-1 text-left">
                    <strong className={downloadOptionTitleClass}>{content.msi.title}</strong>
                    <small className={downloadOptionSubtitleClass}>
                      {content.msi.description}
                    </small>
                  </span>
                  <span className={downloadOptionBadgeClass}>{content.msi.badge}</span>
                </a>
                <a
                  className={`download-option ${downloadOptionClass}`}
                  role="menuitem"
                  href={assetPath(windowsPortable)}
                  download={windowsPortableName}
                >
                  <span className="flex min-w-0 flex-col gap-1 text-left">
                    <strong className={downloadOptionTitleClass}>
                      {content.portable.title}
                    </strong>
                    <small className={downloadOptionSubtitleClass}>
                      {content.portable.description}
                    </small>
                  </span>
                </a>
              </div>
            </div>

            <a
              className={`${downloadButtonEnabledClass} w-[300px] max-[760px]:w-full max-[760px]:flex-none`}
              href={assetPath(androidApk)}
              download={androidApkName}
            >
              <span className={platformIconClass}>
                <FaAndroid className="block size-6 shrink-0" aria-hidden="true" />
              </span>
              <span className={downloadCopyClass}>
                <strong className={downloadCopyTitleClass}>{content.android.title}</strong>
                <small className={downloadCopySubtitleClass}>
                  {content.android.subtitle}
                </small>
              </span>
              <span className={downloadIconClass}>
                <Download className="h-[15.8347px] w-[15px] shrink-0" aria-hidden="true" />
              </span>
            </a>

            <button
              className={`${downloadButtonDisabledClass} w-[300px] max-[760px]:w-full max-[760px]:flex-none`}
              type="button"
              disabled
            >
              <span className="inline-flex h-11 w-11 flex-none items-center justify-center rounded-xl bg-white/[0.08] transition-colors duration-[160ms]">
                <Globe className="block size-[22px] shrink-0" aria-hidden="true" />
              </span>
              <span className={downloadCopyClass}>
                <strong className={downloadCopyTitleClass}>{content.online.title}</strong>
                <small className="max-w-full truncate text-xs leading-3 tracking-[0.6px] text-white/60 [font-family:PingFang_SC,var(--font-family)]">
                  {content.online.subtitle}
                </small>
              </span>
              <span className="inline-flex h-5 w-5 flex-none items-center justify-center text-white/[0.85] opacity-70 transition-[color,opacity] duration-[160ms]">
                <Download className="h-[15.8347px] w-[15px] shrink-0" aria-hidden="true" />
              </span>
            </button>
          </div>

          <p className="mx-auto mt-7 max-w-[720px] text-[13px] leading-[22px] text-white/45">
            {content.seoCopy}
          </p>
        </section>

        <ScrollDownButton
          label={content.nextPageLabel}
          onNext={onNextPage}
          className="absolute bottom-[calc(92px_+_env(safe-area-inset-bottom))] left-1/2 z-[4] -translate-x-1/2"
        />

        <div className="absolute right-[calc(18px_+_env(safe-area-inset-right))] top-[calc(18px_+_env(safe-area-inset-top))] z-[6]">
          <a
            className="inline-flex h-8 cursor-pointer items-center gap-[6px] rounded-full border border-white/[0.14] bg-white/[0.12] px-[13px] text-xs text-white/90 no-underline backdrop-blur-[20px] transition-[background-color,color] duration-[160ms] hover:bg-white/20 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-white"
            href={assetPath(content.language.href)}
            lang={content.language.hrefLang}
            hrefLang={content.language.hrefLang}
            aria-label={content.language.label}
          >
            <Globe className="block h-[14px] w-[14px]" strokeWidth={1.6} aria-hidden="true" />
            <span>{content.language.text}</span>
          </a>
        </div>
      </section>

      <div
        className={`pointer-events-none fixed bottom-7 left-1/2 z-10 max-w-[calc(100vw_-_48px)] -translate-x-1/2 rounded-full border border-white/[0.14] bg-[rgba(24,28,34,0.86)] px-4 py-[9px] text-center text-xs text-white/[0.92] backdrop-blur-[12px] transition-[opacity,transform] duration-200 ease-[ease] ${
          toastVisible ? "translate-y-0 opacity-100" : "translate-y-4 opacity-0"
        }`}
        role="status"
        aria-live="polite"
      >
        {toast}
      </div>
    </>
  );
}
