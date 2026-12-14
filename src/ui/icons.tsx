// One-colour line icons on a 20 px grid.
const PATHS = {
  overview: 'M3 3h6v8H3zM11 3h6v5h-6zM11 11h6v6h-6zM3 14h6v3H3z',
  scanner: 'M3 6V3h3M14 3h3v3M17 14v3h-3M6 17H3v-3M3 10h14',
  discover: 'M8.5 3a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11ZM12.5 12.5 17 17M6 9.5l2-2 1.5 1.5L12 6.5',
  builder: 'M3 5h8M15 5h2M3 10h2M9 10h8M3 15h7M14 15h3M13 3v4M7 8v4M12 13v4',
  basket: 'M3 7h14l-1.5 10h-11zM7 7l2-4M13 7l-2-4',
  orders: 'M3 4h2M8 4h9M3 10h2M8 10h9M3 16h2M8 16h9',
  journal: 'M5 3h11v14H5zM3 6h4M3 10h4M3 14h4M10 7h3M10 11h3',
  watchlist: 'm10 3 2.1 4.6 5 .6-3.7 3.4 1 4.9-4.4-2.5-4.4 2.5 1-4.9L2.9 8.2l5-.6z',
  calculator: 'M4 3h12v14H4zM7 6h6v2H7zM7 11h1M12 11h1M7 14h1M12 14h1',
  exploration: 'M10 3a7 7 0 1 1 0 14 7 7 0 0 1 0-14ZM10 1v4M10 15v4M1 10h4M15 10h4M10 9.5v1',
  ore: 'm6 4 6-1 5 5-1 7-7 2-6-5zM6 4l4 5 7-1M10 9l-1 8M3 12l7-3',
  gas: 'M5 13a3 3 0 0 1 .5-6 4.5 4.5 0 0 1 8.6 1A3 3 0 0 1 15 14M4 17h8M8 14h7',
  operations: 'M4 3h12v14H4zM7 3v2h6V3M7 9l1.5 1.5L11 8M7 14h6M13 9h1',
  settings: 'M10 7a3 3 0 1 1 0 6 3 3 0 0 1 0-6ZM10 2v3M10 15v3M2 10h3M15 10h3M4.3 4.3l2.1 2.1M13.6 13.6l2.1 2.1M15.7 4.3l-2.1 2.1M6.4 13.6l-2.1 2.1',
  more: 'M4 10h.01M10 10h.01M16 10h.01',
};
export type IconName = keyof typeof PATHS;

export const NavIcon = ({ name }: { name: IconName }) => (
  <svg className={`nav-icon icon-${name}`} viewBox="0 0 20 20" aria-hidden="true"><path d={PATHS[name]} /></svg>
);
