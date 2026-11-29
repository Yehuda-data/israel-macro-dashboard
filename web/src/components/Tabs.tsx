export interface TabItem {
  id: string;
  title: string;
}

interface Props {
  tabs: TabItem[];
  active: string;
  onSelect: (id: string) => void;
}

export default function Tabs({ tabs, active, onSelect }: Props) {
  return (
    <nav className="tabs" role="tablist" aria-label="לשוניות">
      {tabs.map((t) => (
        <a
          key={t.id}
          href={`#${t.id}`}
          role="tab"
          aria-selected={t.id === active}
          className={`tab${t.id === active ? ' active' : ''}`}
          onClick={(e) => {
            e.preventDefault();
            onSelect(t.id);
          }}
        >
          {t.title}
        </a>
      ))}
    </nav>
  );
}
