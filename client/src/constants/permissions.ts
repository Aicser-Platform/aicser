/** RBAC permission slugs — safe to import from Server and Client Components. */
export enum Permission {
  ORG_VIEW = 'org:view',
  ORG_EDIT = 'org:edit',
  ORG_DELETE = 'org:delete',
  ORG_MANAGE_USERS = 'org:manage_users',
  ORG_MANAGE_BILLING = 'org:manage_billing',
  /** See plan, usage and invoices without changing them (org_admin). */
  ORG_VIEW_BILLING = 'org:view_billing',
  ORG_INVITE = 'org:invite',
  /** Sign-in rules, private projects, retention and audit settings (owners, admins, security admins). */
  ORG_MANAGE_SECURITY = 'org:manage_security',
  /** Open a member's private project to read, with a logged reason, where the organization allows it. */
  ORG_REVIEW_PRIVATE = 'org:review_private',
  ORG_VIEW_ANALYTICS = 'org:view_analytics',

  PROJECT_VIEW = 'project:view',
  PROJECT_CREATE = 'project:create',
  PROJECT_EDIT = 'project:edit',
  PROJECT_DELETE = 'project:delete',
  PROJECT_MANAGE_MEMBERS = 'project:manage_members',
  PROJECT_INVITE_MEMBER = 'project:invite_member',
  PROJECT_REMOVE_MEMBER = 'project:remove_member',
  PROJECT_EXPORT = 'project:export',

  DATA_VIEW = 'data:view',
  DATA_EDIT = 'data:edit',
  DATA_DELETE = 'data:delete',
  DATA_UPLOAD = 'data:upload',
  DATA_CONNECT = 'data:connect',
  DATA_CREATE = 'data:create',
  DATA_EXPORT = 'data:export',

  CHART_VIEW = 'chart:view',
  CHART_CREATE = 'chart:create',
  CHART_EDIT = 'chart:edit',
  CHART_DELETE = 'chart:delete',
  CHART_SHARE = 'chart:share',
  CHART_PUBLISH = 'chart:publish',
  CHART_UNPUBLISH = 'chart:unpublish',
  DASHBOARD_VIEW = 'dashboard:view',
  DASHBOARD_CREATE = 'dashboard:create',
  DASHBOARD_EDIT = 'dashboard:edit',
  DASHBOARD_DELETE = 'dashboard:delete',
  DASHBOARD_SHARE = 'dashboard:share',
  DASHBOARD_PUBLISH = 'dashboard:publish',
  DASHBOARD_UNPUBLISH = 'dashboard:unpublish',

  CHAT_VIEW = 'chat:view',
  CHAT_CREATE = 'chat:create',
  CHAT_EDIT = 'chat:edit',
  CHAT_DELETE = 'chat:delete',
  CHAT_SHARE = 'chat:share',

  AI_USE = 'ai:use',
  AI_ADVANCED = 'ai:advanced',
  AI_TRAIN_MODELS = 'ai:train_models',

  KNOWLEDGE_VIEW = 'knowledge:view',
  KNOWLEDGE_CREATE = 'knowledge:create',
  KNOWLEDGE_EDIT = 'knowledge:edit',
  KNOWLEDGE_DELETE = 'knowledge:delete',
  KNOWLEDGE_SEARCH = 'knowledge:search',
  KNOWLEDGE_MANAGE_LIBRARIES = 'knowledge:manage_libraries',

  EMBED_CREATE = 'embed:create',
  EMBED_MANAGE = 'embed:manage',
  EMBED_VIEW = 'embed:view',

  AUDIT_VIEW = 'audit:view',

  AGENT_USE = 'agent:use',
  AGENT_CONFIGURE = 'agent:configure',

  QUERY_VIEW = 'query:view',
  QUERY_EXECUTE = 'query:execute',
  QUERY_EDIT = 'query:edit',
  QUERY_SAVE = 'query:save',
  QUERY_SHARE = 'query:share',
  QUERY_DELETE = 'query:delete',

  USER_VIEW_PROFILE = 'user:view_profile',
  USER_EDIT_PROFILE = 'user:edit_profile',
  USER_MANAGE_API_KEYS = 'user:manage_api_keys',

  SEMANTIC_VIEW = 'semantic:view',
  SEMANTIC_EDIT = 'semantic:edit',
  SEMANTIC_DELETE = 'semantic:delete',
  SEMANTIC_CERTIFY = 'semantic:certify',

  ONTOLOGY_SEARCH = 'ontology:search',
  ONTOLOGY_EXPAND = 'ontology:expand',
  ONTOLOGY_MANAGE = 'ontology:manage',

  ALERT_VIEW = 'alert:view',
  ALERT_CREATE = 'alert:create',
  ALERT_EDIT = 'alert:edit',
  ALERT_DELETE = 'alert:delete',

  PLANT_VIEW = 'plant:view',
  PLANT_EDIT = 'plant:edit',

  PLUGIN_MANAGE = 'plugin:manage',

  CATALOG_VIEW = 'catalog:view',
  CATALOG_EDIT = 'catalog:edit',
  CATALOG_ADMIN = 'catalog:admin',

  COMPANY_VIEW = 'company:view',
  COMPANY_EDIT = 'company:edit',
  COMPANY_SETUP = 'company:setup',
  COMPANY_EXPORT = 'company:export',
}
