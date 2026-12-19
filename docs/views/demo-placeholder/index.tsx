interface DemoPlaceholderViewProps {
  title: string;
}

export default function DemoPlaceholderView({ title }: DemoPlaceholderViewProps) {
  return (
    <section
      id="demo-placeholder"
      className="flex min-h-dvh snap-start snap-always items-center justify-center bg-white px-6"
    >
      <h2 className="text-center text-2xl font-medium tracking-wide text-neutral-900 sm:text-3xl">
        {title}
      </h2>
    </section>
  );
}
