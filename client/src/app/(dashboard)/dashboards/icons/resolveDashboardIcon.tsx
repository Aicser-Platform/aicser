'use client';

import React from 'react';
import {
  ArrowLeftRight,
  BookOpen,
  Bug,
  Building2,
  Cable,
  Calendar,
  CalendarClock,
  CalendarDays,
  Car,
  ChartArea,
  ChartBar,
  ChartCandlestick,
  ChartLine,
  ChartPie,
  ChartScatter,
  CircleCheck,
  CircleX,
  ClipboardList,
  Clock,
  Cloud,
  Compass,
  Contact,
  CreditCard,
  Crosshair,
  Database,
  DollarSign,
  Euro,
  File,
  FileText,
  Filter,
  Flag,
  Flame,
  FlaskConical,
  Gauge,
  Gift,
  Globe,
  Grid3x3,
  Hammer,
  Hash,
  Headset,
  Heart,
  History,
  Home,
  IdCard,
  Image,
  Inbox,
  Info,
  Landmark,
  LayoutGrid,
  Lightbulb,
  Link,
  Lock,
  Mail,
  MapPin,
  Network,
  Paperclip,
  Percent,
  Phone,
  PoundSterling,
  Presentation,
  Rocket,
  Search,
  Settings,
  Shield,
  ShoppingBag,
  ShoppingCart,
  Star,
  Store,
  Tag,
  Tags,
  TrendingDown,
  TrendingUp,
  TriangleAlert,
  Trophy,
  User,
  UserPlus,
  Users,
  Video,
  Wallet,
  Wrench,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import type { WidgetIconRef } from './dashboardIconTypes';
import { normalizeWidgetIcon } from './dashboardIconTypes';
import { inferAntIconIdFromText } from './dashboardIconCatalog';
import type { BrandIconPackItem } from './brandIconPack';
import { useBrandIconPack } from './useBrandIconPack';

type IconProps = { style?: React.CSSProperties; className?: string };

function antIcon(Icon: LucideIcon): React.ComponentType<IconProps> {
  function Wrapped({ style, className }: IconProps) {
    const fontSize = style?.fontSize;
    const size = typeof fontSize === 'number' ? fontSize : undefined;
    return <Icon className={className} style={style} size={size} />;
  }
  return Wrapped;
}

/** Keys stay the stored icon ids (`DollarOutlined`, …). The glyphs are Lucide. */
const ANT_ICON_MAP: Record<string, React.ComponentType<IconProps>> = {
  DollarOutlined: antIcon(DollarSign),
  EuroOutlined: antIcon(Euro),
  PoundOutlined: antIcon(PoundSterling),
  PercentageOutlined: antIcon(Percent),
  FundOutlined: antIcon(TrendingUp),
  WalletOutlined: antIcon(Wallet),
  BankOutlined: antIcon(Landmark),
  CreditCardOutlined: antIcon(CreditCard),
  AccountBookOutlined: antIcon(BookOpen),
  TransactionOutlined: antIcon(ArrowLeftRight),
  UserOutlined: antIcon(User),
  TeamOutlined: antIcon(Users),
  UserAddOutlined: antIcon(UserPlus),
  SolutionOutlined: antIcon(ClipboardList),
  ContactsOutlined: antIcon(Contact),
  IdcardOutlined: antIcon(IdCard),
  CustomerServiceOutlined: antIcon(Headset),
  ShoppingOutlined: antIcon(ShoppingBag),
  ShoppingCartOutlined: antIcon(ShoppingCart),
  ShopOutlined: antIcon(Store),
  CarOutlined: antIcon(Car),
  RocketOutlined: antIcon(Rocket),
  CloudOutlined: antIcon(Cloud),
  DatabaseOutlined: antIcon(Database),
  ApiOutlined: antIcon(Cable),
  ClusterOutlined: antIcon(Network),
  ToolOutlined: antIcon(Wrench),
  BuildOutlined: antIcon(Hammer),
  InboxOutlined: antIcon(Inbox),
  MailOutlined: antIcon(Mail),
  PhoneOutlined: antIcon(Phone),
  GlobalOutlined: antIcon(Globe),
  EnvironmentOutlined: antIcon(MapPin),
  ClockCircleOutlined: antIcon(Clock),
  CalendarOutlined: antIcon(Calendar),
  FieldTimeOutlined: antIcon(CalendarClock),
  HistoryOutlined: antIcon(History),
  ScheduleOutlined: antIcon(CalendarDays),
  CheckCircleOutlined: antIcon(CircleCheck),
  CloseCircleOutlined: antIcon(CircleX),
  WarningOutlined: antIcon(TriangleAlert),
  InfoCircleOutlined: antIcon(Info),
  ThunderboltOutlined: antIcon(Zap),
  FireOutlined: antIcon(Flame),
  HeartOutlined: antIcon(Heart),
  StarOutlined: antIcon(Star),
  FlagOutlined: antIcon(Flag),
  SafetyOutlined: antIcon(Shield),
  LockOutlined: antIcon(Lock),
  BugOutlined: antIcon(Bug),
  BarChartOutlined: antIcon(ChartBar),
  LineChartOutlined: antIcon(ChartLine),
  PieChartOutlined: antIcon(ChartPie),
  AreaChartOutlined: antIcon(ChartArea),
  DotChartOutlined: antIcon(ChartScatter),
  FundProjectionScreenOutlined: antIcon(Presentation),
  RiseOutlined: antIcon(TrendingUp),
  FallOutlined: antIcon(TrendingDown),
  StockOutlined: antIcon(ChartCandlestick),
  HeatMapOutlined: antIcon(Grid3x3),
  PictureOutlined: antIcon(Image),
  VideoCameraOutlined: antIcon(Video),
  FileOutlined: antIcon(File),
  FileTextOutlined: antIcon(FileText),
  LinkOutlined: antIcon(Link),
  PaperClipOutlined: antIcon(Paperclip),
  NumberOutlined: antIcon(Hash),
  DashboardOutlined: antIcon(Gauge),
  AppstoreOutlined: antIcon(LayoutGrid),
  ApartmentOutlined: antIcon(Building2),
  HomeOutlined: antIcon(Home),
  SettingOutlined: antIcon(Settings),
  FilterOutlined: antIcon(Filter),
  SearchOutlined: antIcon(Search),
  BulbOutlined: antIcon(Lightbulb),
  TrophyOutlined: antIcon(Trophy),
  GiftOutlined: antIcon(Gift),
  TagOutlined: antIcon(Tag),
  TagsOutlined: antIcon(Tags),
  AimOutlined: antIcon(Crosshair),
  CompassOutlined: antIcon(Compass),
  ExperimentOutlined: antIcon(FlaskConical),
};

export type ResolveDashboardIconOptions = {
  icon?: unknown;
  /** Legacy chartOptions.iconName */
  legacyIconName?: unknown;
  /** Fallback text for heuristic (title + format) */
  fallbackText?: string;
  color?: string;
  className?: string;
  style?: React.CSSProperties;
  size?: number;
  /** Brand pack items (Phase 3) */
  brandItems?: BrandIconPackItem[];
};

export function resolveDashboardIconNode(opts: ResolveDashboardIconOptions): React.ReactNode {
  const ref =
    normalizeWidgetIcon(opts.icon, opts.legacyIconName) ||
    (opts.fallbackText
      ? ({ set: 'antd', name: inferAntIconIdFromText(opts.fallbackText) } as WidgetIconRef)
      : null);

  if (!ref) {
    const NumberIcon = ANT_ICON_MAP.NumberOutlined;
    return <NumberIcon className={opts.className} style={opts.style} />;
  }

  const size = opts.size;
  const color = opts.color || ref.color;
  const style: React.CSSProperties = {
    ...opts.style,
    ...(color ? { color } : null),
    ...(size ? { fontSize: size } : null),
  };

  if (ref.set === 'emoji') {
    return (
      <span className={opts.className} style={{ lineHeight: 1, ...style }} aria-hidden>
        {ref.name}
      </span>
    );
  }

  if (ref.set === 'custom') {
    // eslint-disable-next-line @next/next/no-img-element
    return (
      <img
        src={ref.name}
        alt=""
        className={opts.className}
        style={{
          width: size || 18,
          height: size || 18,
          objectFit: 'contain',
          display: 'block',
          ...opts.style,
        }}
      />
    );
  }

  if (ref.set === 'brand') {
    const item = opts.brandItems?.find((b) => b.key === ref.name);
    if (!item) {
      const ApartmentIcon = ANT_ICON_MAP.ApartmentOutlined;
      return <ApartmentIcon className={opts.className} style={style} />;
    }
    if (item.kind === 'emoji') {
      return (
        <span className={opts.className} style={{ lineHeight: 1, ...style }} aria-hidden>
          {item.value}
        </span>
      );
    }
    if (item.kind === 'image') {
      // eslint-disable-next-line @next/next/no-img-element
      return (
        <img
          src={item.value}
          alt=""
          className={opts.className}
          style={{
            width: size || 18,
            height: size || 18,
            objectFit: 'contain',
            display: 'block',
            ...opts.style,
          }}
        />
      );
    }
    const BrandIcon = ANT_ICON_MAP[item.value] || ANT_ICON_MAP.ApartmentOutlined;
    return <BrandIcon className={opts.className} style={{ ...style, color: item.color || color }} />;
  }

  const Icon = ANT_ICON_MAP[ref.name] || ANT_ICON_MAP.NumberOutlined;
  return <Icon className={opts.className} style={style} />;
}

/** Client wrapper — loads org brand pack when brandItems are not passed. */
export function DashboardIcon(props: ResolveDashboardIconOptions) {
  const orgBrandItems = useBrandIconPack();
  const brandItems = props.brandItems ?? orgBrandItems;
  return <>{resolveDashboardIconNode({ ...props, brandItems })}</>;
}
