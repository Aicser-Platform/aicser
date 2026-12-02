/**
 * Which documents Ask draws on when none are picked: "me" (my own libraries and mirrored folders), "project"
 * (this project's), "organization" (every library I can open), or "" (only what's picked). Remembered per browser;
 * sent with every question (server: kb_context.sources_in_scope). Synced files still follow their source's
 * permissions, and private notes stay their owner's, whatever the scope.
 */
export type KnowledgeScope = '' | 'me' | 'project' | 'organization';
export const KNOWLEDGE_SCOPES: KnowledgeScope[] = ['', 'me', 'project', 'organization'];

const KEY = 'aicser.knowledge.scope';
export const KNOWLEDGE_SCOPE_EVENT = 'aicser:knowledge-scope';

export function knowledgeScope(): KnowledgeScope {
  try {
    const v = (typeof window !== 'undefined' && window.localStorage.getItem(KEY)) || '';
    return (KNOWLEDGE_SCOPES as string[]).includes(v) ? (v as KnowledgeScope) : '';
  } catch {
    return '';
  }
}

export function setKnowledgeScope(scope: KnowledgeScope): void {
  try {
    window.localStorage.setItem(KEY, scope);
  } catch {
    // per browser only
  }
  window.dispatchEvent(new CustomEvent(KNOWLEDGE_SCOPE_EVENT, { detail: scope }));
}
