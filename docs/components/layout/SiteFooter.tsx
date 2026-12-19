import { FaGithub } from "react-icons/fa";
import { SiBilibili } from "react-icons/si";
import { assetPath } from "@/lib/site";

interface SiteFooterProps {
  openSource: string;
  bilibili: string;
  privacy: string;
}

const footerLinkClass =
  "pointer-events-auto inline-flex items-center gap-[5px] text-inherit no-underline transition-colors duration-[160ms] hover:text-[#1d2129] focus-visible:rounded-[3px] focus-visible:text-[#1d2129] focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-[#1d2129]";

const footerIconClass = "block h-[14px] w-[14px] flex-none";

export default function SiteFooter({ openSource, bilibili, privacy }: SiteFooterProps) {
  return (
    <footer className="pointer-events-none absolute inset-x-0 bottom-0 z-[4] flex flex-wrap items-center justify-center gap-x-[14px] gap-y-[6px] bg-[linear-gradient(to_top,rgba(243,245,255,0.94),rgba(243,245,255,0))] px-6 pb-[calc(18px_+_env(safe-area-inset-bottom))] pt-10 text-xs leading-[18px] text-[rgba(29,33,41,0.5)]">
      <a
        className={footerLinkClass}
        href="https://beian.mps.gov.cn/#/query/webSearch?code=44011202003613"
        target="_blank"
        rel="noopener noreferrer"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          className="block h-4 w-auto flex-none"
          src={assetPath("/assets/beian-gongan.png")}
          alt=""
          width="15"
          height="16"
        />
        粤公网安备44011202003613号
      </a>
      <span className="h-[10px] w-px bg-[rgba(29,33,41,0.16)]" aria-hidden="true"></span>
      <a
        className={footerLinkClass}
        href="https://github.com/in-git/wl-lan-transfer"
        target="_blank"
        rel="noopener noreferrer"
      >
        <FaGithub className={footerIconClass} aria-hidden="true" />
        <span>{openSource}</span>
      </a>
      <span className="h-[10px] w-px bg-[rgba(29,33,41,0.16)]" aria-hidden="true"></span>
      <a
        className={footerLinkClass}
        href="https://space.bilibili.com/3706965849016893"
        target="_blank"
        rel="noopener noreferrer"
      >
        <SiBilibili className={footerIconClass} aria-hidden="true" />
        <span>{bilibili}</span>
      </a>
      <span className="h-[10px] w-px bg-[rgba(29,33,41,0.16)]" aria-hidden="true"></span>
      <a className={footerLinkClass} href={assetPath("/privacy.html")}>
        <span>{privacy}</span>
      </a>
    </footer>
  );
}
