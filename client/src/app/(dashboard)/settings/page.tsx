'use client';

/**
 * Settings — sidebar navigation + page-level action button.
 *
 * The chrome (search, sidebar, section tabs, mobile menu) is Aicser UI and carries its own
 * scope. Tab bodies still use Ant Design until each page moves; they stay outside that scope.
 *
 *   Title                                    [Action]
 *   Description
 *   Section tabs, when a page holds more than one setting
 *   ────────────────────────────────────────────────────
 *   Content
 *
 * Action button: tabs register theirs via onSetAction callback.
 * The page renders it inline with the title — never orphaned.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import nextDynamic from 'next/dynamic';
import {
  BadgeCheck,
  Bell,
  Building2,
  ChartLine,
  Code2,
  CreditCard,
  Database,
  FolderKanban,
  GitBranch,
  Globe,
  KeyRound,
  Lightbulb,
  Link as LinkIcon,
  Lock,
  Menu,
  Plug,
  Puzzle,
  ScrollText,
  Search,
  Settings,
  Shield,
  ShieldCheck,
  User,
  Users,
  X,
  Zap, Palette, Handshake, CalendarDays } from 'lucide-react';
import { MOVED_TABS, TRIAL_SETTINGS_KEYS, groupSettingsPages } from './settingsPages';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Input } from '@/components/aicser-ui/input';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/aicser-ui/sheet';
import { Tabs, TabsList, TabsTrigger } from '@/components/aicser-ui/tabs';
import { cn } from '@/lib/ui/utils';
import { AppLoadingIndicator } from '@/components/ui/AppLoadingIndicator';
import { useRouter, useSearchParams } from 'next/navigation';
import { useSandboxStatus } from '@/hooks/useSandboxStatus';
import { useTranslations } from 'next-intl';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useSubscriptionStore } from '@/stores/useSubscriptionStore';
import { useOrganizationStore } from '@/stores/useOrganizationStore';
import { getOrganizationBranding } from '@/utils/orgBranding';
import { useProjectStore } from '@/stores/useProjectStore';
import { usePermissions, Permission } from '@/hooks/usePermissions';
import PricingModal from '@/components/PricingModal';
import { DashboardPageShell } from '@/components/layout/DashboardPageShell';
import { useWorkspaceConfig } from '@/hooks/useWorkspaceConfig';
import { isSelfHostDeploymentFromEnv } from '@/utils/deploymentMode';

// ── Tab components ─────────────────────────────────────────────────────────────
import { ProfileTab } from './components/ProfileTab';
import { SecurityTab } from './components/SecurityTab';
import { ApiKeysTab } from './components/ApiKeysTab';

// One component, two places: AI provider keys belong with AI setup, personal tokens with Security.
const AiProvidersTab: React.FC<TabComponentProps> = (props) => <ApiKeysTab {...props} only="providers" />;
const PlatformKeysTab: React.FC<TabComponentProps> = (props) => <ApiKeysTab {...props} only="platform" />;
import { GeneralTab } from './components/GeneralTab';
import { ProjectTab } from './components/ProjectTab';
import { NotificationsTab } from './components/NotificationsTab';
import { CommunityUsageTab } from './components/CommunityUsageTab';


const OrganizationTab = nextDynamic(
  (() => import('@/ee-lazy/OrganizationSettingsTab').then((m) => ({ default: m.OrganizationSettingsTab }))) as any,
  { ssr: false, loading: () => <SettingsTabLoading /> }
) as React.ComponentType<TabComponentProps>;
const CalendarTab = nextDynamic(
  (() => import('@/ee-lazy/CalendarSettingsTab').then((m) => ({ default: m.CalendarSettingsTab }))) as any,
  { ssr: false, loading: () => <SettingsTabLoading /> }
) as React.ComponentType<TabComponentProps>;
const DomainsTab = nextDynamic(
  (() => import('@/ee-lazy/DomainsSettingsTab').then((m) => ({ default: m.DomainsSettingsTab }))) as any,
  { ssr: false, loading: () => <SettingsTabLoading /> }
) as React.ComponentType<TabComponentProps>;
const BrandingTab = nextDynamic(
  (() => import('@/ee-lazy/BrandingSettingsTab').then((m) => ({ default: m.BrandingSettingsTab }))) as any,
  { ssr: false, loading: () => <SettingsTabLoading /> }
) as React.ComponentType<TabComponentProps>;
const TeamTab = nextDynamic((() => import('@/ee-lazy/TeamSettingsTab').then((m) => ({ default: m.TeamSettingsTab }))) as any, {
  ssr: false, loading: () => <SettingsTabLoading />,
}) as React.ComponentType<TabComponentProps>;
const IntegrationTab = nextDynamic((() => import('@/ee-lazy/IntegrationSettingsTab').then((m) => ({ default: m.IntegrationSettingsTab }))) as any, {
  ssr: false, loading: () => <SettingsTabLoading />,
}) as React.ComponentType<TabComponentProps>;
const AccessOverviewTab = nextDynamic(() => import('./components/AccessOverviewTab').then((m) => m.AccessOverviewTab), {
  ssr: false, loading: () => <SettingsTabLoading />,
}) as React.ComponentType<TabComponentProps>;
const PrivateProjectsTab = nextDynamic((() => import('@/ee-lazy/PrivateProjectsTab').then((m) => ({ default: m.PrivateProjectsTab }))) as any, {
  ssr: false, loading: () => <SettingsTabLoading />,
}) as React.ComponentType<TabComponentProps>;
const PartnersTab = nextDynamic((() => import('@/ee-lazy/PartnersTab').then((m) => ({ default: m.PartnersTab }))) as any, {
  ssr: false, loading: () => <SettingsTabLoading />,
}) as React.ComponentType<TabComponentProps>;
const SignInPolicyTab = nextDynamic(() => import('./components/SignInPolicyTab').then((m) => m.SignInPolicyTab), {
  ssr: false, loading: () => <SettingsTabLoading />,
}) as React.ComponentType<TabComponentProps>;
const AccessReviewTab = nextDynamic(() => import('./components/AccessReviewTab').then((m) => m.AccessReviewTab), {
  ssr: false, loading: () => <SettingsTabLoading />,
}) as React.ComponentType<TabComponentProps>;
// Storage, compute and cost are admin settings; people browse lake tables in the Catalog.
const LakehouseSettingsTab = nextDynamic(
  (() =>
    import('@/ee-lazy/WarehousePage').then((m) => ({
      default: function LakehouseSettings() {
        const Page = m.WarehousePage;
        return <Page embedded />;
      },
    }))) as any,
  { ssr: false, loading: () => <SettingsTabLoading /> },
) as React.ComponentType<TabComponentProps>;
const UsageAnalyticsTab = nextDynamic(
  (() => import('@/ee-lazy/UsageAnalyticsSettingsTab').then((m) => ({ default: m.UsageAnalyticsSettingsTab }))) as any,
  { ssr: false, loading: () => <SettingsTabLoading /> }
) as React.ComponentType<TabComponentProps>;
const LicenseTab = nextDynamic((() => import('@/ee-lazy/LicenseSettingsTab').then((m) => ({ default: m.LicenseSettingsTab }))) as any, {
  ssr: false, loading: () => <SettingsTabLoading />,
}) as React.ComponentType<TabComponentProps>;
const AdoptionSettingsTab = nextDynamic((() => import('@/ee-lazy/AdoptionTab').then((m) => ({ default: m.AdoptionTab }))) as any, {
  ssr: false, loading: () => <SettingsTabLoading />,
}) as React.ComponentType<TabComponentProps>;
const SubscriptionTab = nextDynamic(
  (() => import('@/ee-lazy/SubscriptionSettingsTab').then((m) => ({ default: m.SubscriptionSettingsTab }))) as any,
  { ssr: false, loading: () => <SettingsTabLoading /> }
) as React.ComponentType<TabComponentProps>;
const AgentBudgetTab = nextDynamic((() => import('@/ee-lazy/AgentBudgetTab').then((m) => ({ default: m.AgentBudgetTab }))) as any, {
  ssr: false, loading: () => <SettingsTabLoading />,
}) as React.ComponentType<TabComponentProps>;
const MenuTab = nextDynamic(() => import('./components/MenuTab'), { ssr: false, loading: () => <SettingsTabLoading /> });
const PersonalLicenseTab = nextDynamic((() => import('@/ee-lazy/PersonalLicenseTab').then((m) => ({ default: m.PersonalLicenseTab }))) as any, {
  ssr: false, loading: () => <SettingsTabLoading />,
}) as React.ComponentType<TabComponentProps>;
const RolesTab = nextDynamic((() => import('@/ee-lazy/RolesTab').then((m) => ({ default: m.RolesTab }))) as any, {
  ssr: false, loading: () => <SettingsTabLoading />,
}) as React.ComponentType<TabComponentProps>;
const AgentSkillsTab = nextDynamic((() => import('@/ee-lazy/AgentSkillsTab').then((m) => ({ default: m.AgentSkillsTab }))) as any, {
  ssr: false, loading: () => <SettingsTabLoading />,
}) as React.ComponentType<TabComponentProps>;
const ReleasesTab = nextDynamic((() => import('@/ee-lazy/ReleasesPanel').then((m) => ({ default: m.ReleasesPanel }))) as any, {
  ssr: false, loading: () => <SettingsTabLoading />,
}) as React.ComponentType<TabComponentProps>;
const AnswerStyleTab = nextDynamic((() => import('@/ee-lazy/AnswerStyleTab').then((m) => ({ default: m.AnswerStyleTab }))) as any, {
  ssr: false,
  loading: () => <SettingsTabLoading />,
}) as React.ComponentType<TabComponentProps>;
const PublishingTab = nextDynamic(() => import('./components/PublishingTab'), { ssr: false, loading: () => <SettingsTabLoading /> });
const AgentMcpTab = nextDynamic((() => import('@/ee-lazy/AgentMcpTab').then((m) => ({ default: m.AgentMcpTab }))) as any, {
  ssr: false,
  loading: () => <SettingsTabLoading />,
});
const AgentWorkflowsTab = nextDynamic((() => import('@/ee-lazy/AgentWorkflowsTab').then((m) => ({ default: m.AgentWorkflowsTab }))) as any, {
  ssr: false, loading: () => <SettingsTabLoading />,
}) as React.ComponentType<TabComponentProps>;
const AgentCapabilitiesTab = nextDynamic((() => import('@/ee-lazy/AgentCapabilitiesTab').then((m) => ({ default: m.AgentCapabilitiesTab }))) as any, {
  ssr: false, loading: () => <SettingsTabLoading />,
}) as React.ComponentType<TabComponentProps>;
const PrivacyRequestsTab = nextDynamic((() => import('@/ee-lazy/PrivacyRequestsTab').then((m) => ({ default: m.PrivacyRequestsTab }))) as any, {
  ssr: false, loading: () => <SettingsTabLoading />,
}) as React.ComponentType<TabComponentProps>;
const DataSharesTab = nextDynamic((() => import('@/ee-lazy/DataSharesTab').then((m) => ({ default: m.DataSharesTab }))) as any, {
  ssr: false, loading: () => <SettingsTabLoading />,
}) as React.ComponentType<TabComponentProps>;
const AgentMemoryTab = nextDynamic((() => import('@/ee-lazy/AgentMemoryTab').then((m) => ({ default: m.AgentMemoryTab }))) as any, {
  ssr: false, loading: () => <SettingsTabLoading />,
}) as React.ComponentType<TabComponentProps>;
const AgentRulesTab = nextDynamic((() => import('@/ee-lazy/AgentRulesTab').then((m) => ({ default: m.AgentRulesTab }))) as any, {
  ssr: false, loading: () => <SettingsTabLoading />,
}) as React.ComponentType<TabComponentProps>;
const EmbedTab = nextDynamic(() => import('./components/EmbedTab').then((m) => ({ default: m.EmbedTab })), {
  ssr: false, loading: () => <SettingsTabLoading />,
}) as React.ComponentType<TabComponentProps>;
const PluginsSettingsTab = nextDynamic(
  () => import('@/components/settings/plugins/PluginsSettingsTab').then((m) => ({ default: m.PluginsSettingsTab })),
  { ssr: false, loading: () => <SettingsTabLoading /> },
) as React.ComponentType<TabComponentProps>;
const AuditLogTab = nextDynamic(() => import('./components/AuditLogTab').then((m) => ({ default: m.default })), {
  ssr: false, loading: () => <SettingsTabLoading />,
}) as React.ComponentType<TabComponentProps>;
const AIQualityTab = nextDynamic(() => import('./components/AIQualityTab').then((m) => ({ default: m.default })), {
  ssr: false, loading: () => <SettingsTabLoading />,
}) as React.ComponentType<TabComponentProps>;
const AIDecisionLayerTab = nextDynamic(() => import('./components/AIDecisionLayerTab').then((m) => ({ default: m.default })), {
  ssr: false, loading: () => <SettingsTabLoading />,
}) as React.ComponentType<TabComponentProps>;
const IdentityTab = nextDynamic(() => import('./components/IdentityTab').then((m) => ({ default: m.default })), {
  ssr: false, loading: () => <SettingsTabLoading />,
}) as React.ComponentType<TabComponentProps>;
const AIResidencyTab = nextDynamic(() => import('./components/AIResidencyTab').then((m) => ({ default: m.default })), {
  ssr: false, loading: () => <SettingsTabLoading />,
}) as React.ComponentType<TabComponentProps>;
const FeatureGate = nextDynamic((() => import('@/ee-lazy/FeatureGate').then((m) => ({ default: m.FeatureGate }))) as any, {
  ssr: false, loading: () => <SettingsTabLoading />,
}) as React.ComponentType<{ feature: string; children: React.ReactNode }>;

/** Props passed to every tab so it can register an action button with the page header. */
export interface TabComponentProps {
  /** Tab calls this with its primary action button (or null to clear). */
  onSetAction?: (node: React.ReactNode) => void;
}

