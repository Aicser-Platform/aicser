/**
 * Pages whose code loads only when they open. Fetching it when the pointer reaches the link means the
 * click finds it ready. Each import runs once: the browser and webpack keep the result.
 */
const LOADERS: Record<string, () => Promise<unknown>> = {
  '/chat': () => import('../../ee/chat-page'),
  // Assistants, pipelines and AI decisions open as tabs of AI team, Prepare and Predictions: load both.
  '/agent': () => Promise.all([import('@/ee-lazy/AgentPage'), import('@/ee-lazy/AiAgentsPage')]),
  '/agents': () => Promise.all([import('@/ee-lazy/AgentPage'), import('@/ee-lazy/AiAgentsPage')]),
  '/alerts': () => import('@/ee-lazy/AlertsPage'),
  '/catalog': () => import('@/ee-lazy/CatalogPage'),
  '/pipelines': () => import('@/ee-lazy/PipelinesPage'),
  '/prepare': () => import('@/ee-lazy/PipelinesPage'),
  '/models': () => Promise.all([import('@/ee-lazy/ModelsPage'), import('@/ee-lazy/AIDecisionsPage')]),
  '/ai-decisions': () => Promise.all([import('@/ee-lazy/ModelsPage'), import('@/ee-lazy/AIDecisionsPage')]),
  '/master-data': () => import('@/ee-lazy/MasterDataPage'),
  '/apps': () => import('@/ee-lazy/AppsPage'),
  '/drives': () => import('@/ee-lazy/DrivesPage'),
};

export function preloadRoute(href: string): void {
  LOADERS[href.split('?')[0]]?.().catch(() => undefined); // the click will load it, and report any failure
}
