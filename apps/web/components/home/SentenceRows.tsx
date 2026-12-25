const ROW = {
  md: "text-pretty border-t border-border-default py-4 text-body-md text-fg",
  lg: "text-pretty border-t border-border-default py-5 text-title-lg leading-snug text-fg",
} as const;

/** Whole sentences, each on its hairline, under a small heading when they have one. */
export function SentenceRows({
  title,
  items,
  size = "md",
}: Readonly<{ title?: string; items: readonly string[]; size?: keyof typeof ROW }>) {
  return (
    <div>
      {title ? <h3 className="m-0 pb-3 font-display text-title-lg font-semibold text-fg-title">{title}</h3> : null}
      <ul className="m-0 list-none border-b border-border-default p-0">
        {items.map((item) => (
          <li key={item} className={ROW[size]}>
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}