const isEE = ['enterprise', 'ee'].includes((process.env.NEXT_PUBLIC_EDITION || '').toLowerCase());
const ADMIN_SETTINGS_PERMISSION = Permission.ORG_EDIT;
const TEAM_SETTINGS_PERMISSION = Permission.ORG_MANAGE_USERS;
const PROJECT_SETTINGS_PERMISSION = [Permission.PROJECT_CREATE, Permission.PROJECT_EDIT];

export const dynamic = 'force-dynamic';

// ── Navigation structure ───────────────────────────────────────────────────────

interface NavItem {
  key: string;
  label: string;
  icon: React.ReactNode;
  eeOnly?: boolean;
  requiredPermission?: Permission | Permission[];
  component: React.ComponentType<TabComponentProps>;
  description?: string;
  /** Plan-feature key (usePlanRestrictions/hasFeature) this tab requires.
   * Nav item still shows (so the tab is discoverable and pitches the
   * upgrade), but its content is replaced with a contextual upgrade prompt
   * instead of the tab's real content — avoids a confusing 402 on click for
   * a plan-gated tab a lower tier could otherwise get to. */
  requiredFeature?: string;
}
interface NavGroup {
  label: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Account',
    items: [
      {
        key: 'profile',
        label: 'Profile',
        icon: <User />,
        component: ProfileTab,
        description: 'Name, avatar, preferences',
      },
      {
        // The Activity bell's "Manage settings" and /settings/notifications land here.
        key: 'notifications',
        label: 'Notifications',
        icon: <Bell />,
        component: NotificationsTab,
        description: 'Email and the Activity bell',
      },
      {
        // A member's own mailbox and Google or Microsoft calendar: busy times, bookings added to it, booking links.
        key: 'calendar',
        label: 'Mail and calendar',
        icon: <CalendarDays />,
        eeOnly: true,
        component: CalendarTab,
        description: 'Your own mailbox and calendar, busy times and booking link',
      },
      {
        key: 'security',
        label: 'Security',
        icon: <Lock />,
        eeOnly: true,
        component: SecurityTab,
        description: '2FA, sessions, password',
      },
    ],
  },
  {
    label: 'Workspace',
    items: [
      {
        key: 'general',
        label: 'General',
        icon: <Settings />,
        component: GeneralTab,
        description: 'Language, timezone, theme',
      },
      {
        key: 'project',
        label: 'Project',
        icon: <FolderKanban />,
        eeOnly: true,
        requiredPermission: PROJECT_SETTINGS_PERMISSION,
        component: ProjectTab,
        description: 'Name, description, project settings',
      },
      {
        key: 'releases',
        label: 'Releases',
        icon: <GitBranch />,
        eeOnly: true,
        requiredFeature: 'govern',
        component: ReleasesTab,
        description: 'Move definitions between projects (dev to prod) with review, and keep them in Git',
      },
      {
        key: 'organization',
        label: 'Organization',
        icon: <Building2 />,
        eeOnly: true,
        requiredPermission: ADMIN_SETTINGS_PERMISSION,
        component: OrganizationTab,
        description: 'Name, icon, country and company profile',
      },
      {
        key: 'domains',
        label: 'Domains',
        icon: <Globe />,
        eeOnly: true,
        requiredPermission: ADMIN_SETTINGS_PERMISSION,
        component: DomainsTab,
        description: 'Your own addresses for shops, pages and forms, and mail as your domain',
      },
      {
        key: 'branding',
        label: 'Branding and appearance',
        icon: <Palette />,
        eeOnly: true,
        requiredPermission: ADMIN_SETTINGS_PERMISSION,
        component: BrandingTab,
        description: "Logo, colours, chart palette, fonts and the app's theme for everyone",
      },
      {
        key: 'menu',
        label: 'Menu',
        icon: <Menu />,
        eeOnly: true,
        requiredPermission: ADMIN_SETTINGS_PERMISSION,
        component: MenuTab as React.ComponentType<TabComponentProps>,
      },
      {
        key: 'adoption',
        label: 'Adoption and outcomes',
        icon: <ChartLine />,
        eeOnly: true,
        requiredPermission: Permission.AUDIT_VIEW,
        component: AdoptionSettingsTab,
        description: 'What Aicser got done, who uses it, and what goes unused',
      },
      {
        key: 'team',
        label: 'Team',
        icon: <Users />,
        eeOnly: true,
        requiredPermission: TEAM_SETTINGS_PERMISSION,
        component: TeamTab,
        description: 'Members and invitations',
      },
      {
        key: 'roles',
        label: 'Roles',
        icon: <Shield />,
        eeOnly: true,
        requiredPermission: TEAM_SETTINGS_PERMISSION,
        component: RolesTab,
        description: 'What each role may do',
      },
      {
        key: 'usage',
        label: 'Usage',
        icon: <ChartLine />,
        // Community has no billing roles: its usage page is everyone's.
        requiredPermission: isEE ? [Permission.ORG_VIEW_BILLING, Permission.ORG_MANAGE_BILLING] : undefined,
        component: isEE ? UsageAnalyticsTab : CommunityUsageTab,
        description: 'Your footprint and AI activity',
      },
      {
        key: 'billing-subscription',
        label: 'Billing',
        icon: <CreditCard />,
        eeOnly: true,
        // Owners and admins can both change the plan and pay (org:manage_billing).
        requiredPermission: [Permission.ORG_VIEW_BILLING, Permission.ORG_MANAGE_BILLING],
        component: SubscriptionTab,
        description: 'Seats, payment and invoices',
      },
      {
        key: 'agent-budget',
        label: 'Spend and budgets',
        icon: <CreditCard />,
        eeOnly: true,
        requiredPermission: [Permission.ORG_VIEW_BILLING, Permission.ORG_MANAGE_BILLING],
        // One home for spend: AI (ai_cost_center) and lakehouse (lakehouse) sections, each shown when the plan has it.
        component: AgentBudgetTab,
        description: 'AI and lakehouse spend, prices and limits',
      },
      {
        key: 'partners',
        label: 'Partners',
        icon: <Handshake />,
        eeOnly: true,
        requiredPermission: [Permission.ORG_VIEW_BILLING, Permission.ORG_MANAGE_BILLING],
        component: PartnersTab,
        description: 'Your accountant or reseller, and the partner programme',
      },
      {
        key: 'sign-in',
        label: 'Sign-in and sessions',
        icon: <ShieldCheck />,
        eeOnly: true,
        requiredPermission: Permission.ORG_MANAGE_SECURITY,
        component: SignInPolicyTab,
        description: 'Require two-step sign-in, limit session length and idle time, allow only your networks',
      },
      {
        key: 'private-projects',
        label: 'Private projects',
        icon: <Lock />,
        eeOnly: true,
        requiredPermission: [Permission.ORG_MANAGE_SECURITY, Permission.ORG_REVIEW_PRIVATE, Permission.ORG_MANAGE_USERS],
        component: PrivateProjectsTab,
        description: "Members' own spaces: who may open them, and who receives them when someone leaves",
      },
      {
        key: 'identity',
        label: 'Directory sync',
        icon: <Users />,
        eeOnly: true,
        // Same permission the SCIM token/role API checks: provisioning people is user management.
        requiredPermission: Permission.ORG_MANAGE_USERS,
        component: IdentityTab,
        description: 'Users and groups from your identity provider (SCIM)',
        requiredFeature: 'sso_saml',
      },
      {
        key: 'ai-residency',
        label: 'Residency',
        icon: <ShieldCheck />,
        eeOnly: true,
        requiredPermission: ADMIN_SETTINGS_PERMISSION,
        component: AIResidencyTab,
        // The data map is for every admin; enforcing a policy is the plan feature (checked in the tab).
        description: 'Where your data is kept and processed, and where AI may run',
      },
      {
        key: 'license',
        label: 'License',
        icon: <BadgeCheck />,
        eeOnly: true,
        requiredPermission: ADMIN_SETTINGS_PERMISSION,
        component: LicenseTab,
        description: 'Enterprise license status',
      },
    ],
  },
  {
    label: 'Data & Integrations',
    items: [
      {
        key: 'plugins',
        label: 'Plug-ins',
        icon: <Puzzle />,
        requiredPermission: ADMIN_SETTINGS_PERMISSION,
        component: PluginsSettingsTab,
        description: 'Visuals, connectors, AI skills, and MCP connections',
      },
      {
        key: 'integrations',
        label: 'Integrations',
        icon: <LinkIcon />,
        eeOnly: true,
        requiredPermission: ADMIN_SETTINGS_PERMISSION,
        component: IntegrationTab,
        description: 'Email delivery, Slack, Teams, lake storage, and more',
      },
      {
        key: 'lakehouse',
        label: 'Lakehouse',
        icon: <Database />,
        eeOnly: true,
        requiredPermission: ADMIN_SETTINGS_PERMISSION,
        requiredFeature: 'lakehouse',
        component: LakehouseSettingsTab,
        description: 'Storage, compute, query cost and retention',
      },
    ],
  },
  {
    label: 'Developer',
    items: [
      {
        key: 'api-keys',
        label: 'API keys',
        icon: <KeyRound />,
        component: PlatformKeysTab,
        description: 'Your tokens for the API, the CLI and MCP clients',
        requiredFeature: 'api_access',
      },
      {
        key: 'ai-providers',
        label: 'AI providers',
        icon: <KeyRound />,
        component: AiProvidersTab,
        description: 'Your own keys for OpenAI, Anthropic, Google, OpenRouter and others, and the default model',
      },
      {
        key: 'embed',
        label: 'Embed',
        icon: <Code2 />,
        eeOnly: true,
        component: EmbedTab,
        description: 'Embed charts in your apps',
        requiredPermission: Permission.EMBED_CREATE,
        requiredFeature: 'embed_analytics',
      },
      {
        key: 'access-overview',
        label: 'Data rules',
        icon: <ShieldCheck />,
        requiredPermission: ADMIN_SETTINGS_PERMISSION,
        component: AccessOverviewTab,
        description: 'Row and column rules across every connection',
      },
      {
        key: 'access-review',
        label: 'Who has access',
        icon: <Users />,
        requiredPermission: ADMIN_SETTINGS_PERMISSION,
        component: AccessReviewTab,
        description: 'Members, admins, two-step sign-in, inactive accounts, and everything that reaches outside',
      },
      {
        key: 'publishing',
        label: 'Publishing',
        icon: <Globe />,
        eeOnly: true,
        requiredPermission: ADMIN_SETTINGS_PERMISSION,
        component: PublishingTab,
        description: 'Who may publish outside the organization, and for how long',
      },
      {
        key: 'privacy',
        label: 'Privacy requests',
        icon: <ShieldCheck />,
        eeOnly: true,
        requiredPermission: ADMIN_SETTINGS_PERMISSION,
        component: PrivacyRequestsTab,
        description: "Find one person's data in the lakehouse; erasing it also keeps them out of later pipeline runs",
      },
      {
        key: 'data-shares',
        label: 'Data shares',
        icon: <ShieldCheck />,
        eeOnly: true,
        requiredPermission: ADMIN_SETTINGS_PERMISSION,
        component: DataSharesTab,
        description: 'Lakehouse tables a partner reads over HTTPS with a token, filtered to the rows they may see',
      },
      {
        key: 'audit',
        label: 'Audit log',
        icon: <ScrollText />,
        eeOnly: true,
        component: AuditLogTab,
        description: 'Activity history',
        requiredPermission: Permission.AUDIT_VIEW,
        requiredFeature: 'audit_logs',
      },
    ],
  },
  {
    label: 'AI Agent',
    items: [
      {
        key: 'agent-skills',
        label: 'Skills',
        icon: <Zap />,
        eeOnly: true,
        component: AgentSkillsTab,
        description: 'Instruction packs the agent uses',
        requiredPermission: [Permission.AGENT_CONFIGURE, ADMIN_SETTINGS_PERMISSION],
        requiredFeature: 'agent_configuration',
      },
      {
        key: 'agent-mcp',
        label: 'Outside tools',
        icon: <Plug />,
        eeOnly: true,
        component: AgentMcpTab,
        description: 'MCP servers whose tools the agent may use, one tool at a time',
        requiredPermission: [Permission.AGENT_CONFIGURE, ADMIN_SETTINGS_PERMISSION],
        requiredFeature: 'agent_configuration',
      },
      // {
      //   key: 'agent-workflows',
      //   label: 'Workflows',
      //   icon: <ApartmentOutlined />,
      //   eeOnly: true,
      //   component: AgentWorkflowsTab,
      //   description: 'Trigger → multi-step capability pipelines',
      //   requiredPermission: [Permission.AGENT_CONFIGURE, ADMIN_SETTINGS_PERMISSION],
      //   requiredFeature: 'agent_configuration',
      // },
      {
        key: 'agent-capabilities',
        label: 'AI actions',
        icon: <ShieldCheck />,
        eeOnly: true,
        component: AgentCapabilitiesTab,
        description: 'Each AI action: on, ask first, runs without asking, or off — and the highest level allowed',
        requiredPermission: [Permission.AGENT_CONFIGURE, ADMIN_SETTINGS_PERMISSION],
        requiredFeature: 'agent_configuration',
      },
      {
        key: 'ai-quality',
        label: 'AI quality',
        icon: <ChartLine />,
        eeOnly: true,
        component: AIQualityTab,
        description: 'Grounding, goal completion, and feedback trends',
        requiredPermission: Permission.AUDIT_VIEW,
        requiredFeature: 'audit_logs',
      },
      {
        key: 'ai-decision-layer',
        label: 'AI routing',
        icon: <Zap />,
        eeOnly: true,
        component: AIDecisionLayerTab,
        description: 'Which steps the assistant decides with your own fast model, and whether each is ready',
        requiredPermission: [Permission.AGENT_CONFIGURE, ADMIN_SETTINGS_PERMISSION],
        requiredFeature: 'agent_configuration',
      },
      {
        key: 'answer-style',
        label: 'Answer style',
        icon: <ShieldCheck />,
        eeOnly: true,
        requiredPermission: ADMIN_SETTINGS_PERMISSION,
        component: AnswerStyleTab,
        description: 'How Ask and your agents sound',
      },
      {
        key: 'personal-license',
        label: 'Aicser Personal',
        icon: <BadgeCheck />,
        eeOnly: true,
        component: PersonalLicenseTab,
        description: 'Your own desktop license',
      },
      {
        key: 'ai-memory',
        label: 'AI memory',
        icon: <Lightbulb />,
        eeOnly: true,
        component: AgentMemoryTab,
        description: 'What Aicser remembers for you, your project and your organization',
      },
      {
        key: 'agent-rules',
        label: 'Assistants and devices',
        icon: <BadgeCheck />,
        eeOnly: true,
        component: AgentRulesTab,
        description: 'Organization assistants, desktop devices, run retention and audit export',
        requiredPermission: ADMIN_SETTINGS_PERMISSION,
        requiredFeature: 'agent',
      },
    ],
  },
];

