"use client";

import { useCallback, useRef } from "react";
import { A11y, Keyboard, Mousewheel } from "swiper/modules";
import { Swiper, SwiperSlide } from "swiper/react";
import type { Swiper as SwiperInstance } from "swiper";
import "swiper/css";
import "swiper/css/a11y";
import VideoIntroView from "@/views/video-intro";
import { homeContent, type Locale } from "@/lib/home-content";
import HeroScreen from "./HeroScreen";

interface HomeViewProps {
  locale: Locale;
  schema: Record<string, unknown>;
}

export default function HomeView({ locale, schema }: HomeViewProps) {
  const content = homeContent[locale];
  const swiperRef = useRef<SwiperInstance | null>(null);

  const handleNextPage = useCallback(() => {
    swiperRef.current?.slideNext();
  }, []);

  return (
    <Swiper
      modules={[Mousewheel, Keyboard, A11y]}
      direction="vertical"
      slidesPerView={1}
      speed={600}
      mousewheel={{ forceToAxis: true, thresholdDelta: 12 }}
      keyboard={{ enabled: true }}
      a11y={{ enabled: true }}
      onSwiper={(swiper) => {
        swiperRef.current = swiper;
      }}
      className="h-dvh w-full"
    >
      <SwiperSlide className="h-full">
        <HeroScreen locale={locale} schema={schema} onNextPage={handleNextPage} />
      </SwiperSlide>
      <SwiperSlide className="h-full">
        <VideoIntroView
          content={content.intro}
          footer={content.footer}
          productName={content.productName}
        />
      </SwiperSlide>
    </Swiper>
  );
}
