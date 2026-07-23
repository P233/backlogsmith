interface ReviewListProps {
  empty: string;
  items: string[];
}

export function ReviewList({ empty, items }: ReviewListProps) {
  return items.length > 0
    ? <ul>{items.map((item, index) => <li key={`${index}:${item}`}>{item}</li>)}</ul>
    : <p>{empty}</p>;
}