function hasRequiredPermission(
  item: NavItem,
  hasPermission: (permission: Permission) => boolean,
  hasAnyPermission: (permissions: Permission[]) => boolean
): boolean {
  if (!item.requiredPermission) return true;
  return Array.isArray(item.requiredPermission)
    ? hasAnyPermission(item.requiredPermission)
    : hasPermission(item.requiredPermission);
}

function SettingsTabLoading() {
  return <AppLoadingIndicator variant="inline" />;
}

function resolveSettingsTab(tabParam: string | null | undefined, visibleItems: NavItem[]): string {
  const visibleKeys = new Set(visibleItems.map((item) => item.key));
  if (tabParam && visibleKeys.has(tabParam)) return tabParam;
  return 'profile';
}

// ── Component ──────────────────────────────────────────────────────────────────

const SettingsPage: React.FC = () => {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { currentProject } = useProjectStore();
  const { currentOrganization } = useOrganizationStore();
  const orgBranding = getOrganizationBranding(currentOrganization);
  const orgNavIcon = orgBranding.logoUrl ? (
    // eslint-disable-next-line @next/next/no-img-element -- branding may be data-URI or signed URL
    <img
      src={orgBranding.logoUrl}
      alt=""
      width={16}
      height={16}
      className="rounded object-contain"
      draggable={false}
    />
  ) : null;
  const { hasPermission, hasAnyPermission, loading: permissionsLoading } = usePermissions({
    organizationId: currentOrganization?.id,
  });
  const { isSelfHost } = useWorkspaceConfig({ enabled: isEE });
  const isSelfHostMode = isSelfHostDeploymentFromEnv() || isSelfHost;
  const showHostedBilling = isEE && !isSelfHostMode;
  const { planType, subscription, init: initSubscription } = useSubscriptionStore();
  // A sandbox isn't "free" here, even though it counts as free everywhere else.
  const planSlug = (subscription as { plan?: { slug?: string } } | null)?.plan?.slug ?? planType;
  const [pricingModalVisible, setPricingModalVisible] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [pageAction, setPageAction] = useState<React.ReactNode>(null);
  const [navQuery, setNavQuery] = useState('');

  // Upgrade CTAs (open-pricing-modal) are handled once by GlobalPricingModal in the dashboard layout.

  const tNav = useTranslations('settings_nav');
  // A trial workspace shows the settings a visitor can use; the organization's settings come once it's kept.
  const inTrial = !!useSandboxStatus();
  const visibleItems = useMemo(() => {
    const tr = (key: string, fallback: string) => (tNav.has(key as any) ? tNav(key as any) : fallback);
    return NAV_GROUPS.flatMap((group) => group.items)
      .filter(
        (item) =>
          (item.key !== 'billing-subscription' || showHostedBilling) &&
          (item.key !== 'partners' || showHostedBilling) && // Aicser's own programme: cloud only
          // A license for one person's desktop: no use to a company on Team or Enterprise.
          (item.key !== 'personal-license' || (showHostedBilling && (planSlug === 'free' || planSlug === 'pro'))) &&
          (item.key !== 'license' || isSelfHostMode) && // Cloud has a subscription, not a license
          (!item.eeOnly || isEE) &&
          (!inTrial || TRIAL_SETTINGS_KEYS.has(item.key)) &&
          hasRequiredPermission(item, hasPermission, hasAnyPermission)
      )
      .map((item) => ({
        ...item,
        label: tr(`${item.key}_label`, item.label),
        description: item.description ? tr(`${item.key}_desc`, item.description) : item.description,
      }));
  }, [hasPermission, hasAnyPermission, showHostedBilling, isSelfHostMode, planSlug, tNav, inTrial]);
  // The sidebar lists pages; a page holding several settings shows them as tabs.
  const visiblePageGroups = useMemo(
    () => groupSettingsPages(visibleItems, (key, fallback) => (tNav.has(key as any) ? tNav(key as any) : fallback)),
    [visibleItems, tNav],
  );
  const requestedTab = searchParams?.get('tab');
  // While permissions load, gated tabs look invisible; resolving then sent every deep link
  // (?tab=identity, ?tab=ai-residency…) to Profile and rewrote the URL. Keep the requested
  // tab until permissions are known, and only then fall back if it really isn't allowed.
  const knownTab = Boolean(requestedTab && NAV_GROUPS.some((g) => g.items.some((i) => i.key === requestedTab)));
  const activeTab =
    permissionsLoading && knownTab ? (requestedTab as string) : resolveSettingsTab(requestedTab, visibleItems);

  useEffect(() => {
    if (requestedTab && MOVED_TABS[requestedTab]) {
      router.replace(MOVED_TABS[requestedTab]);
      return;
    }
    if (requestedTab === 'outbound-email') {
      router.replace('/settings?tab=integrations&section=outbound-email', { scroll: false });
      return;
    }
    // Metric definitions live in Semantic models now.
    if (requestedTab === 'kpi-definitions') {
      router.replace('/catalog?view=metrics', { scroll: false });
      return;
    }
    // Connections live on one page; the old Settings copy points there.
    if (requestedTab === 'data-sources') {
      router.replace('/data', { scroll: false });
      return;
    }
    if (permissionsLoading) return;
    if (requestedTab && requestedTab !== activeTab) {
      router.replace(`/settings?tab=${activeTab}`, { scroll: false });
    }
  }, [activeTab, requestedTab, router, permissionsLoading]);

  const [prevActiveTab, setPrevActiveTab] = useState(activeTab);
  if (prevActiveTab !== activeTab) {
    setPrevActiveTab(activeTab);
    setPageAction(null);
  }

  const { setActiveTab, loadSettingsByTab, loadApiKeys, loadTeamMembers, loadDataSources } = useSettingsStore();

  // Keep store in sync for any legacy consumers
  useEffect(() => {
    setActiveTab(activeTab);
  }, [activeTab, setActiveTab]);

  // Load overview data and subscription on mount
  useEffect(() => {
    loadApiKeys();
    loadTeamMembers(currentOrganization?.id);
    loadDataSources();
    if (isEE) {
      void initSubscription();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadApiKeys, loadTeamMembers, loadDataSources, currentOrganization?.id, showHostedBilling]);

  useEffect(() => {
    loadSettingsByTab(activeTab, currentOrganization?.id, { projectId: currentProject?.id as string | undefined });
  }, [activeTab, loadSettingsByTab, currentOrganization?.id, currentProject?.id]);

  const handleNav = useCallback(
    (key: string) => {
      router.replace(`/settings?tab=${key}`, { scroll: false });
      setMobileSidebarOpen(false);
    },
    [router]
  );

  const handleSetAction = useCallback((node: React.ReactNode) => {
    setPageAction(node);
  }, []);

  const activeItem = useMemo(() => visibleItems.find((i) => i.key === activeTab), [activeTab, visibleItems]);
  const activePage = useMemo(
    () => visiblePageGroups.flatMap((g) => g.pages).find((p) => p.items.some((i) => i.key === activeTab)),
    [activeTab, visiblePageGroups],
  );
  const ActiveComponent = (
    activeItem?.component ?? (permissionsLoading ? SettingsTabLoading : ProfileTab)
  ) as React.ComponentType<TabComponentProps>;

  // Search finds a page by its name, its description or any of its tabs, and opens the tab that matched.
  const query = navQuery.trim().toLowerCase();
  const matches = (text?: string) => Boolean(text && text.toLowerCase().includes(query));
  const searchedGroups = query
    ? visiblePageGroups
        .map((group) => ({
          ...group,
          pages: group.pages.filter(
            (page) => matches(page.label) || matches(page.description) || page.items.some((i) => matches(i.label) || matches(i.description)),
          ),
        }))
        .filter((group) => group.pages.length > 0)
    : visiblePageGroups;
  const firstMatchKey = (page: (typeof visiblePageGroups)[number]['pages'][number]) =>
    (query ? page.items.find((i) => matches(i.label)) ?? page.items.find((i) => matches(i.description)) : undefined)?.key ??
    page.items[0].key;

  const openFirstMatch = () => {
    const first = searchedGroups[0]?.pages[0];
    if (first) handleNav(firstMatchKey(first));
  };

  const navSearch = (
    <div className="relative mb-3">
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input
        placeholder={tNav('search_placeholder')}
        aria-label={tNav('search_placeholder')}
        value={navQuery}
        onChange={(e) => setNavQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') openFirstMatch();
        }}
        className="h-8 pr-8 pl-8"
      />
      {navQuery ? (
        <button
          type="button"
          aria-label={tNav('clear_search')}
          onClick={() => setNavQuery('')}
          className="absolute top-1/2 right-1 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-3.5" aria-hidden />
        </button>
      ) : null}
    </div>
  );

  const SidebarNav = () => (
    <nav className="w-full" aria-label={tNav('title')}>
      {query && searchedGroups.length === 0 ? (
        <p className="m-0 px-2 text-sm text-muted-foreground">{tNav('search_empty')}</p>
      ) : null}
      {searchedGroups.map((group) => (
        <div key={group.id} className="mb-4">
          <div className="mb-1 px-2 text-xs font-medium text-muted-foreground">{group.label}</div>
          {group.pages.map((page) => {
            const isActive = activePage?.id === page.id;
            return (
              <button
                key={page.id}
                type="button"
                title={page.description}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => handleNav(firstMatchKey(page))}
                className={cn(
                  'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] transition-colors',
                  isActive
                    ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground'
                    : 'text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
                )}
              >
                <span className={cn('flex size-4 shrink-0 items-center justify-center [&_svg]:size-4', isActive && 'text-primary-hover')}>
                  {page.items[0].key === 'organization' && orgNavIcon ? orgNavIcon : page.icon}
                </span>
                <span className="truncate">{page.label}</span>
              </button>
            );
          })}
        </div>
      ))}
    </nav>
  );

  const pageTitle = activePage?.label ?? activeItem?.label;
  const pageDescription = activePage?.description ?? activeItem?.description;

  return (
    <DashboardPageShell className="settings-page">
      <div className="flex w-full min-h-0 flex-1 flex-col items-stretch md:flex-row md:items-start">
        <AicserUi>
          <aside className="sticky top-0 hidden w-56 shrink-0 flex-col self-start border-r border-border py-5 pr-3 md:flex">
            <div className="mb-3 px-2 text-sm font-semibold text-foreground">{tNav('title')}</div>
            {navSearch}
            <SidebarNav />
          </aside>
        </AicserUi>

        <AicserUi>
          <div className="sticky top-0 z-10 flex w-full items-center justify-between gap-2 border-b border-border bg-background px-4 py-3 md:hidden">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label={tNav('open_menu')}
              className="flex min-w-0 items-center gap-2 bg-transparent text-sm font-medium text-foreground"
            >
              <Menu className="size-4 shrink-0" aria-hidden />
              <span className="truncate">{pageTitle || tNav('title')}</span>
            </button>
            {pageAction}
          </div>
        </AicserUi>

        <Sheet open={mobileSidebarOpen} onOpenChange={setMobileSidebarOpen}>
          <SheetContent side="left" className="gap-0 p-0">
            <SheetHeader className="border-b">
              <SheetTitle>{tNav('title')}</SheetTitle>
              <SheetDescription className="sr-only">{tNav('search_placeholder')}</SheetDescription>
            </SheetHeader>
            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
              {navSearch}
              <SidebarNav />
            </div>
          </SheetContent>
        </Sheet>

        <main className="w-full min-w-0 flex-1 overflow-visible px-4 py-4 sm:px-5 md:w-0 md:px-7 md:py-6 lg:px-8">
          {activeItem && (
            <div className="mb-5">
              <div className="flex items-start justify-between gap-3">
                <AicserUi>
                  <div className="min-w-0">
                    <h2 className="m-0 text-lg font-semibold leading-snug text-foreground">{pageTitle}</h2>
                    {pageDescription ? (
                      <p className="m-0 mt-1 max-w-2xl text-sm text-muted-foreground">{pageDescription}</p>
                    ) : null}
                  </div>
                </AicserUi>
                {pageAction ? (
                  <AicserUi>
                    <div className="hidden shrink-0 md:block">{pageAction}</div>
                  </AicserUi>
                ) : null}
              </div>

              <AicserUi>
                {activePage && activePage.items.length > 1 ? (
                  <Tabs value={activeTab} onValueChange={handleNav} className="mt-3">
                    <TabsList variant="line" className="w-full justify-start">
                      {activePage.items.map((item) => (
                        <TabsTrigger key={item.key} value={item.key} title={item.description}>
                          {item.label}
                        </TabsTrigger>
                      ))}
                    </TabsList>
                  </Tabs>
                ) : (
                  <div className="mt-3 border-b border-border" />
                )}
              </AicserUi>
            </div>
          )}

          {/* Tab content */}
          {activeItem?.requiredFeature && !isSelfHostMode ? (
            <FeatureGate feature={activeItem.requiredFeature} key={activeTab}>
              <ActiveComponent onSetAction={handleSetAction} />
            </FeatureGate>
          ) : (
            <ActiveComponent key={activeTab} onSetAction={handleSetAction} />
          )}
        </main>
      </div>

      {showHostedBilling && (
        <PricingModal
          visible={pricingModalVisible}
          onClose={() => setPricingModalVisible(false)}
          onUpgrade={() => setPricingModalVisible(false)}
          currentPlan={planType}
          loading={false}
        />
      )}
    </DashboardPageShell>
  );
};

export default SettingsPage;
