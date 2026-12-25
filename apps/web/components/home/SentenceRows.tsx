/** Whole sentences, each on its hairline, under a small heading. */
export function SentenceRows({ title, items }: Readonly<{ title: string; items: readonly string[] }>) {
  return (
    <div>
      <h3 className="m-0 pb-3 font-display text-title-lg font-semibold text-fg-title">{title}</h3>
      <ul className="m-0 list-none border-b border-border-default p-0">
        {items.map((item) => (
          <li key={item} className="text-pretty border-t border-border-default py-4 text-body-md text-fg">
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}
