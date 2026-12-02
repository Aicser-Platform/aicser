/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from 'vitest';
import { buildChatAnalyzeRequestBody } from '../buildAnalyzeRequest';
import { knowledgeScope, setKnowledgeScope } from '../knowledgeScope';

const ask = (kbLibraryIds?: string[]) =>
  buildChatAnalyzeRequestBody({ query: 'q', analysisMode: 'standard', stream: false, kbLibraryIds });

describe('the documents Ask draws on', () => {
  afterEach(() => window.localStorage.clear());

  it('sends the chosen scope only when no library is picked for the question', () => {
    expect(ask()).not.toHaveProperty('knowledge_scope');
    setKnowledgeScope('project');
    expect(knowledgeScope()).toBe('project');
    expect(ask()).toMatchObject({ knowledge_scope: 'project' });
    expect(ask(['lib-1'])).not.toHaveProperty('knowledge_scope');
    window.localStorage.setItem('aicser.knowledge.scope', 'everything');
    expect(knowledgeScope()).toBe('');
  });
});
