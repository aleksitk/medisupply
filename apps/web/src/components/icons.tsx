/** Simple 20px line icons (stroke = currentColor). */
const P = { fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
const Svg = ({ children }: { children: React.ReactNode }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden {...P}>
    {children}
  </svg>
);

export const Icons = {
  chat: () => (
    <Svg>
      <path d="M4 5h16v11H9l-5 4z" />
    </Svg>
  ),
  approve: () => (
    <Svg>
      <path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z" />
      <path d="M8.5 12l2.5 2.5 4.5-5" />
    </Svg>
  ),
  orders: () => (
    <Svg>
      <rect x="4" y="3" width="16" height="18" rx="2" />
      <path d="M8 8h8M8 12h8M8 16h5" />
    </Svg>
  ),
  delivery: () => (
    <Svg>
      <path d="M3 6h11v10H3zM14 10h4l3 3v3h-7" />
      <circle cx="7" cy="18" r="1.8" />
      <circle cx="17" cy="18" r="1.8" />
    </Svg>
  ),
  shelf: () => (
    <Svg>
      <path d="M4 4v16M20 4v16M4 9h16M4 15h16" />
      <rect x="7" y="5.5" width="4" height="3.5" />
      <rect x="13" y="11.5" width="4" height="3.5" />
    </Svg>
  ),
  audit: () => (
    <Svg>
      <path d="M10 13a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1" />
      <path d="M14 11a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1" />
    </Svg>
  ),
  collapse: () => (
    <Svg>
      <path d="M15 6l-6 6 6 6" />
    </Svg>
  ),
  expand: () => (
    <Svg>
      <path d="M9 6l6 6-6 6" />
    </Svg>
  ),
};
