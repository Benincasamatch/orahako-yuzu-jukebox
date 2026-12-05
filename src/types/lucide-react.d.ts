declare module 'lucide-react' {
  export interface LucideProps {
    className?: string;
    size?: string | number;
    strokeWidth?: string | number;
    absoluteStrokeWidth?: boolean;
    color?: string;
    fill?: string;
    'aria-hidden'?: boolean | 'true' | 'false';
  }
  export type LucideIcon = (props: LucideProps) => import('react').JSX.Element | null;

  export const Disc3: LucideIcon;
  export const ExternalLink: LucideIcon;
  export const Headphones: LucideIcon;
  export const ListMusic: LucideIcon;
  export const Music2: LucideIcon;
  export const Pause: LucideIcon;
  export const Play: LucideIcon;
  export const Plus: LucideIcon;
  export const Radio: LucideIcon;
  export const RefreshCw: LucideIcon;
  export const Search: LucideIcon;
  export const Settings2: LucideIcon;
  export const SkipForward: LucideIcon;
  export const Trash2: LucideIcon;
  export const Users: LucideIcon;
  export const Volume2: LucideIcon;
  export const VolumeX: LucideIcon;
}
