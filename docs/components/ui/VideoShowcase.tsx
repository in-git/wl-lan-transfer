"use client";

import { useRef, useState } from "react";
import { Pause, Play } from "lucide-react";

interface VideoShowcaseProps {
  src: string;
  poster: string;
  title: string;
  playLabel: string;
  pauseLabel: string;
  className?: string;
}

export default function VideoShowcase({
  src,
  poster,
  title,
  playLabel,
  pauseLabel,
  className,
}: VideoShowcaseProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);

  const togglePlayback = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      void video.play().catch(() => {});
    } else {
      video.pause();
    }
  };

  return (
    <div
      className={`relative aspect-video w-full overflow-hidden rounded-2xl bg-neutral-950 ${className ?? ""}`}
    >
      <video
        ref={videoRef}
        className="h-full w-full object-cover"
        src={src}
        poster={poster}
        playsInline
        preload="metadata"
        aria-label={title}
        onClick={togglePlayback}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
      />
      <button
        type="button"
        onClick={togglePlayback}
        aria-label={playing ? pauseLabel : playLabel}
        className={
          playing
            ? "absolute bottom-4 right-4 inline-flex size-11 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md transition hover:bg-black/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            : "group absolute inset-0 flex items-center justify-center bg-neutral-950/25 transition hover:bg-neutral-950/35 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-white"
        }
      >
        {playing ? (
          <Pause className="size-5" fill="currentColor" aria-hidden="true" />
        ) : (
          <span className="inline-flex size-16 items-center justify-center rounded-full bg-white text-neutral-900 shadow-[0_12px_32px_rgba(15,23,42,0.28)] transition-transform duration-200 group-hover:scale-105">
            <Play
              className="size-7 translate-x-0.5"
              fill="currentColor"
              aria-hidden="true"
            />
          </span>
        )}
      </button>
    </div>
  );
}
