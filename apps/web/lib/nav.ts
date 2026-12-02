import {
  Home,
  TrendingUp,
  Zap,
  Coins,
  MessageSquare,
  User,
  RefreshCw,
  Wallet,
  Info,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  key: string;
  path: string;
  label: string;
  icon: LucideIcon;
}

/** One ordered list, shared by the desktop top bar and the mobile tab bar, so
    a route can never appear in one and be missing from the other. */
export const NAV_ITEMS: NavItem[] = [
  { key: 'home', path: '/', label: 'Home', icon: Home },
  { key: 'markets', path: '/market', label: 'Markets', icon: TrendingUp },
  { key: 'exchange', path: '/exchange', label: 'Exchange', icon: RefreshCw },
  { key: 'futures', path: '/futures', label: 'Futures', icon: Zap },
  { key: 'staking', path: '/staking', label: 'Staking', icon: Coins },
  { key: 'wallet', path: '/wallet', label: 'Wallet', icon: Wallet },
  { key: 'support', path: '/support', label: 'Support', icon: MessageSquare },
  { key: 'profile', path: '/profile', label: 'Profile', icon: User },
  { key: 'about', path: '/about', label: 'About', icon: Info },
];
