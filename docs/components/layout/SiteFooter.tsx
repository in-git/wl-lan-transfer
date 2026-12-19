import { FaGithub } from "react-icons/fa";
import { SiBilibili } from "react-icons/si";
import { assetPath } from "@/lib/site";

interface SiteFooterProps {
  openSource: string;
  bilibili: string;
  privacy: string;
}

export default function SiteFooter({ openSource, bilibili, privacy }: SiteFooterProps) {
  return (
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
        <span>{openSource}</span>
      </a>
      <span className="footer-divider" aria-hidden="true"></span>
      <a
        className="footer-link"
        href="https://space.bilibili.com/3706965849016893"
        target="_blank"
        rel="noopener noreferrer"
      >
        <SiBilibili className="footer-icon" aria-hidden="true" />
        <span>{bilibili}</span>
      </a>
      <span className="footer-divider" aria-hidden="true"></span>
      <a className="footer-link" href={assetPath("/privacy.html")}>
        <span>{privacy}</span>
      </a>
    </footer>
  );
}
