export function Radar({ collecting }: { collecting: boolean }) {
  return (
    <div className="radar-stage" data-collecting={collecting} aria-hidden="true">
      <div className="radar-halo" />
      <div className="radar-orbit radar-orbit-outer" />
      <div className="radar-orbit radar-orbit-inner" />
      <div className="radar">
        <div className="radar-grid" />
        <div className="radar-sweep" />
        <span className="radar-ring radar-ring-one" />
        <span className="radar-ring radar-ring-two" />
        <span className="radar-ring radar-ring-three" />
        <span className="radar-center" />
        {[
          [29, 34],
          [70, 38],
          [65, 69],
          [40, 76],
          [79, 60],
          [43, 23],
        ].map(([x, y], i) => (
          <span
            className="radar-dot"
            key={x}
            style={{ left: `${x}%`, top: `${y}%`, animationDelay: `${-i * 1.2}s` }}
          />
        ))}
      </div>
    </div>
  );
}
