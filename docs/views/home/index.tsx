"use client";

import DemoPlaceholderView from "@/views/demo-placeholder";
import { homeContent, type Locale } from "@/lib/home-content";
import HeroScreen from "./HeroScreen";

interface HomeViewProps {
  locale: Locale;
  schema: Record<string, unknown>;
}

export default function HomeView({ locale, schema }: HomeViewProps) {
  const content = homeContent[locale];

  return (
    <div className="h-dvh snap-y snap-mandatory overflow-y-auto scroll-smooth">
      <HeroScreen locale={locale} schema={schema} nextTargetId="demo-placeholder" />
      <DemoPlaceholderView title={content.demoPlaceholder.title} />
    </div>
  );
}
