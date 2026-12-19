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
      className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-[linear-gradient(180deg,#fbfcff_0%,#f3f5ff_100%)] px-5 pb-24 pt-14 text-neutral-900 sm:px-8"
    >
      <IntroBackdrop />
      <div className="relative z-10 flex w-full max-w-[820px] flex-col items-center text-center">
        <h2 className="text-[28px] font-medium leading-tight tracking-wide text-[#1d2129] sm:text-4xl lg:text-[40px]">
          {content.title}
        </h2>
        <p className="mt-3 text-sm leading-6 text-neutral-500 sm:text-[15px]">
          {content.subtitle}
        </p>
        <div className="mt-9 w-full rounded-2xl border border-white/90 bg-white/75 p-2 shadow-[0_28px_70px_-28px_rgba(79,70,229,0.32)] backdrop-blur sm:mt-11 sm:p-3">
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
