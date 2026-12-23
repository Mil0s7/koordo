// Ikona przy nazwie widoku w bocznym pasku i w nagłówku.
const PATHS: Record<string, string> = {
  general: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
  ideas: 'M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.3 1 2.3h6c0-1 .4-1.8 1-2.3A7 7 0 0 0 12 2z',
  build: 'M3 6l2 2 3-3M3 17l2 2 3-3M12 6h9M12 18h9',
  decisions: 'M12 21v-7M12 14L5 7M12 14l7-7M5 12V7h5M14 7h5v5',
  github: 'M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18zM12 11a1 1 0 1 0 0 2 1 1 0 1 0 0-2z',
};

export const ChannelIcon = ({ name }: { name: string }) => (
  <svg className="channel-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={PATHS[name]} />
  </svg>
);
