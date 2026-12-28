import { aiFailure } from '@/lib/ai/failure';
import { appLocale } from '@/lib/i18n/appLocale';
/**
 * Utility to convert technical backend messages to user-friendly messages
 */

export function makeMessageUserFriendly(message: string): string {
  if (!message) return 'Processing your request...';

  // Convert technical terms to user-friendly language
  const replacements: Array<[RegExp, string]> = [
    // Technical process names - make them conversational
    [/nl2sql/gi, 'query preparation'],
    [/via LLM/gi, ''],
    [/Chart and insights generated via LLM/gi, 'Chart and insights ready'],
    [/generated via LLM/gi, 'created'],
    [/SQL generation/gi, 'Preparing your data request'],
    [/SQL validated/gi, 'Request verified'],
    [/SQL execution/gi, 'Getting your data'],
    [/query execution/gi, 'Getting your data'],
    [/query executed/gi, 'Data ready'],
    [/results validated/gi, 'Results checked'],
    [/generate_chart/gi, 'Drawing chart'],
    [/generate_insights/gi, 'Finding insights'],
    [/unified_chart_insights/gi, 'Creating visuals'],
    [/route_query/gi, 'Understanding your question'],
    [/sql_validated/gi, 'Request verified'],
    [/execute_query/gi, 'Getting data'],
    [/Executing SQL query/gi, 'Getting your data'],
    [/validate_results/gi, 'Checking results'],
    [/SQL query/gi, 'query'],
    [/\bSQL\b/g, 'query'],
    [/\bDB\b/g, 'database'],
    [/\bLLM\b/g, 'AI'],
    [/\bworkflow\b/gi, 'process'],
    [/\bnode\b/gi, 'step'],

    // Error messages - make them friendlier
    [/rate limit|rate_limit|429/gi, 'AI is in high demand right now. Please try again in a moment'],
    [/statement timeout|canceling statement|query timeout|warehouse timeout|execution timeout/gi, 'This query took too long on your data warehouse — try a narrower date range or a simpler question'],
    [/timeout|timed out|deadline exceeded/gi, 'The AI took too long — try again in a moment'],
    [/ClickHouse HTTP query failed/gi, 'Could not get data'],
    [/Syntax error/gi, 'Request format issue'],
    [/DB::Exception/gi, 'Data error'],
    [/SYNTAX_ERROR/gi, 'Format error'],
    [/Unmatched parentheses/gi, 'Request formatting issue'],
    [/failed at position/gi, 'issue at position'],
    [/Query execution failed/gi, 'Could not get data'],
    [/NameError/gi, 'Configuration issue'],
    [/is not defined/gi, 'setup issue'],
    [/Workflow failed/gi, 'Something went wrong'],
    [/Node error/gi, 'Step error'],
    [/No SQL query to validate/gi, "I couldn't generate a query for this question"],
    [/No query to validate/gi, "I couldn't generate a query for this question"],
    [/SQL query contains invalid pattern/gi, "I couldn't generate a valid query"],
    [/placeholder SQL/gi, 'query'],
    [/The AI agent needs access/gi, 'The query needs'],
    [/the AI agent could not/gi, "I couldn't"],

    // Progress messages - more conversational
    [/Initializing workflow/gi, 'Getting started'],
    [/Starting workflow/gi, 'Getting started'],
    [/Processing\.\.\./gi, 'Working on it'],
    [/Completed/gi, 'Done'],
  ];

  let friendlyMessage = message;

  // Apply replacements
  for (const [pattern, replacement] of replacements) {
    friendlyMessage = friendlyMessage.replace(pattern, replacement);
  }

  // Clean up extra horizontal spaces but PRESERVE newlines (critical for markdown formatting)
  friendlyMessage = friendlyMessage
    .replace(/[^\S\n]+/g, ' ')           // Collapse only horizontal whitespace (spaces/tabs), keep \n
    .replace(/\n{3,}/g, '\n\n')          // Limit consecutive blank lines to max 2
    .replace(/[ \t]*:[ \t]*/g, ': ')     // Normalize spacing around colons (horizontal only)
    .trim();

  // Safety net: the replacements above are a fixed list of known patterns -
  // not exhaustive, and this function is the one place any error string from
  // anywhere (a backend response, a network failure, an unexpected
  // client-side exception) ultimately passes through before reaching the
  // chat bubble. A raw Python/JS exception class name, stack frame, or file
  // path that doesn't match any pattern above would otherwise be shown
  // almost verbatim, just re-capitalized.
  if (/\b(traceback|stack ?trace|at line \d|file "|raise |assert |keyerror|typeerror|valueerror|attributeerror|importerror|nameerror|runtimeerror|nullpointer(?:exception)?|__init__|0x[0-9a-f]{4}|class '|exception:)/i.test(friendlyMessage)) {
    return 'Something went wrong on our end. Please try again, or rephrase your question.';
  }

  // Capitalize first letter
  if (friendlyMessage.length > 0) {
    friendlyMessage = friendlyMessage.charAt(0).toUpperCase() + friendlyMessage.slice(1);
  }

  return friendlyMessage || 'Processing your request...';
}

export function makeProgressMessageUserFriendly(
  stage: string,
  message?: string
): string {
  const stageMessages: Record<string, string> = {
    'start': 'Getting started...',
    'initializing': 'Getting ready...',
    'route_query': 'Reading your question...',
    'nl2sql': 'Preparing your query...',
    'nl2sql_complete': 'Query ready!',
    'validate_sql': 'Double-checking...',
    'sql_validated': 'All good!',
    'execute_query': 'Fetching your data...',
    'query_executed': 'Data retrieved!',
    'post_query_evaluation': 'Checking your results…',
    'post_query_approved': 'Building your chart and insights…',
    'analytics_render': 'Building your chart and insights…',
    'chart_ready': 'Chart ready — writing insights…',
    'query_result_ready': 'Data ready — building chart and insights…',
    'chart_building': 'Drawing your chart…',
    'insight_synthesis': 'Writing insights…',
    'validate_results': 'Reviewing results...',
    'results_validated': 'Results look great!',
    'generate_chart': 'Drawing your chart...',
    'generate_insights': 'Finding key insights...',
    'unified_chart_insights': 'Creating visuals and insights...',
    'deep_file_analysis': 'Analyzing in detail...',
    'deep_analysis_profiling': 'Understanding your data structure...',
    'deep_analysis_planning': 'Planning the best approach...',
    'deep_analysis_execution': 'Running analysis...',
    'deep_analysis_synthesis': 'Putting it all together...',
    'deep_analysis_complete': 'All done!',
    'dashboard_schema_analysis': 'Analyzing your data schema…',
    'dashboard_llm_planning': 'Designing dashboard layout…',
    'dashboard_create_shell': 'Creating dashboard…',
    'dashboard_create_widgets': 'Building widgets…',
    'dashboard_prefetch_data': 'Loading chart data…',
    'dashboard_generation_complete': 'Dashboard ready!',
    'report_planning': 'Planning report sections…',
    'report_execution': 'Building report sections…',
    'rag_retrieval': 'Searching your documents…',
    'complete': 'Complete!',
  };

  const stageMessage = stageMessages[stage] || 'Working on it...';

  // Generic pre-first-stage text ("Starting analysis...", "Starting workflow...")
  // carries no information beyond "the run has begun" — none of makeMessageUserFriendly's
  // replacements below target it (it's not a technical term to translate), so it was
  // passing straight through as raw backend copy instead of the friendly stage label
  // that already exists for exactly this moment, showing up as a redundant second line
  // wherever loadingMessage/rotatingMessage is rendered.
  //
  // Same problem, different shape: advance_plan_step's (graph_state.py) own
  // plan-aware progress text is "Step {n}/{total}: {label}" — internal
  // checklist framing, not written for an end user, and (like the generic
  // start text) has no technical jargon for makeMessageUserFriendly's
  // replacements to catch, so it also sailed straight through verbatim.
  // Live-reproduced: "Step 2/7: Preparing your data query" rendered as a
  // bare line as soon as the supervisor's routing decision landed (the
  // "understand" plan step completing triggers this for the very next
  // step), well before the nl2sql stage had anything of its own to show.
  // Plan-aware backend text used to be "Step {n}/{total}: {label}". Keep the
  // label (that's the useful part) and drop the checklist prefix.
  const unwrapPlanStepPrefix = (msg: string): string => {
    const match = msg.trim().match(/^step\s+\d+\s*\/\s*\d+\s*:\s*(.+)$/i);
    return match?.[1]?.trim() || msg;
  };

  const isGenericStartMessage = (msg: string): boolean => {
    const lower = msg.trim().toLowerCase();
    return (
      lower === '' ||
      lower === 'start' ||
      /^(starting|beginning)\b/.test(lower)
    );
  };

  const isInternalQualityMessage = (msg: string): boolean =>
    /data quality verified/i.test(msg);

  // If message is provided, not a duplicate of stage message, and not just a
  // generic "starting..." phrase, use it
  if (
    message &&
    message.trim() &&
    !isGenericStartMessage(unwrapPlanStepPrefix(message)) &&
    !isInternalQualityMessage(message)
  ) {
    const friendlyMessage = makeMessageUserFriendly(unwrapPlanStepPrefix(message));
    // Avoid duplicate: if message is same as stage message, use stage message only
    if (friendlyMessage.toLowerCase() === stageMessage.toLowerCase()) {
      return stageMessage;
    }
    return friendlyMessage;
  }

  return stageMessage;
}

/** Get actionable guidance based on error code; optional analyticsType for mode-specific suggestions */
export function getErrorGuidance(
  errorCode: string | null | undefined,
  query?: string,
  analyticsType?: string | null
): { message: string; suggestions: string[] } {
  const errorGuidance: Record<string, { message: string; suggestions: string[] }> = {
    'SQL_EMPTY': {
      message: "I couldn't generate a query from your question.",
      suggestions: [
        'Try being more specific, e.g., "Show total sales by month"',
        'Include a metric (count, sum, average) and a dimension (by region, by date)',
        'Check that your data source is connected'
      ]
    },
    'QUERY_EMPTY': {
      message: "The query ran but returned no results.",
      suggestions: [
        'Try broadening your filters or date range',
        'Check if the data exists for the criteria you specified',
        'Ask "What data is available?" to explore'
      ]
    },
    'LLM_SERVICE_UNAVAILABLE': {
      message: "I couldn't reach the AI service just now.",
      suggestions: [
        'Wait a moment and try again',
        'Try a simpler question',
        'Your data is safe and unaffected'
      ]
    },
    'LLM_TIMEOUT': {
      message: "The AI took too long to respond.",
      suggestions: [
        'Try a simpler question first',
        'Break complex questions into smaller parts',
        'Try again in a moment'
      ]
    },
    'QUERY_TIMEOUT': {
      message: "This query took too long on your data warehouse.",
      suggestions: [
        'Try a narrower date range or fewer tables',
        'Ask for a simpler aggregation first',
        'Check with an admin if warehouse compute is constrained'
      ]
    },
    'LLM_PARSE_FAILURE': {
      message: "I had trouble processing the AI response.",
      suggestions: [
        'Your data is still available below',
        'Try asking a follow-up question for more details',
        'The visualization may be limited'
      ]
    },
    'LLM_API_ERROR': {
      message: "The AI service encountered an issue.",
      suggestions: [
        'Your analysis is still available using rule-based methods',
        'Try again for more detailed insights',
        'Check the visualization below'
      ]
    },
    'ANALYSIS_FAILED': {
      message: "I couldn't complete the full analysis.",
      suggestions: [
        'Rephrase your question with clearer intent',
        'Specify what metric you want to see',
        'Try: "Show me [metric] by [dimension]"'
      ]
    },
    'PARTIAL_SUCCESS': {
      message: "Analysis completed with some limitations.",
      suggestions: [
        'The main results are available below',
        'Ask a follow-up question for more details',
        'Check the insights section'
      ]
    },
    'RECOVERED_WITH_FALLBACK': {
      message: "I completed the analysis using an alternative approach.",
      suggestions: [
        'Your results are ready below',
        'Ask follow-up questions for more insight',
        'The visualization is generated from your data'
      ]
    },
    'CONNECTION_ERROR': {
      message: "Could not connect to your data source.",
      suggestions: [
        'Check your data source connection settings',
        'Verify the database is accessible',
        'Try reconnecting the data source'
      ]
    },
    'CRITICAL_FAILURE': {
      message: "I encountered an issue processing your request.",
      suggestions: [
        'Try rephrasing your question',
        'Check your data source connection',
        'Contact support if this persists'
      ]
    },
    'SQL_CORRECTION_FAILED': {
      message: "I couldn't automatically fix the query for this question.",
      suggestions: [
        'Rephrase your question — different wording can lead the AI to a different table or column',
        'Check that the metric and time period you mean actually exist in this data source',
        'Try a simpler version of the question first, then add detail back in'
      ]
    },
    'UNIFIED_NODE_CRITICAL': {
      message: "Analysis encountered an unexpected issue.",
      suggestions: [
        'Your data may still be available',
        'Try a simpler question first',
        'Contact support if this continues'
      ]
    },
    'PREP_PHASE_FAILURE': {
      message: "I couldn't prepare the analysis.",
      suggestions: [
        'Check that your data source is connected',
        'Try asking about specific data you want to see',
        'Refresh and try again'
      ]
    },
    'rate_limit_exceeded': {
      message: 'AI is in high demand right now. Please try again in a moment, or use your own provider key.',
      suggestions: ['If you ask many questions in a row, one at a time is quicker']
    },
    'TIMEOUT': {
      message: "The request took too long to complete.",
      suggestions: [
        'Try a simpler or more specific question',
        'Try again in a moment',
        'Check your connection'
      ]
    },
    'llm_timeout': {
      message: "The AI took too long to respond.",
      suggestions: [
        'Try a simpler question first',
        'Break complex questions into smaller parts',
        'Try again in a moment'
      ]
    },
    'query_timeout': {
      message: "This query took too long on your data warehouse.",
      suggestions: [
        'Try a narrower date range or fewer tables',
        'Ask for a simpler aggregation first',
        'Check with an admin if warehouse compute is constrained'
      ]
    },
    'connection_timeout': {
      message: "The connection took too long.",
      suggestions: [
        'Check your network and try again',
        'Try again in a moment'
      ]
    }
  };

  let guidance = errorGuidance[errorCode || ''] || {
    message: "I ran into an unexpected issue — but your data is safe.",
    suggestions: ['Try rephrasing your question', 'Check your data source connection', 'Try a simpler question first']
  };

  // Mode-specific hints only for analysis/query-related failures (not connection, timeout, etc.)
  const analysisRelatedCodes = ['PREDICTIVE_INSUFFICIENT_DATA', 'ANALYSIS_FAILED', 'QUERY_EMPTY', 'SQL_EMPTY', ''];
  const isAnalysisRelated = !errorCode || analysisRelatedCodes.includes(errorCode || '');
  const mode = (analyticsType || '').toLowerCase();
  if (isAnalysisRelated && mode === 'predictive') {
    guidance = {
      message: guidance.message,
      suggestions: [
        'Try a question with a clear time dimension (e.g. daily or monthly)',
        'Include at least several periods of history for forecasting',
        'Ask for a metric that has enough historical data'
      ]
    };
  } else if (isAnalysisRelated && mode === 'diagnostic') {
    guidance = {
      message: guidance.message,
      suggestions: [
        'Ensure your data has categorical breakdown columns (region, product, etc.)',
        'Ask "why did [metric] change?" with a clear metric and time range',
        'Include a dimension to compare (e.g. by segment or period)'
      ]
    };
  } else if (isAnalysisRelated && mode === 'prescriptive') {
    guidance = {
      message: guidance.message,
      suggestions: [
        'Specify a metric to optimize (e.g. revenue, cost) and a lever (e.g. by channel)',
        'Ask "how can I improve [metric]?" with clear objectives',
        'Include at least one dimension you can adjust (budget, allocation)'
      ]
    };
  }

  return guidance;
}

/** 
 * Generate adaptive AI response message based on execution metadata 
 * Hides technical details while showing contextual, user-friendly responses
 */
export function generateAdaptiveAIMessage(
  executionMetadata: Record<string, any> | null | undefined,
  query: string,
  hasChart: boolean,
  hasInsights: boolean,
  hasResults: boolean,
  hasSql: boolean
): { message: string; showNotice: boolean; noticeType: 'info' | 'warning' | 'success' } {
  const errorCode = executionMetadata?.error_code;
  const generationMethod = executionMetadata?.generation_method;
  const executiveSummary = executionMetadata?.executive_summary;
  const execStatus = executionMetadata?.status;
  const warnings = executionMetadata?.warnings;
  const zeroRowWarning =
    Array.isArray(warnings) &&
    warnings.some((w: unknown) => typeof w === 'string' && /0\s+rows/i.test(w));

  // Start with executive summary if available
  let message = executiveSummary ? String(executiveSummary).trim() : '';
  let showNotice = false;
  let noticeType: 'info' | 'warning' | 'success' = 'info';

  // Empty result sets: surface clearly instead of generic "Process complete"
  if (
    !message &&
    !errorCode &&
    (execStatus === 'degraded_zero_rows' || zeroRowWarning)
  ) {
    message =
      'The query ran successfully but returned no matching rows for that question (empty result). Try widening the date range or relaxing filters, or ask what tables and columns are available.';
    return { message, showNotice: true, noticeType: 'warning' };
  }

  // Check for success conditions first
  if (!errorCode && generationMethod !== 'rule_based_fallback' && generationMethod !== 'critical_fallback') {
    // Full LLM success - use the message as-is (prefer executive summary)
    if (!message) {
      // Build a dynamic summary based on what was produced
      const parts: string[] = [];
      if (hasChart) parts.push('a visualization');
      if (hasInsights) parts.push('key insights');
      if (hasResults && !hasChart && !hasInsights) parts.push('the data');
      if (parts.length > 0) {
        message = `Here's ${parts.join(' and ')} for your question.`;
      } else if (hasSql) {
        message =
          'I generated a query from your question — review the SQL and outcome below. If results look wrong, rephrase the question or check dates and filters.';
      } else {
        message = `Process complete — take a look.`;
      }
    }
    noticeType = 'success';
    return { message, showNotice: false, noticeType };
  }

  // Handle partial success and recovery scenarios
  if (errorCode === 'PARTIAL_SUCCESS' || errorCode === 'RECOVERED_WITH_FALLBACK') {
    if (!message) {
      if (hasChart || hasInsights || hasResults) {
        const parts: string[] = [];
        if (hasChart) parts.push('visualization');
        if (hasInsights) parts.push('insights');
        if (hasResults && !hasChart && !hasInsights) parts.push('data');
        message = `Here's what I found — your ${parts.join(' and ')} ${parts.length === 1 ? 'is' : 'are'} ready below.`;
      } else {
        message = `I completed the analysis, though some parts were limited. Try refining your question for richer results.`;
      }
    }
    showNotice = !hasChart && !hasInsights && !hasResults;
    noticeType = hasChart || hasInsights || hasResults ? 'info' : 'warning';
    return { message, showNotice, noticeType };
  }

  // Handle rule-based fallback (LLM failed but we have content)
  if (generationMethod === 'rule_based_fallback' || generationMethod === 'llm_lite_fallback') {
    if (!message) {
      if (hasChart || hasInsights || hasResults) {
        const parts: string[] = [];
        if (hasChart) parts.push('chart');
        if (hasInsights) parts.push('insights');
        if (hasResults && !hasChart && !hasInsights) parts.push('query results');
        message = `Your ${parts.join(' and ')} ${parts.length === 1 ? 'is' : 'are'} ready — take a look below.`;
      } else {
        message = `Analysis complete. Try adding more detail to your question for richer visualizations and insights.`;
      }
    }
    showNotice = false;
    noticeType = 'info';
    return { message, showNotice, noticeType };
  }

  // Handle critical failures
  if (generationMethod === 'critical_fallback' || errorCode === 'CRITICAL_FAILURE' || errorCode === 'UNIFIED_NODE_CRITICAL') {
    const guidance = getErrorGuidance(errorCode, query);
    if (!message) {
      message = guidance.message;
      // Add context about what is available
      if (hasResults || hasSql) {
        message += ' However, I was able to retrieve some data for you.';
      }
    }
    showNotice = true;
    noticeType = 'warning';
    return { message, showNotice, noticeType };
  }

  // Handle specific error codes
  if (errorCode) {
    const guidance = getErrorGuidance(errorCode, query);
    if (!message) {
      // Full content (chart + insights or results): show success, not "minor hurdle"
      const hasFullContent = hasChart && (hasInsights || hasResults);
      if (hasFullContent) {
        message = `Here are your results — explore the chart and findings below.`;
      } else if (hasChart || hasInsights || hasResults) {
        message = `Your results are ready below — some optional steps were skipped.`;
      } else {
        message = guidance.message;
      }
    }
    showNotice = !hasChart && !hasInsights && !hasResults;  // Only show notice if no content
    noticeType = (hasChart || hasInsights || hasResults) ? 'info' : 'warning';
    return { message, showNotice, noticeType };
  }

  // Default case - no error, no specific generation method
  if (!message) {
    if (hasChart || hasInsights || hasResults) {
      message = `Here are your results — scroll down to explore.`;
    } else {
      message = `Analysis complete. Ask a follow-up question to dig deeper.`;
    }
  }

  return { message, showNotice: false, noticeType: 'success' };
}

export function makeErrorMessageUserFriendly(error: string, context?: {
  stage?: string;
  query?: string;
  errorCode?: string;
}): string {
  if (!error) return 'Something went wrong — try again, or rephrase your question.';

  // If we have an error code, provide actionable guidance
  if (context?.errorCode) {
    const guidance = getErrorGuidance(context.errorCode, context.query);
    return `${guidance.message} ${guidance.suggestions[0] || ''}`;
  }

  // Handle JSON error responses
  let errorMessage = error;
  try {
    // Try to parse if it's a JSON string
    if (error.startsWith('{') || error.includes('"error"') || error.includes('"message"')) {
      const parsed = typeof error === 'string' ? JSON.parse(error) : error;
      if (parsed.error || parsed.message) {
        errorMessage = parsed.message || parsed.error || error;

        // Handle validation errors specifically
        if (parsed.error === 'validation_error' && parsed.details && Array.isArray(parsed.details)) {
          const validationIssues = parsed.details.map((d: any) => {
            if (d.loc && Array.isArray(d.loc)) {
              const field = d.loc[d.loc.length - 1];
              return `${field}: ${d.msg || 'Invalid value'}`;
            }
            return d.msg || 'Invalid input';
          }).join(', ');
          return `Please check your input: ${validationIssues}. Please try again with valid information.`;
        }
      }
    }
  } catch (e) {
    // Not JSON, use as-is
  }

  // Handle HTTP error format: "Backend error: 422 - {...}"
  if (errorMessage.includes('Backend error:')) {
    const match = errorMessage.match(/Backend error:\s*\d+\s*-\s*(.+)/);
    if (match && match[1]) {
      try {
        const parsed = JSON.parse(match[1]);
        if (parsed.error === 'validation_error' && parsed.details) {
          const validationIssues = parsed.details.map((d: any) => {
            if (d.loc && Array.isArray(d.loc)) {
              const field = d.loc[d.loc.length - 1];
              return `${field}: ${d.msg || 'Invalid value'}`;
            }
            return d.msg || 'Invalid input';
          }).join(', ');
          return `Please check your input: ${validationIssues}. Please try again with valid information.`;
        }
        if (parsed.message) {
          errorMessage = parsed.message;
        }
      } catch (e) {
        // Continue with original error
      }
    }
  }

  // AI service failures read the same as on Aicser Desktop (src/lib/ai/failure.ts): busy, the key's limit, a model
  // that isn't offered, too much to read, a declined request. Warehouse timeouts and sign-in are handled below/elsewhere.
  const ai = aiFailure(errorMessage, { source: 'aicser' });
  if (['busy', 'limit', 'model', 'too_long', 'declined'].includes(ai.kind)) return ai.text;

  // Pipeline manages the source but Silver/Gold is not ready yet
  if (
    /has not produced Silver\/Gold/i.test(errorMessage) ||
    /LakehouseNotReady/i.test(errorMessage) ||
    /pipeline manages this source but/i.test(errorMessage)
  ) {
    return (
      'This source is managed by a pipeline that has not finished its first successful run yet. ' +
      'Open Pipelines, run it once, then ask again — Ask reads the cleansed lakehouse tables, not the live database.'
    );
  }

  // Extract user-friendly error message
  let friendlyError = makeMessageUserFriendly(errorMessage);

  // Add context if available
  if (context?.stage) {
    const stageName = makeProgressMessageUserFriendly(context.stage);
    friendlyError = `Error during ${stageName.toLowerCase()}: ${friendlyError}`;
  }

  // Remove technical details that users don't need
  friendlyError = friendlyError
    .replace(/File ".*?"/g, '')
    .replace(/line \d+/gi, '')
    .replace(/\(version.*?\)/gi, '')
    .replace(/\(official build\)/gi, '')
    .replace(/Backend error:\s*\d+\s*-\s*/gi, '')
    .replace(/validation_error/gi, 'Input validation')
    .replace(/string_type/gi, 'text field')
    .replace(/Input should be a valid string/gi, 'Please provide valid text')
    .replace(/url.*?pydantic/gi, '')
    .trim();

  // Ensure it's a complete sentence
  if (!friendlyError.endsWith('.') && !friendlyError.endsWith('!') && !friendlyError.endsWith('?')) {
    friendlyError += '.';
  }

  return friendlyError || 'Something went wrong on my end — try again, or rephrase your question.';
}

/** Resolve SQL from a message. Canonical: sql_query/sqlQuery or execution_metadata.sql_query. Fallback: extract from ```sql blocks in content (legacy). */
export function getResolvedSql(msg: any): string {
  if (!msg) return '';
  const looksTruncated = (s: string): boolean => {
    const t = (s || '').trim();
    if (!t) return true;
    const u = t.toUpperCase();
    if (u.includes('SELECT') && !u.includes('FROM')) return true;
    if ((t.match(/\(/g) || []).length !== (t.match(/\)/g) || []).length) return true;
    if ((t.match(/'/g) || []).length % 2 !== 0 || (t.match(/"/g) || []).length % 2 !== 0) return true;
    if (/[,(=+\-/*]\s*$/.test(t)) return true;
    if (/\bdate_trunc\s*\(\s*'[^']+'\s*\)/i.test(t)) return true;
    if (/\bdate_trunc\s*\(\s*'[^']+'\s*,\s*\)/i.test(t)) return true;
    return false;
  };
  const meta = getExecutionMetadata(msg);
  const sql =
    msg.sqlQuery ??
    msg.sql_query ??
    meta?.sql_query ??
    msg.partial_results?.sql_query ??
    '';
  const trimmed = typeof sql === 'string' ? sql.trim() : (sql != null ? String(sql).trim() : '');
  if (trimmed && !looksTruncated(trimmed)) return trimmed;
  // Fallback: extract from message content when backend stored SQL in text (e.g. history or legacy)
  const contentSources = [msg.answer, msg.content, msg.message, msg.narration, msg.analysis].filter(Boolean) as string[];
  for (const content of contentSources) {
    if (typeof content === 'string' && content.includes('```sql')) {
      const match = content.match(/```sql\s*([\s\S]*?)```/i);
      if (match?.[1]) {
        const candidate = match[1].trim();
        if (candidate && !looksTruncated(candidate)) return candidate;
      }
    }
  }
  return '';
}

/** Resolve execution metadata from a message. Canonical: execution_metadata/executionMetadata. */
export function getExecutionMetadata(msg: any): Record<string, any> | null {
  if (!msg) return null;
  const meta =
    msg.executionMetadata ??
    msg.execution_metadata ??
    msg.partial_results?.execution_metadata ??
    msg.ai_metadata?.execution_metadata ??
    null;
  return meta && typeof meta === 'object' ? meta : null;
}

/**
 * Resolve the sandboxed analysis code the agent kernel generated and ran for an
 * execute_analysis step (see server/ee/modules/ai/kernel/code_analysis_capability.py),
 * so a user can see exactly what ran instead of just a generic step label. Checks the
 * same set of casing/nesting variants as getResolvedSql, since raw API response
 * objects are sometimes rendered before being mapped onto the strict IChatMessage shape.
 */
export function getAnalysisCode(msg: any): string {
  if (!msg) return '';
  const code =
    msg.analysisCode ??
    msg.analysis_code ??
    msg.metadata?.analysis_code ??
    msg.ai_metadata?.analysis_code ??
    '';
  return typeof code === 'string' ? code.trim() : '';
}

/** Resolve the sandboxed execute_analysis result (see getAnalysisCode). May be any JSON-serializable value. */
export function getAnalysisOutput(msg: any): unknown {
  if (!msg) return undefined;
  return (
    msg.analysisOutput ??
    msg.analysis_output ??
    msg.metadata?.analysis_output ??
    msg.ai_metadata?.analysis_output ??
    undefined
  );
}

const INSIGHT_TITLE_GENERIC = /^Insight\s+\d+$/i;
const REC_TITLE_GENERIC = /^Recommendation\s+\d+$/i;
/** Hardcoded non-answer titles to replace with a neutral summary label */
const INSIGHT_TITLE_HARDCODED = /^(Data\s+Analysis\s+Complete|Analysis\s+Complete)$/i;
const INSIGHT_TITLE_SNAKE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/;
const INSIGHT_TITLE_TOTAL_ROWS = /^total rows$/i;

function humanizeSnakeTitle(title: string): string {
  if (!INSIGHT_TITLE_SNAKE.test(title)) return title;
  const spaced = title.replace(/_/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** Fallback only: derive display label from description when backend sent generic title (e.g. "Insight 1"). */
function deriveShortTitle(text: string, maxLen: number = 56): string {
  if (!text || typeof text !== 'string') return '';
  const t = text.trim();
  if (!t) return '';
  const firstSentence = t.match(new RegExp(`^[^.!?\\n]{1,${maxLen + 10}}[.!?]?`));
  if (firstSentence) {
    const s = firstSentence[0].trim().replace(/[.!?]+$/, '').trim();
    if (s.length <= maxLen + 5) return s || t.slice(0, maxLen).trim();
  }
  return t.length <= maxLen ? t : t.slice(0, maxLen).trim() + '…';
}

/** True when two text blocks say the same thing (avoid duplicate narrative + insight blocks). */
export function narrativesAreDuplicate(main: string, secondary: string): boolean {
  const x = (main || '').replace(/\s+/g, ' ').trim();
  const y = (secondary || '').replace(/\s+/g, ' ').trim();
  if (!x || !y) return false;
  if (x === y) return true;
  if (x.length >= 60 && y.length >= 60 && (x.includes(y) || y.includes(x))) return true;
  return false;
}

function tryParseLooseObject(input: string): Record<string, unknown> | null {
  const trimmed = input.trim();
  if (!trimmed.startsWith('{') && !trimmed.includes("'type'") && !trimmed.includes('"type"')) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    try {
      const jsonish = trimmed
        .replace(/'/g, '"')
        .replace(/\bNone\b/g, 'null')
        .replace(/\bTrue\b/g, 'true')
        .replace(/\bFalse\b/g, 'false');
      const parsed = JSON.parse(jsonish);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
}

const LOOSE_OBJECT_STRING_KEYS = ['title', 'description', 'content', 'text', 'message'] as const;

/** If a string field holds a loose object, merge it into the parent (insight/rec payloads). */
function mergeParsedStringFields(o: Record<string, unknown>): Record<string, unknown> {
  for (const key of LOOSE_OBJECT_STRING_KEYS) {
    const val = o[key];
    if (typeof val === 'string') {
      const parsed = tryParseLooseObject(val);
      if (parsed) return { ...o, ...parsed };
    }
  }
  return o;
}

/** Normalize backend insight payloads (stringified dicts, snake_case, generic titles). */
export function normalizeInsightInput(insight: unknown): Record<string, unknown> {
  if (insight == null) return {};
  if (typeof insight === 'string') {
    const parsed = tryParseLooseObject(insight);
    if (parsed) return normalizeInsightInput(parsed);
    return { title: insight };
  }
  if (typeof insight !== 'object' || Array.isArray(insight)) {
    return { title: String(insight) };
  }
  return mergeParsedStringFields({ ...(insight as Record<string, unknown>) });
}

const INSIGHT_TITLE_ITEM = /^Item\s+\d+$/i;

/** Format query table cells for human-readable numbers (avoid float noise). */
export function formatTableCellValue(value: unknown): string {
  if (value == null) return '—';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return String(value);
    if (Number.isInteger(value)) return value.toLocaleString();
    const abs = Math.abs(value);
    if (abs >= 1000) return value.toLocaleString(undefined, { maximumFractionDigits: 2 });
    if (abs >= 1) return value.toLocaleString(undefined, { maximumFractionDigits: 2 });
    return value.toLocaleString(undefined, { maximumSignificantDigits: 4 });
  }
  if (typeof value === 'object') return JSON.stringify(value);
  const text = String(value);
  return formatIsoDateTime(text) ?? text;
}

const ISO_DATE_TIME = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;

/**
 * A SQL timestamp as people read it: "2026-12-07T10:14:31.529130+00:00" → "Dec 7, 2026, 5:14 PM" (in the reader's
 * time zone); a midnight with no zone is a plain date ("Dec 7, 2026"). Anything else is left as it is (null).
 */
export function formatIsoDateTime(text: string): string | null {
  const m = ISO_DATE_TIME.exec(text.trim());
  if (!m) return null;
  const [, day, hh, mm, zone] = m;
  if (!zone && hh === '00' && mm === '00') {
    const d = new Date(`${day}T00:00:00`);
    return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString(appLocale(), { year: 'numeric', month: 'short', day: 'numeric' });
  }
  const d = new Date(text.trim().replace(' ', 'T').replace(/(\.\d{3})\d+/, '$1'));
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export type ChartConfidenceLevel = 'high' | 'medium' | 'low';

export function chartConfidenceLevel(overall: number): ChartConfidenceLevel {
  if (overall >= 0.8) return 'high';
  if (overall >= 0.5) return 'medium';
  return 'low';
}

/** Insight: use LLM title + WHAT/SO WHAT/NOW WHAT structure; fallback to description. */
export function makeInsightFriendly(insight: string | { title?: string; description?: string; what?: string; so_what?: string; now_what?: string; business_value?: string; confidence?: number }): { title: string; description: string | null; what: string | null; soWhat: string | null; nowWhat: string | null; businessValue: string | null; confidencePct: number | null } {
  const normalized = normalizeInsightInput(insight);
  const rawTitle = String(normalized.title || normalized.what || normalized.description || '').trim();
  const desc = normalized.description ? String(normalized.description).trim() : '';
  const what = normalized.what ? String(normalized.what).trim() : null;
  const soWhat = normalized.so_what ? String(normalized.so_what).trim() : null;
  const nowWhat = normalized.now_what ? String(normalized.now_what).trim() : null;
  const businessValue = normalized.business_value ? String(normalized.business_value).trim() : null;
  const confidence = normalized.confidence != null ? normalized.confidence : null;
  const confidencePctRaw = normalized.confidence_pct != null ? normalized.confidence_pct : null;
  const confidencePct =
    confidence != null && typeof confidence === 'number'
      ? Math.min(100, Math.max(0, Math.round(confidence * 100)))
      : confidencePctRaw != null && typeof confidencePctRaw === 'number'
        ? Math.min(100, Math.max(0, Math.round(Number(confidencePctRaw))))
        : null;

  // Build description: prefer structured what/so_what/now_what, fallback to flat description
  let description: string | null = null;
  if (what || soWhat || nowWhat) {
    const parts: string[] = [];
    if (what) parts.push(what);
    if (soWhat) parts.push(soWhat);
    if (nowWhat) parts.push(nowWhat);
    description = parts.join('. ') + '.';
  } else if (desc) {
    description = desc;
  }

  let title = rawTitle || 'Key finding';
  const wasSnakeOrDump = INSIGHT_TITLE_SNAKE.test(title) || INSIGHT_TITLE_TOTAL_ROWS.test(title);
  title = humanizeSnakeTitle(title);
  if ((INSIGHT_TITLE_GENERIC.test(title) || INSIGHT_TITLE_ITEM.test(title)) && (what || desc)) {
    title = deriveShortTitle(what || desc) || title;
  }
  if (INSIGHT_TITLE_HARDCODED.test(title)) {
    title = (what || desc) ? deriveShortTitle(what || desc) || 'Results summary' : 'Results summary';
  }
  if (INSIGHT_TITLE_TOTAL_ROWS.test(title)) {
    title = (what || desc) ? deriveShortTitle(what || desc) || 'Results' : 'Results';
  }
  if (title.startsWith('{') || title.includes("'type'")) {
    title = deriveShortTitle(what || soWhat || nowWhat || desc) || 'Key finding';
  }
  return {
    title,
    description: description?.trim() || null,
    what,
    soWhat,
    nowWhat,
    businessValue,
    confidencePct: wasSnakeOrDump ? null : confidencePct
  };
}

/** Single-line text used for narrative dedup against insight cards. */
export function combineInsightFriendlyText(friendly: {
  title: string;
  description: string | null;
  what: string | null;
  soWhat: string | null;
  nowWhat: string | null;
}): string {
  return [friendly.title, friendly.what, friendly.soWhat, friendly.nowWhat, friendly.description]
    .filter(Boolean)
    .join(' ');
}

export function insightFriendlyCombinedText(
  insight: string | Record<string, unknown>,
): string {
  return combineInsightFriendlyText(
    makeInsightFriendly(insight as Parameters<typeof makeInsightFriendly>[0]),
  );
}

/** Sort insights for display: highest confidence first; missing confidence last. */
export function sortInsightsByConfidence<T extends Record<string, unknown>>(insights: T[]): T[] {
  const score = (x: T): number => {
    if (typeof x !== 'object' || x == null) return -1;
    const o = x as { confidence?: number; confidence_pct?: number };
    if (o.confidence_pct != null && typeof o.confidence_pct === 'number') return o.confidence_pct;
    if (o.confidence != null && typeof o.confidence === 'number') {
      return o.confidence <= 1 ? o.confidence * 100 : o.confidence;
    }
    return -1;
  };
  return [...insights].sort((a, b) => {
    const sa = score(a);
    const sb = score(b);
    if (sa < 0 && sb < 0) return 0;
    if (sa < 0) return 1;
    if (sb < 0) return -1;
    return sb - sa;
  });
}

/**
 * Chart "Explain" modal: one primary narrative, avoid repeating methodology already embedded in prose.
 */
export function buildChartExplanationModalContent(args: {
  narration?: string | null;
  analysis?: string | null;
  message?: string | null;
  firstInsight?: string | { title?: string; description?: string; what?: string; so_what?: string; now_what?: string } | null;
  methodology?: string | null;
  sqlPreview?: string | null;
  stagesCompleted?: string[] | null;
}): {
  primaryText: string;
  showMethodology: boolean;
  methodology?: string;
  sqlPreview?: string;
  stagesCompleted?: string[];
} {
  const { firstInsight } = args;
  let insightText = '';
  if (firstInsight) {
    if (typeof firstInsight === 'string') {
      insightText = firstInsight.trim();
    } else {
      const f = makeInsightFriendly(firstInsight);
      insightText =
        [f.what, f.soWhat, f.nowWhat].filter(Boolean).join(' ').trim() ||
        f.description ||
        f.title ||
        '';
    }
  }
  const candidates = [
    args.narration?.trim(),
    args.analysis?.trim(),
    insightText,
    args.message?.trim(),
  ].filter((s): s is string => !!s && s.length > 0);

  const seen = new Set<string>();
  const unique: string[] = [];
  for (const c of candidates) {
    const key = c.replace(/\s+/g, ' ').slice(0, 220).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(c);
  }
  const primaryText = unique[0] || '';

  const meth = args.methodology?.trim();
  let showMethodology = false;
  if (meth) {
    if (!primaryText) {
      showMethodology = true;
    } else if (meth.length >= 20) {
      const snippet = meth.slice(0, Math.min(100, meth.length)).toLowerCase();
      showMethodology = !primaryText.toLowerCase().includes(snippet);
    }
  }

  return {
    primaryText:
      primaryText ||
      (args.sqlPreview
        ? 'This chart reflects the results of your query. Use the SQL preview below for the exact retrieval logic.'
        : 'This chart visualizes the results of your query against the connected data source.'),
    showMethodology,
    methodology: meth || undefined,
    sqlPreview: args.sqlPreview || undefined,
    stagesCompleted: args.stagesCompleted?.length ? args.stagesCompleted : undefined,
  };
}

export function normalizeRecommendationInput(rec: unknown): Record<string, unknown> {
  if (rec == null) return {};
  if (typeof rec === 'string') {
    const parsed = tryParseLooseObject(rec);
    if (parsed) return normalizeRecommendationInput(parsed);
    return { title: rec };
  }
  if (typeof rec !== 'object' || Array.isArray(rec)) {
    return { title: String(rec) };
  }
  return mergeParsedStringFields({ ...(rec as Record<string, unknown>) });
}

const REC_TITLE_ITEM = /^Item\s+\d+$/i;

/** Recommendation: use LLM title + action/rationale/business_value; fallback from description. */
export function makeRecommendationFriendly(rec: string | { title?: string; description?: string; action?: string; rationale?: string; business_value?: string; effort?: string; priority?: string }): { title: string; description: string | null; action: string | null; rationale: string | null; businessValue: string | null; effort: string | null; priority: string | null } {
  const normalized = normalizeRecommendationInput(rec);
  const rawTitle = String(normalized.title || normalized.action || normalized.description || '').trim();
  const desc = normalized.description ? String(normalized.description).trim() : '';
  const action = normalized.action ? String(normalized.action).trim() : null;
  const rationale = normalized.rationale ? String(normalized.rationale).trim() : null;
  const businessValue = normalized.business_value ? String(normalized.business_value).trim() : null;
  const effort = normalized.effort ? String(normalized.effort).trim() : null;
  const priority = normalized.priority ? String(normalized.priority).toLowerCase() : null;
  const normalizedPriority =
    priority === 'high' || priority === 'medium' || priority === 'low' ? priority : priority || null;

  // Build description: prefer action + rationale, fallback to flat description
  let description: string | null = null;
  if (action || rationale) {
    const parts: string[] = [];
    if (action) parts.push(action);
    if (rationale) parts.push(rationale);
    description = parts.join('. ') + '.';
  } else if (desc) {
    description = desc;
  }

  let title = rawTitle || 'Recommendation';
  if ((REC_TITLE_GENERIC.test(title) || REC_TITLE_ITEM.test(title)) && (action || desc)) {
    title = deriveShortTitle(action || desc) || title;
  }
  if (title.startsWith('{') || title.includes("'type'")) {
    title = deriveShortTitle(action || rationale || desc) || 'Recommendation';
  }
  return {
    title,
    description: description?.trim() || null,
    action,
    rationale,
    businessValue,
    effort,
    priority: normalizedPriority
  };
}

/** Sort recommendations: high priority first, then medium, then low. */
export function sortRecommendationsByPriority<T extends Record<string, unknown>>(recs: T[]): T[] {
  const rank = (x: T): number => {
    const p = String((x as { priority?: string }).priority || '').toLowerCase();
    if (p === 'high') return 0;
    if (p === 'medium') return 1;
    if (p === 'low') return 2;
    return 3;
  };
  return [...recs].sort((a, b) => rank(a) - rank(b));
}

const LLM_FALLBACK_STRONG = [
  "i understand you're looking for data analysis",
  'experiencing some technical difficulties',
  'data analysis guidance',
  'connect your data source using the "connect data" button',
  'please try connecting a data source',
];
const LLM_FALLBACK_WEAK = [
  'available tools:',
  'what you can do right now',
  'chart builder with echarts',
  'sql query builder',
];

/** True when LiteLLM substituted its canned "Connect Data" help copy for a failed LLM call. */
export function isLlmServiceFallbackText(text?: string | null): boolean {
  if (!text) return false;
  const lower = text.toLowerCase();
  if (LLM_FALLBACK_STRONG.some((m) => lower.includes(m))) return true;
  return LLM_FALLBACK_WEAK.filter((m) => lower.includes(m)).length >= 2;
}

/** Matches backend is_transient_plan_narration — progress text, not an answer.
 * Also covers live-progress pulse phrases and classic execution-plan step labels
 * so they never render as a second status line under the progress card
 * ("Fetching historical data…", "Writing the story from your data…"). */
export function isTransientPlanNarration(text?: string | null): boolean {
  if (!text) return false;
  const t = text.trim();
  if (!t) return false;
  const lower = t.toLowerCase().replace(/[.…]+$/u, '');
  if (
    lower.startsWith('still working') ||
    lower.startsWith('still composing') ||
    lower.startsWith('still building') ||
    lower.startsWith('still searching') ||
    lower.startsWith('still writing') ||
    lower.startsWith('still preparing') ||
    lower === 'profiling your data' ||
    lower === 'finding the shape of the result' ||
    lower === 'drawing the chart' ||
    lower === 'writing the story from your data' ||
    lower === 'picking the clearest view' ||
    lower === 'finding the takeaway' ||
    lower === 'building your chart and insights' ||
    lower === 'building the chart and insights' ||
    lower === 'rendering visualization' ||
    lower === 'fetching historical data' ||
    lower === 'fetching breakdown data' ||
    lower === 'fetching comparison data' ||
    lower === 'fetching time-series data' ||
    lower === 'fetching comprehensive data' ||
    lower === 'preparing your data query' ||
    lower === 'understanding your question' ||
    lower === 'understanding the forecast question' ||
    lower === 'understanding the optimization question' ||
    lower === 'analyzing the root-cause question' ||
    lower === 'validating data for forecasting' ||
    lower === 'validating data for diagnosis' ||
    lower === 'validating data for recommendations' ||
    lower === 'validating animation data' ||
    lower === 'verifying accuracy' ||
    lower === 'retrieving data' ||
    lower === 'checking data quality' ||
    lower === 'building the forecast view' ||
    lower === 'building the breakdown view' ||
    lower === 'building the comparison view' ||
    lower === 'projecting trends' ||
    lower === 'diagnosing root causes' ||
    lower === 'building recommendations' ||
    lower === 'composing animation frames' ||
    lower === 'writing the story' ||
    lower === 'preparing your answer'
  ) {
    return true;
  }
  // Classic plan / progress labels are short imperatives; real answers are longer prose.
  if (
    t.length <= 72 &&
    /^(fetching|preparing|understanding|analyzing|validating|verifying|retrieving|checking|building the |projecting |diagnosing |composing |writing the )/i.test(
      t,
    )
  ) {
    return true;
  }
  if (t.length > 80) return false;
  return (t.startsWith('I am now ') && t.endsWith('...')) || (t.startsWith('Next, I am ') && t.endsWith('.'));
}

/** Make executive summary / narration more conversational and fix common LLM formatting issues. */
export function makeExecutiveSummaryFriendly(text: string): string {
  if (!text || typeof text !== 'string') return '';
  if (isLlmServiceFallbackText(text)) return '';
  let t = text.trim();
  // Fix number+unit concatenation: "15.3millionpermonth" -> "15.3 million per month"
  t = t.replace(/(\d+(?:\.\d+)?)(million)/gi, '$1 $2');
  t = t.replace(/(\d+(?:\.\d+)?)(billion|thousand)/gi, '$1 $2');
  t = t.replace(/(\d+(?:\.\d+)?)(percent)/gi, '$1 $2');
  t = t.replace(/(\d+(?:\.\d+)?)(per\s*month|per\s*year|per\s*period)/gi, (_, n, w) => `${n} ${w.replace(/\s+/g, ' ')}`);
  t = t.replace(/permonth/gi, 'per month').replace(/peryear/gi, 'per year').replace(/perperiod/gi, 'per period');
  // Fix word concatenation: "forecastaccuracyislow" -> "forecast accuracy is low"
  t = t.replace(/forecastaccuracy/gi, 'forecast accuracy');
  t = t.replace(/accuracyislow/gi, 'accuracy is low').replace(/accuracyishigh/gi, 'accuracy is high');
  t = t.replace(/forecastconfidence/gi, 'forecast confidence');
  // Fix acronym+number: "MAPE38.54" -> plain reliability phrasing
  t = t.replace(/\b(?:W?MAPE|sMAPE|SMAPE|MASE|RMSE|MAE)\s*(\d+(?:\.\d+)?)\s*%?/gi, (_m, num) => {
    const n = Number(num);
    if (!Number.isFinite(n)) return 'checked accuracy';
    // Treat % error metrics as "about (100-n)% accurate" when in 0–100 band
    if (n >= 0 && n <= 100) {
      const acc = Math.max(0, Math.min(100, Math.round(100 - n)));
      return `about ${acc}% accurate on recent periods`;
    }
    return 'checked accuracy on recent periods';
  });
  t = t.replace(/\b(?:W?MAPE|sMAPE|SMAPE|MASE|RMSE|MAE)\b/gi, 'forecast accuracy');
  t = t.replace(/\bProphet\b/gi, 'trend and seasonality model');
  t = t.replace(/\b(?:Auto-)?ARIMA\b/gi, 'trend model');
  t = t.replace(/\bETS\b/g, 'smoothing model');
  t = t.replace(/\bCroston(?:'?s)?\b/gi, 'sparse-demand model');
  t = t.replace(/\bconformal(?:ly)?(?:[- ]calibrated)?\b/gi, 'checked against recent periods');
  t = t.replace(/\bholdout\b/gi, 'recent periods');
  t = t.replace(/\bz[- ]?score\b/gi, 'how unusual this is');
  t = t.replace(/\belasticity\b/gi, 'how strongly this lever moves the metric');
  // Soften overly formal openings
  t = t.replace(/^In summary,?\s*/i, 'In short, ');
  t = t.replace(/^To summarize,?\s*/i, 'In short, ');
  t = t.replace(/^The (data|analysis|results?) (show|indicate|suggest)s?\s*/i, 'What we see: ');
  t = t.replace(/\b(metrics?|query|SQL|dataset)\b/gi, (m) => (m.toLowerCase() === 'sql' ? 'the query' : m.toLowerCase().startsWith('metric') ? 'the numbers' : m));
  return t;
}

const GFM_SEP_CELL = /^:?-{3,}:?$/;

function isWellFormedGfmTableBlock(block: string): boolean {
  const lines = block
    .trim()
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 3) return false;
  if (!lines.every((l) => l.includes('|'))) return false;
  if (!lines[1].split('|').some((c) => GFM_SEP_CELL.test(c.trim()))) return false;
  // Shredded separators look like lone "|" / "--- |" lines — not well-formed.
  if (lines.some((l) => l === '|' || /^---+\s*\|?\s*$/.test(l))) return false;
  const widths = lines.map((l) => l.split('|').filter((_, i, a) => i > 0 && i < a.length - 1).length);
  const width = widths[0];
  return width >= 2 && widths.every((w) => w === width);
}

/** Rebuild a crushed / shredded pipe-table blob into valid GFM. */
function rebuildPipeTableBlock(block: string): string | null {
  const trimmed = block.trim();
  if ((trimmed.match(/\|/g) || []).length < 6 || !/---/.test(trimmed)) return null;
  if (isWellFormedGfmTableBlock(trimmed)) return null;

  const tokens = trimmed
    .replace(/\n+/g, ' ')
    .split('|')
    .map((t) => t.trim());
  if (tokens[0] === '') tokens.shift();
  if (tokens.length && tokens[tokens.length - 1] === '') tokens.pop();

  const sepIdx = tokens.findIndex((t) => GFM_SEP_CELL.test(t));
  if (sepIdx < 1) return null;

  const header: string[] = [];
  for (const t of tokens.slice(0, sepIdx)) {
    if (t === '') {
      if (header.length) break;
      continue;
    }
    header.push(t);
  }
  if (header.length < 2) return null;
  const width = header.length;

  let i = sepIdx;
  // Consume separator cells and the empty tokens that appear between shredded
  // `--- |` lines (e.g. "--- |" / "--- |" / "--- |").
  let seenSep = false;
  while (i < tokens.length) {
    if (GFM_SEP_CELL.test(tokens[i])) {
      seenSep = true;
      i += 1;
      continue;
    }
    if (tokens[i] === '' && seenSep) {
      i += 1;
      continue;
    }
    break;
  }

  const rows: string[][] = [];
  let row: string[] = [];
  for (; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (t === '') {
      if (row.length >= width) {
        rows.push(row.slice(0, width));
        row = row.slice(width);
      } else if (row.length === width) {
        rows.push(row);
        row = [];
      } else if (row.length > 0) {
        row.push('');
      }
      continue;
    }
    row.push(t);
    if (row.length === width) {
      rows.push(row);
      row = [];
    }
  }
  if (row.length) {
    while (row.length < width) row.push('');
    rows.push(row.slice(0, width));
  }
  if (!rows.length) return null;

  const fmt = (cells: string[]) => `| ${cells.join(' | ')} |`;
  const sep = `| ${header.map(() => '---').join(' | ')} |`;
  return `\n\n${[fmt(header), sep, ...rows.map(fmt)].join('\n')}\n\n`;
}

/**
 * Normalize GFM pipe tables: start on their own line, reconstruct crushed or
 * shredded separators (a prior HR heuristic used to turn `| --- |` into lone `---`).
 */
function normalizeGfmPipeTables(content: string): string {
  let s = content;
  // Prose immediately followed by a table: "volumes: | Metric | …"
  // Do NOT match after `-` — that shreds `| --- | | row |` into `---\n\n| | row`.
  s = s.replace(
    /([A-Za-z0-9.:;!?)\]}'"…])([ \t]+)(\|(?:[^|\n]*\|){2,})/g,
    '$1\n\n$3',
  );

  // Multi-line pipe blocks — include shredded separator lines (`--- |`) and
  // allow blank lines between debris rows.
  s = s.replace(
    /(^|\n)([ \t]*\|[^\n]+\|[^\n]*(?:(?:\n[ \t]*)+(?:\||---)[^\n]*)*)/g,
    (full, lead: string, block: string) => {
      if ((block.match(/\|/g) || []).length < 4 || !/---/.test(block)) return full;
      const rebuilt = rebuildPipeTableBlock(block);
      return rebuilt ? `${lead}${rebuilt.trim()}` : full;
    },
  );

  // Single-line collapsed tables still inline
  s = s.replace(/((?:\|[^|\n]*){4,}\|)/g, (blob) => {
    if (!/---/.test(blob) || isWellFormedGfmTableBlock(blob)) return blob;
    const rebuilt = rebuildPipeTableBlock(blob);
    return rebuilt ? rebuilt.trim() : blob;
  });

  return s;
}

/**
 * Repair markdown that LLMs (or a lossy transport) collapsed into one line —
 * raw `##` / `|` / `- ` mid-paragraph so ReactMarkdown+GFM cannot parse blocks.
 * Safe on already-well-formed markdown: only inserts breaks when block markers
 * appear after non-newline content.
 */
export function repairCollapsedMarkdown(content: string): string {
  if (!content || typeof content !== 'string') return content || '';
  const normalized = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  // Well-formed tables are kept exactly as written: the repairs below are for collapsed text, and
  // their "broken table" test matches every ordinary row of 3+ columns ("| Branch | NPL rate | …"),
  // which once re-flowed a correct 4-column table into 3 columns.
  const tables: string[] = [];
  const protectedText = normalized.replace(/(^|\n)((?:[ \t]*\|[^\n]*(?:\n|$)){3,})/g, (full, lead: string, block: string) => {
    if (!isWellFormedGfmTableBlock(block)) return full;
    tables.push(block.trim());
    return `${lead}\n\n${TABLE_SLOT}${tables.length - 1}${TABLE_SLOT}\n\n`;
  });
  const repaired = repairCollapsedText(protectedText);
  if (!tables.length) return repaired;
  return repaired
    .replace(new RegExp(`${TABLE_SLOT}(\\d+)${TABLE_SLOT}`, 'g'), (_m, i: string) => `\n\n${tables[Number(i)]}\n\n`)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Marks where a protected table sits while the text around it is repaired (private-use character). */
const TABLE_SLOT = '\uE000';

function repairCollapsedText(content: string): string {
  let s = content;
  // Literal escaped newlines from JSON/stringified payloads
  if (s.includes('\\n') && (s.match(/\n/g) || []).length < 2) {
    s = s.replace(/\\n/g, '\n').replace(/\\t/g, '\t');
  }

  // Bare / bold / ATX section labels glued to the following sentence
  // ("Executive Summary The widget…" → proper ## heading + body).
  s = promoteBareSectionHeadings(s);

  const newlineCount = (s.match(/\n/g) || []).length;
  const pipeCount = (s.match(/\|/g) || []).length;
  const looksCollapsed =
    newlineCount < 3 &&
    (/(?:^|\s)#{1,6}\s+\S/.test(s) ||
      (pipeCount >= 6 && /\|\s*---/.test(s)) ||
      /\s[-*]\s+\S/.test(s));
  const hasBrokenTable =
    pipeCount >= 6 &&
    (/\|[ \t]*\n[ \t]*---/.test(s) ||
      /\n[ \t]*\|[ \t]*\n/.test(s) ||
      /\|[ \t]*\|[ \t]*[^|\n]/.test(s) ||
      /([^\n|])[ \t]+\|(?:[^|\n]*\|){2,}/.test(s));

  // Always fix mid-line headings; always normalize broken tables (even when the
  // blob already has newlines — e.g. shredded `| --- |` separators).
  if (/[^\n]\s+#{1,6}\s+\S/.test(s)) {
    s = s.replace(/([^\n])[ \t]+(#{1,6}\s+\S)/g, '$1\n\n$2');
  }
  s = s.replace(/([^\n])\n(#{1,6}\s+)/g, '$1\n\n$2');

  if (!looksCollapsed && newlineCount >= 3 && !hasBrokenTable) {
    return normalizeGfmPipeTables(s).replace(/\n{3,}/g, '\n\n').trim();
  }

  // Unordered list items mid-line: "text. - Item"
  s = s.replace(/([^\n])[ \t]+([-*]\s+\S)/g, '$1\n$2');
  // Ordered list items: "text. 1. Step"
  s = s.replace(/([^\n])[ \t]+(\d{1,3}\.\s+\S)/g, '$1\n$2');

  s = normalizeGfmPipeTables(s);

  // Horizontal rules stuck mid-line — never treat GFM table separators `| --- |`
  // as HRs (that was shredding tables into lone `---` lines).
  s = s.replace(/([^|\n])[ \t]+(---+)(?![ \t]*\|)(?=\s|$)/g, '$1\n\n$2');

  return s.replace(/\n{3,}/g, '\n\n').trim();
}

/** Common LLM section titles that arrive without a newline before the body. */
const BARE_SECTION_LABELS =
  'Executive Summary|Key Takeaways?|Key Findings?|Findings|Recommendations?|Implications?|Next Steps|Conclusion|Overview|Key Insight';

/**
 * Promote glued section labels into ATX headings:
 * - "Executive Summary The widget…" → "## Executive Summary\n\nThe widget…"
 * - "## Executive Summary The widget…" → "## Executive Summary\n\nThe widget…"
 * - "**Executive Summary** The widget…" → "## Executive Summary\n\nThe widget…"
 *
 * Only splits when the body is on the same line (spaces/tabs), never when a
 * proper blank line already separates heading and prose.
 */
export function promoteBareSectionHeadings(content: string): string {
  if (!content) return content;
  let s = content;
  // ATX heading with body still on the same line
  s = s.replace(
    new RegExp(`^(#{1,6}[ \\t]+)(${BARE_SECTION_LABELS})[ \\t]+(?=\\S)`, 'gim'),
    '$1$2\n\n',
  );
  // Bare or bold label at line start (or document start), body on same line
  s = s.replace(
    new RegExp(
      `(^|\\n)(?:\\*\\*)?(${BARE_SECTION_LABELS})(?:\\*\\*)?(?:[ \\t]*[:\\-–—])?[ \\t]+(?=[A-Z0-9“"'])`,
      'g',
    ),
    '$1## $2\n\n',
  );
  return s;
}

/** Keep `$40` as currency so remark-math/KaTeX does not eat the following words. */
export function escapeCurrencyDollarsForMarkdown(content: string): string {
  if (!content || !content.includes('$')) return content;
  const mathBlocks: string[] = [];
  const withPlaceholders = content.replace(/\$\$[\s\S]+?\$\$/g, (block) => {
    mathBlocks.push(block);
    return `\u0000MATH${mathBlocks.length - 1}\u0000`;
  });
  const escaped = withPlaceholders
    .replace(/\$\$(\d)/g, '\\$$$1')
    // A figure may already be a link or bold before this runs ($[35,370](#figure-…), $**4,012**).
    .replace(/(^|[^\\])\$(?=(?:\[|\*{1,2}|_)?\d)/g, '$1\\$');
  return escaped.replace(/\u0000MATH(\d+)\u0000/g, (_, idx) => mathBlocks[Number(idx)] || '');
}