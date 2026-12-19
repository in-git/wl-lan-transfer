import SiteFooter from "@/components/layout/SiteFooter";
import VideoShowcase from "@/components/ui/VideoShowcase";
import type { HomeContent } from "@/lib/home-content";
import { assetPath, introPoster, introVideo } from "@/lib/site";
import IntroBackdrop from "./IntroBackdrop";

interface VideoIntroViewProps {
  content: HomeContent["intro"];
  footer: HomeContent["footer"];
  productName: string;
}

export default function VideoIntroView({
  content,
  footer,
  productName,
}: VideoIntroViewProps) {
  return (
    <section
      id="video-intro"
      className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-[linear-gradient(180deg,#fbfcff_0%,#f3f5ff_100%)] px-4 pb-24 pt-10 text-neutral-900 sm:px-8 sm:pt-12"
    >
      <IntroBackdrop />
      <div className="relative z-10 flex w-full flex-col items-center text-center">
        <h2 className="text-balance text-[clamp(30px,3.6vw,56px)] font-bold leading-[1.15] tracking-wide text-[#1d2129]">
          {content.title}
        </h2>
        <p className="mt-3 text-balance text-[clamp(14px,1.2vw,18px)] leading-7 text-neutral-500 sm:mt-4">
          {content.subtitle}
        </p>
        <div className="mt-8 w-[min(92vw,1280px,calc((100dvh_-_320px)*16/9))] rounded-3xl border border-white/90 bg-white/80 p-2 shadow-[0_40px_120px_-40px_rgba(79,70,229,0.5)] backdrop-blur sm:mt-10 sm:p-3">
          <VideoShowcase
            src={assetPath(introVideo)}
            poster={assetPath(introPoster)}
            title={`${productName} ${content.title}`}
            playLabel={content.playLabel}
            pauseLabel={content.pauseLabel}
          />
        </div>
      </div>
      <SiteFooter {...footer} />
    </section>
  );
}
