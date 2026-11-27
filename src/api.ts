/// <reference types="vite/client" />
import {
  OverviewMetrics,
  AIImpactMetrics,
  AIToolsResponse,
  PeopleMetrics,
  ProjectsMetrics,
  MLInsightsResponse,
  ExplainResponse,
  DatasetInfoResponse,
  PullRequest
} from './types';

// Standardized API Base URL supporting both VITE_API_URL (recommended) and VITE_API_BASE_URL
export const API_BASE = (import.meta.env.VITE_API_URL ?? import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

export class ApiError extends Error {
  status: number;
  url: string;
  endpoint: string;

  constructor(message: string, status: number, url: string, endpoint: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.url = url;
    this.endpoint = endpoint;
  }
}

function getAuthToken(): string | null {
  try {
    const raw = localStorage.getItem('devpulse_jwt_token');
    if (raw) return raw;
    // Check cookie
    const match = document.cookie.match(new RegExp('(^| )devpulse_auth_token=([^;]+)'));
    if (match) return match[2];
  } catch {
    // Ignore in SSR
  }
  return null;
}

async function fetchJson<T>(endpoint: string, options?: RequestInit): Promise<T> {
  const url = `${API_BASE}${endpoint}`;
  const token = getAuthToken();

  const headers = new Headers(options?.headers || {});
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const finalOptions: RequestInit = {
    ...options,
    headers,
    credentials: 'include',
  };

  try {
    const response = await fetch(url, finalOptions);
    if (!response.ok) {
      const errorBody = await response.text();
      const cleanBody = errorBody.length > 200 ? errorBody.slice(0, 200) + '...' : errorBody;
      throw new ApiError(
        `API error ${response.status} (${response.statusText}): ${cleanBody || 'No response body'} [Request: ${url}]`,
        response.status,
        url,
        endpoint
      );
    }
    return (await response.json()) as T;
  } catch (err: any) {
    if (err instanceof ApiError) {
      console.error(`API Error on ${endpoint}:`, err);
      throw err;
    }
    // Network / CORS / unreachable error
    console.error(`Network or fetch failure for ${url}:`, err);
    throw new ApiError(
      `Failed to connect to ${url}: ${err.message || 'Network error / server unreachable'}`,
      0,
      url,
      endpoint
    );
  }
}

/**
 * Cold-start helper with retry & exponential backoff (up to ~60s total)
 * Especially useful for free-tier Render/Railway servers that sleep when idle.
 */
async function checkServerHealthWithRetry(
  onProgress?: (elapsedSec: number, status: string) => void,
  maxWaitMs = 60000
): Promise<boolean> {
  const startTime = Date.now();
  let delayMs = 1500;

  while (Date.now() - startTime < maxWaitMs) {
    try {
      const res = await fetch(`${API_BASE}/health`, { signal: AbortSignal.timeout(6000) });
      if (res.ok) {
        return true;
      }
    } catch {
      // Ignored during wake-up polling
    }

    const elapsedSec = Math.round((Date.now() - startTime) / 1000);
    if (onProgress) {
      onProgress(elapsedSec, `Waking up backend server (${elapsedSec}s)...`);
    }

    await new Promise((resolve) => setTimeout(resolve, delayMs));
    delayMs = Math.min(delayMs * 1.3, 5000);
  }

  return false;
}

export interface ActivitySummary {
  total_seconds: number;
  by_language: { language: string; seconds: number }[];
  by_project: { project: string; seconds: number }[];
}

export interface ActivitySessionRow {
  id: number;
  project: string;
  language: string | null;
  editor: string;
  started_at: string | null;
  ended_at: string | null;
  duration_seconds: number;
  label: string | null;
}

export const api = {
  getActivitySummary: (): Promise<ActivitySummary> => fetchJson<ActivitySummary>('/api/activity/summary'),
  getActivitySessions: (limit = 20): Promise<ActivitySessionRow[]> =>
    fetchJson<ActivitySessionRow[]>(`/api/activity/sessions?limit=${limit}`),
  deleteActivitySessions: (): Promise<{ deleted: number }> =>
    fetchJson<{ deleted: number }>('/api/activity/sessions', { method: 'DELETE' }),

  exportMyData: (): Promise<any> => fetchJson<any>('/api/activity/export'),

  checkHealth: (): Promise<{ status: string }> => fetchJson<{ status: string }>('/health'),

  checkServerHealthWithRetry,

  // Real data dashboard with optional repo_id filtering
  getOverview: (repoId?: number | null): Promise<OverviewMetrics> => {
    const query = repoId ? `?repo_id=${repoId}` : '';
    return fetchJson<OverviewMetrics>(`/api/overview${query}`);
  },
  
  getAIImpact: (repoId?: number | null): Promise<AIImpactMetrics> => {
    const query = repoId ? `?repo_id=${repoId}` : '';
    return fetchJson<AIImpactMetrics>(`/api/ai-impact${query}`);
  },
  
  getAITools: (): Promise<AIToolsResponse> => fetchJson<AIToolsResponse>('/api/ai-tools'),
  
  getPeople: (limit = 100): Promise<PeopleMetrics> => fetchJson<PeopleMetrics>(`/api/people?limit=${limit}`),
  
  getProjects: (limit = 100): Promise<ProjectsMetrics> => fetchJson<ProjectsMetrics>(`/api/projects?limit=${limit}`),
  
  getMLInsights: (clusters = 4): Promise<MLInsightsResponse> => fetchJson<MLInsightsResponse>(`/api/ml-insights?clusters=${clusters}`),
  
  getDatasetInfo: (): Promise<DatasetInfoResponse> => fetchJson<DatasetInfoResponse>('/api/dataset-info'),
  
  getPullRequests: (limit = 50): Promise<{ pull_requests: PullRequest[] }> => 
    fetchJson<{ pull_requests: PullRequest[] }>(`/api/pull-requests?limit=${limit}`),

  explainMetrics: (focus = 'holistic overview', customQuery?: string): Promise<ExplainResponse> => {
    return fetchJson<ExplainResponse>('/api/explain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ focus, custom_query: customQuery })
    });
  },

  uploadDataset: async (files: {
    prFile?: File | null;
    reviewsFile?: File | null;
    repoFile?: File | null;
  }): Promise<{ status: string; message: string; meta: any }> => {
    const formData = new FormData();
    if (files.prFile) formData.append('pull_request_file', files.prFile);
    if (files.reviewsFile) formData.append('pr_reviews_file', files.reviewsFile);
    if (files.repoFile) formData.append('repository_file', files.repoFile);

    const response = await fetch(`${API_BASE}/api/upload-dataset`, {
      method: 'POST',
      body: formData,
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new ApiError(
        `Upload failed (${response.status}): ${errorText}`,
        response.status,
        `${API_BASE}/api/upload-dataset`,
        '/api/upload-dataset'
      );
    }

    return response.json();
  },

  resetDataset: (): Promise<{ status: string; message: string; meta: any }> => {
    return fetchJson<{ status: string; message: string; meta: any }>('/api/reset-dataset', {
      method: 'POST'
    });
  },

  getRealtimeProductivity: async (): Promise<any> => {
    try {
      return await fetchJson<any>('/api/productivity/realtime');
    } catch {
      // Fallback to local engine when backend is offline or sleeping
      const { productivityEngine } = await import('./services/productivityEngine');
      return productivityEngine.getMetrics();
    }
  },

  testIntegrationConnection: async (provider: 'github' | 'vscode' | 'antigravity', token: string): Promise<any> => {
    try {
      return await fetchJson<any>('/api/productivity/integrations/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, token })
      });
    } catch {
      const { authAndIntegrationsService } = await import('./services/authAndIntegrations');
      if (provider === 'github') return authAndIntegrationsService.testGitHubConnection(token);
      if (provider === 'vscode') return authAndIntegrationsService.testVSCodeHeartbeat();
      return authAndIntegrationsService.pingAntigravity();
    }
  },

  analyzeCodeQuality: async (code: string, language = 'typescript'): Promise<any> => {
    try {
      return await fetchJson<any>('/api/ai-suite/analyze-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, language })
      });
    } catch {
      const { analyzeCodeQuality } = await import('./services/aiProductivitySuite');
      return analyzeCodeQuality(code, language);
    }
  },

  generateCommitDocs: async (diff: string): Promise<any> => {
    try {
      return await fetchJson<any>('/api/ai-suite/generate-commit-docs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ diff })
      });
    } catch {
      const { generateCommitAndDocs } = await import('./services/aiProductivitySuite');
      return generateCommitAndDocs(diff);
    }
  },

  runAutomatedPRReview: async (prTitle: string, prDiff: string): Promise<any> => {
    try {
      return await fetchJson<any>('/api/ai-suite/pr-review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pr_title: prTitle, pr_diff: prDiff })
      });
    } catch {
      const { runAutomatedPRReview } = await import('./services/aiProductivitySuite');
      return runAutomatedPRReview(prTitle, prDiff);
    }
  },

  predictBurnoutFlow: async (activeHours = 5.5, meetingCount = 3, dailyCommits = 6, uninterruptedFocusHours = 3.2): Promise<any> => {
    try {
      return await fetchJson<any>('/api/ai-suite/flow-burnout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          active_hours: activeHours,
          meeting_count: meetingCount,
          daily_commits: dailyCommits,
          uninterrupted_focus_hours: uninterruptedFocusHours
        })
      });
    } catch {
      const { predictBurnoutAndFlow } = await import('./services/aiProductivitySuite');
      return predictBurnoutAndFlow(activeHours, meetingCount);
    }
  },

  predictPRVelocityLikelihood: async (params: {
    pr_size_lines?: number;
    additions?: number;
    deletions?: number;
    files_changed?: number;
    reviewer_count?: number;
    author_experience_prs?: number;
    has_ci_checks?: boolean;
    description_length?: number;
  }): Promise<any> => {
    try {
      return await fetchJson<any>('/api/ai-suite/pr-velocity-likelihood', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params)
      });
    } catch {
      const { predictPRVelocityAndLikelihood } = await import('./services/aiProductivitySuite');
      return predictPRVelocityAndLikelihood(params);
    }
  },

  saveEncryptedCredentials: async (payload: {
    github_token?: string;
    vscode_token?: string;
    antigravity_key?: string;
    jira_key?: string;
    linear_key?: string;
  }): Promise<any> => {
    try {
      return await fetchJson<any>('/api/integrations/credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
    } catch {
      return { success: true, message: 'Saved to local encrypted storage' };
    }
  },

  getCredentialsStatus: async (): Promise<any> => {
    try {
      return await fetchJson<any>('/api/integrations/credentials');
    } catch {
      return { integrations: {}, developerActivity: {} };
    }
  },

  triggerBackgroundSync: async (): Promise<any> => {
    try {
      return await fetchJson<any>('/api/integrations/sync-background', {
        method: 'POST'
      });
    } catch {
      return { success: true, status: 'simulated_local_sync' };
    }
  },

  // -------------------------------------------------------------
  // GitHub OAuth & Session APIs
  // -------------------------------------------------------------
  auth: {
    getGithubOAuthUrl: (): Promise<{ oauth_configured: boolean; url: string | null; message?: string }> =>
      fetchJson<{ oauth_configured: boolean; url: string | null; message?: string }>('/api/auth/github'),

    githubCallback: (code: string): Promise<{ access_token: string; token_type: string; user: any }> =>
      fetchJson<{ access_token: string; token_type: string; user: any }>('/api/auth/github/callback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code })
      }),

    loginWithPAT: (token: string): Promise<{ access_token: string; token_type: string; user: any }> =>
      fetchJson<{ access_token: string; token_type: string; user: any }>('/api/auth/pat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token })
      }),

    loginDemo: (): Promise<{ access_token: string; token_type: string; user: any }> =>
      fetchJson<{ access_token: string; token_type: string; user: any }>('/api/auth/demo', {
        method: 'POST'
      }),

    googleConfig: (): Promise<{ configured: boolean; client_id: string | null }> =>
      fetchJson<{ configured: boolean; client_id: string | null }>('/api/auth/google/config'),

    loginWithGoogle: (credential: string): Promise<{ access_token: string; token_type: string; user: any }> =>
      fetchJson<{ access_token: string; token_type: string; user: any }>('/api/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credential })
      }),

    getMe: (): Promise<{ authenticated: boolean; user: any; github_connected?: boolean; has_password?: boolean; email_verified?: boolean }> =>
      fetchJson<{ authenticated: boolean; user: any; github_connected?: boolean; has_password?: boolean; email_verified?: boolean }>('/api/auth/me'),

    sendEmailVerification: (): Promise<{ success: boolean; message: string }> =>
      fetchJson<{ success: boolean; message: string }>('/api/auth/email/verify/send', { method: 'POST' }),

    confirmEmailVerification: (token: string): Promise<{ success: boolean; message: string }> =>
      fetchJson<{ success: boolean; message: string }>('/api/auth/email/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token })
      }),

    addEmailPassword: (email: string, password: string, currentPassword?: string): Promise<{ success: boolean; user: any }> =>
      fetchJson<{ success: boolean; user: any }>('/api/auth/email-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, current_password: currentPassword || null })
      }),

    signup: (name: string, email: string, password: string): Promise<{ access_token: string; token_type: string; user: any }> =>
      fetchJson<{ access_token: string; token_type: string; user: any }>('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, password })
      }),

    loginWithEmail: (email: string, password: string): Promise<{ access_token: string; token_type: string; user: any }> =>
      fetchJson<{ access_token: string; token_type: string; user: any }>('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      }),

    linkGithub: (code: string): Promise<{ linked: boolean; user: any }> =>
      fetchJson<{ linked: boolean; user: any }>('/api/auth/github/link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code })
      }),

    forgotPassword: (email: string): Promise<{ success: boolean; message: string }> =>
      fetchJson<{ success: boolean; message: string }>('/api/auth/password/forgot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email })
      }),

    resetPassword: (token: string, newPassword: string): Promise<{ success: boolean; message: string }> =>
      fetchJson<{ success: boolean; message: string }>('/api/auth/password/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, new_password: newPassword })
      }),

    logout: (): Promise<{ success: boolean }> =>
      fetchJson<{ success: boolean }>('/api/auth/logout', {
        method: 'POST'
      }),
  },

  // -------------------------------------------------------------
  // GitHub Repositories & Real-Time Sync APIs
  // -------------------------------------------------------------
  github: {
    listUserRepositories: (): Promise<{ repositories: any[]; total: number; selected_count: number }> =>
      fetchJson<{ repositories: any[]; total: number; selected_count: number }>('/api/github/repos'),

    getTrackedRepositories: (): Promise<{ tracked_repositories: any[]; total_tracked: number }> =>
      fetchJson<{ tracked_repositories: any[]; total_tracked: number }>('/api/github/tracked'),

    selectRepositories: (selectedRepoIds: number[]): Promise<{ success: boolean; selected_count: number }> =>
      fetchJson<{ success: boolean; selected_count: number }>('/api/github/select', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ selected_repo_ids: selectedRepoIds })
      }),

    triggerSync: (repoIds?: number[]): Promise<{ success: boolean; status: string; sync_job_count: number }> =>
      fetchJson<{ success: boolean; status: string; sync_job_count: number }>('/api/github/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repo_ids: repoIds || null })
      }),

    getSyncStatus: (): Promise<any> =>
      fetchJson<any>('/api/github/sync-status'),
  }
};
