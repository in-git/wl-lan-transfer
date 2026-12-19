export default function IntroBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      <div className="absolute -left-16 top-10 size-64 animate-[intro-float-a_18s_ease-in-out_infinite] rounded-full bg-blue-200/35 blur-3xl motion-reduce:animate-none" />
      <div className="absolute right-[-4%] top-[8%] size-72 animate-[intro-float-b_22s_ease-in-out_infinite] rounded-full bg-violet-200/40 blur-3xl motion-reduce:animate-none" />
      <div className="absolute bottom-[-18%] left-[30%] size-80 animate-[intro-float-c_26s_ease-in-out_infinite] rounded-full bg-indigo-100/50 blur-3xl motion-reduce:animate-none" />
      <div className="absolute left-[14%] top-[22%] size-3 animate-[intro-pulse_6s_ease-in-out_infinite] rounded-full bg-blue-300/50 motion-reduce:animate-none" />
      <div className="absolute right-[16%] top-[18%] size-4 animate-[intro-pulse_8s_ease-in-out_infinite] [animation-delay:-2s] rounded-full bg-indigo-300/45 motion-reduce:animate-none" />
      <div className="absolute left-[9%] top-[36%] size-24 rotate-45 animate-[intro-float-rotate_16s_ease-in-out_infinite] rounded-[28px] bg-linear-to-br from-indigo-200/50 to-blue-100/20 blur-[1px] motion-reduce:animate-none" />
      <div className="absolute bottom-[18%] right-[10%] size-32 rotate-45 animate-[intro-float-rotate_20s_ease-in-out_infinite] [animation-delay:-6s] rounded-[36px] bg-linear-to-br from-blue-100/70 to-indigo-200/30 blur-[1px] motion-reduce:animate-none" />
      <div className="absolute bottom-[12%] left-[22%] size-20 animate-[intro-drift_14s_ease-in-out_infinite] rounded-full border border-indigo-200/50 motion-reduce:animate-none" />
      <div className="absolute right-[20%] top-[30%] size-14 rotate-12 animate-[intro-float-rotate_12s_ease-in-out_infinite] [animation-delay:-3s] rounded-2xl border border-blue-200/60 motion-reduce:animate-none" />
      <div className="absolute left-[35%] top-[8%] size-10 animate-[intro-drift_18s_ease-in-out_infinite] [animation-delay:-7s] rounded-xl border border-violet-200/50 motion-reduce:animate-none" />
    </div>
  );
}
