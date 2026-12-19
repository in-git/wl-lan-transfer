export default function IntroBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      <div className="absolute -left-16 top-10 size-64 rounded-full bg-blue-200/35 blur-3xl" />
      <div className="absolute right-[-4%] top-[8%] size-72 rounded-full bg-violet-200/40 blur-3xl" />
      <div className="absolute bottom-[-18%] left-[30%] size-80 rounded-full bg-indigo-100/50 blur-3xl" />
      <div className="absolute left-[14%] top-[22%] size-3 rounded-full bg-blue-300/50" />
      <div className="absolute right-[16%] top-[18%] size-4 rounded-full bg-indigo-300/45" />
      <div className="absolute left-[9%] top-[36%] size-24 rotate-45 rounded-[28px] bg-linear-to-br from-indigo-200/50 to-blue-100/20 blur-[1px]" />
      <div className="absolute bottom-[18%] right-[10%] size-32 rotate-45 rounded-[36px] bg-linear-to-br from-blue-100/70 to-indigo-200/30 blur-[1px]" />
      <div className="absolute bottom-[12%] left-[22%] size-20 rounded-full border border-indigo-200/50" />
      <div className="absolute right-[20%] top-[30%] size-14 rotate-12 rounded-2xl border border-blue-200/60" />
      <div className="absolute left-[35%] top-[8%] size-10 rounded-xl border border-violet-200/50" />
    </div>
  );
}
