import { create } from 'zustand'
import { conflictSelectors, conflictSessionReducer, createConflictSession, type ConflictSession } from './conflictSession'
import type { OperationActionResult, RegionChoice } from '../../../shared/conflicts'

export interface StashEntry {
  index: number;
  ref: string;
  message: string;
  date: string;
}

export interface Identity {
  id: string;
  label: string;
  name: string;
  email: string;
  provider?: 'github' | 'gitlab' | 'bitbucket' | 'azure-devops' | 'custom';
  username?: string;
  avatarUrl?: string;
  sshKeyPath?: string;
  personalAccessToken?: string;
}

export interface MergeStatusInfo {
  isMerge: boolean;
  isRebase: boolean;
  isCherryPick?: boolean;
  inProgress: boolean;
  currentStep?: number;
  totalSteps?: number;
  currentCommitSubject?: string;
  branchName?: string;
}

export interface Repository {
  id: string;
  path: string;
  name: string;
  customName?: string;
  customColor?: string;
  autoFetch?: boolean;
  commitMessage?: string;
  branch: string;
  status: any;
  commits: any[];
  commitLimit?: number;
  stashes: StashEntry[];
  isLoading: boolean;
  isPushing?: boolean;
  isPulling?: boolean;
  isFetching?: boolean;
  error: string | null;
  identityId?: string;
  branches?: {
    local: Array<{ name: string; ahead: number; behind: number } | string>;
    remote: string[];
  };
  tags?: string[];
  unpushedTags?: string[];
  divergedTags?: string[];
  worktrees?: Array<{ path: string; branch: string; hash: string; locked?: boolean; lockReason?: string; prunable?: boolean; prunableReason?: string }>;
  mergeStatus?: MergeStatusInfo;
}

export interface RecentRepo {
  path: string;
  name: string;
}

interface RepoState {
  repositories: Repository[];
  identities: Identity[];
  recentRepos: RecentRepo[];
  activeId: string | null;
  selectedCommitHash: string | null;
  previewBranch: string | null;
  previewCommits: any[];
  previewCommitLimit: number;
  isLoadingPreview: boolean;
  conflictSessions: Record<string, ConflictSession>;
  
  // Actions
  addRepo: (path: string) => Promise<void>;
  removeRepo: (id: string) => void;
  setActiveId: (id: string) => void;
  refreshRepo: (id: string) => Promise<void>;
  loadMoreCommits: (id: string) => Promise<void>;
  setSelectedCommitHash: (hash: string | null) => void;
  initializeRepos: (paths: string[], activePath: string | null) => Promise<void>;
  reorderRepos: (startIndex: number, endIndex: number) => void;
  switchActiveRepoPath: (path: string) => Promise<void>;
  loadBranchCommits: (branchName: string) => Promise<void>;
  loadMoreBranchCommits: () => Promise<void>;
  clearBranchPreview: () => void;
  setRepoCustomName: (repoId: string, customName: string | undefined) => void;
  setRepoTabColor: (repoId: string, customColor: string | undefined) => void;
  setRepoAutoFetch: (repoId: string, autoFetch: boolean) => void;
  setRepoCommitMessage: (repoId: string, commitMessage: string) => void;
  setRepoPushing: (repoId: string, isPushing: boolean) => void;
  setRepoPulling: (repoId: string, isPulling: boolean) => void;
  setRepoFetching: (repoId: string, isFetching: boolean) => void;
  addRecentRepo: (path: string, name?: string) => void;
  removeRecentRepo: (path: string) => void;
  
  // Helper to get active repo
  getActiveRepo: () => Repository | undefined;

  // Identity Actions
  addIdentity: (identity: Omit<Identity, 'id'>) => void;
  removeIdentity: (id: string) => void;
  updateIdentity: (identity: Identity) => void;
  setRepoIdentity: (repoId: string, identityId: string | undefined) => Promise<void>;
  clearRepoLocalCredentials: (repoId: string) => Promise<void>;
  getConflictSession: (repoId: string) => ConflictSession;
  loadConflictSnapshot: (repoId: string) => Promise<ConflictSession | null>;
  observeConflictSnapshot: (repoId: string) => Promise<ConflictSession | null>;
  loadConflictDocument: (repoId: string, filePath: string) => Promise<ConflictSession | null>;
  chooseConflictRegion: (repoId: string, filePath: string, regionId: string, choice: RegionChoice, selected?: string) => void;
  editConflictResult: (repoId: string, filePath: string, result: string) => void;
  applyConflictResolution: (repoId: string, filePath?: string) => Promise<ConflictSession | null>;
  undoConflictResolution: (repoId: string) => Promise<ConflictSession | null>;
  continueConflictOperation: (repoId: string) => Promise<ConflictSession | null>;
  skipConflictOperation: (repoId: string) => Promise<ConflictSession | null>;
  abortConflictOperation: (repoId: string) => Promise<ConflictSession | null>;
  runConflictOperation: (repoId: string, operation: 'continue' | 'skip' | 'abort') => Promise<ConflictSession | null>;
  loadConflictCandidates: (repoId: string, filePath?: string) => Promise<ConflictSession | null>;
  previewConflictCandidate: (repoId: string, candidateId: string) => Promise<ConflictSession | null>;
  acceptConflictCandidate: (repoId: string, candidateId: string) => void;
  rejectConflictCandidate: (repoId: string, candidateId: string) => void;
  setConflictCandidateReuse: (repoId: string, enabled: boolean) => Promise<ConflictSession | null>;
  forgetConflictCandidate: (repoId: string, recordId?: string) => Promise<ConflictSession | null>;
  recordConflictCandidate: (repoId: string, regionId: string, proposedBytes: string, filePath?: string) => Promise<void>;
}

const normalizePath = (p: string) => (p || '').toLowerCase().replace(/\\/g, '/').replace(/\/+$/, '').replace(/^\/private\/var\//, '/var/');
const conflictRequestSeq = new Map<string, number>();

const saveToLocalStorage = (repositories: Repository[], activeId: string | null) => {
  try {
    if (typeof localStorage === 'undefined') {
      return;
    }
    const paths = repositories.map(r => r.path);
    const activeRepo = repositories.find(r => r.id === activeId);
    localStorage.setItem('open-repo-paths', JSON.stringify(paths));
    if (activeRepo) {
      localStorage.setItem('active-repo-path', activeRepo.path);
    } else {
      localStorage.removeItem('active-repo-path');
    }
  } catch (e) {
    console.error('Failed to save to localStorage', e);
  }
};

const getRepoCustomizations = (): Record<string, { customName?: string; customColor?: string; autoFetch?: boolean; commitMessage?: string }> => {
  if (typeof localStorage === 'undefined') return {};
  try {
    return JSON.parse(localStorage.getItem('repo-tab-customizations') || '{}');
  } catch (e) {
    return {};
  }
};

const saveRepoCustomizations = (customizations: Record<string, { customName?: string; customColor?: string; autoFetch?: boolean; commitMessage?: string }>) => {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem('repo-tab-customizations', JSON.stringify(customizations));
  } catch (e) {
    console.error('Failed to save repo customizations', e);
  }
};

const getRecentReposFromStorage = (): RecentRepo[] => {
  if (typeof localStorage === 'undefined') return [];
  try {
    const data = localStorage.getItem('recent-repositories');
    return data ? JSON.parse(data) : [];
  } catch (e) {
    console.error('Failed to parse recent repositories', e);
    return [];
  }
};

const saveRecentReposToStorage = (recent: RecentRepo[]) => {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem('recent-repositories', JSON.stringify(recent));
  } catch (e) {
    console.error('Failed to save recent repositories', e);
  }
};

export const useRepoStore = create<RepoState>((set, get) => ({
  repositories: [],
  identities: typeof localStorage !== 'undefined' ? JSON.parse(localStorage.getItem('global-identities') || '[]') : [],
  recentRepos: getRecentReposFromStorage(),
  activeId: null,
  selectedCommitHash: null,
  previewBranch: null,
  previewCommits: [],
  previewCommitLimit: 50,
  isLoadingPreview: false,
  conflictSessions: {},

  getConflictSession: (repoId: string) => get().conflictSessions[repoId] ?? createConflictSession(repoId),

  loadConflictSnapshot: async (repoId: string) => {
    const repo = get().repositories.find(item => item.id === repoId);
    if (!repo) return null;
    const seq = (conflictRequestSeq.get(repoId) ?? 0) + 1;
    conflictRequestSeq.set(repoId, seq);
    const current = get().getConflictSession(repoId);
    set({ conflictSessions: { ...get().conflictSessions, [repoId]: conflictSessionReducer(current, { type: 'action-start', action: 'load' }) } });
    try {
      const response = await window.api.git.conflictSnapshot(repo.path);
      if (conflictRequestSeq.get(repoId) !== seq) return get().getConflictSession(repoId);
      if (!response.success || !response.data) throw new Error(response.error || 'Unable to load conflict operation');
      const next = conflictSessionReducer(get().getConflictSession(repoId), { type: 'snapshot', snapshot: response.data });
      set({ conflictSessions: { ...get().conflictSessions, [repoId]: next } });
      return next;
    } catch (error: any) {
      const next = conflictSessionReducer(get().getConflictSession(repoId), { type: 'error', message: error?.message || 'Unable to load conflict operation' });
      set({ conflictSessions: { ...get().conflictSessions, [repoId]: next } });
      return next;
    }
  },

  observeConflictSnapshot: async (repoId: string) => {
    const repo = get().repositories.find(item => item.id === repoId);
    const before = get().getConflictSession(repoId);
    if (!repo || !before.snapshot || before.pending || conflictSelectors.isFinished(before)) return before;
    const seq = (conflictRequestSeq.get(repoId) ?? 0) + 1;
    conflictRequestSeq.set(repoId, seq);
    try {
      const response = await window.api.git.conflictSnapshot(repo.path);
      const current = get().getConflictSession(repoId);
      // Ignore a background read that overlapped a user action or a newer snapshot.
      if (conflictRequestSeq.get(repoId) !== seq || current.pending || current.generation !== before.generation) return current;
      if (!response.success || !response.data || (response.data.generation === current.generation && response.data.phase === current.snapshot?.phase)) return current;
      const next = conflictSessionReducer(current, { type: 'external-snapshot', snapshot: response.data });
      set({ conflictSessions: { ...get().conflictSessions, [repoId]: next } });
      return next;
    } catch {
      // A transient read failure will be retried while the workbench remains open.
      return get().getConflictSession(repoId);
    }
  },

  loadConflictDocument: async (repoId: string, filePath: string) => {
    const repo = get().repositories.find(item => item.id === repoId);
    const session = get().getConflictSession(repoId);
    if (!repo || !session.generation) return null;
    try {
      const response = await window.api.git.conflictDocument(repo.path, filePath, session.generation);
      if (!response.success || !response.data) throw new Error(response.error || 'Unable to load conflict document');
      const next = conflictSessionReducer(get().getConflictSession(repoId), { type: 'document', document: response.data });
      set({ conflictSessions: { ...get().conflictSessions, [repoId]: next } });
      return next;
    } catch (error: any) {
      const next = conflictSessionReducer(get().getConflictSession(repoId), { type: 'error', message: error?.message || 'Unable to load conflict document' });
      set({ conflictSessions: { ...get().conflictSessions, [repoId]: next } });
      return next;
    }
  },

  chooseConflictRegion: (repoId, filePath, regionId, choice, selected) => {
    const next = conflictSessionReducer(get().getConflictSession(repoId), { type: 'choose-region', path: filePath, regionId, choice, selected });
    set({ conflictSessions: { ...get().conflictSessions, [repoId]: next } });
  },

  editConflictResult: (repoId, filePath, result) => {
    const next = conflictSessionReducer(get().getConflictSession(repoId), { type: 'edit-result', path: filePath, result });
    set({ conflictSessions: { ...get().conflictSessions, [repoId]: next } });
  },

  loadConflictCandidates: async (repoId, filePath) => {
    const repo = get().repositories.find(item => item.id === repoId);
    const session = get().getConflictSession(repoId);
    const path = filePath || session.activePath;
    if (!repo || !path || !session.generation) return session;
    try {
      const response = await window.api.git.getConflictCandidates(repo.path, path, session.generation);
      if (!response.success) {
        if (response.code === 'STALE_OID') return session;
        throw new Error(response.error || 'Unable to load resolution candidates');
      }
      const next = conflictSessionReducer(get().getConflictSession(repoId), { type: 'candidates', path, candidates: response.data || [] });
      set({ conflictSessions: { ...get().conflictSessions, [repoId]: next } });
      return next;
    } catch (error: any) {
      const next = conflictSessionReducer(get().getConflictSession(repoId), { type: 'error', message: error?.message || 'Unable to load resolution candidates' });
      set({ conflictSessions: { ...get().conflictSessions, [repoId]: next } });
      return next;
    }
  },

  previewConflictCandidate: async (repoId, candidateId) => {
    const repo = get().repositories.find(item => item.id === repoId);
    const session = get().getConflictSession(repoId);
    const path = session.activePath;
    if (!repo || !path || !session.generation) return session;
    try {
      const response = await window.api.git.previewConflictCandidate(repo.path, path, session.generation, candidateId);
      if (!response.success || !response.data) throw new Error(response.error || 'Unable to preview resolution candidate');
      const next = conflictSessionReducer(get().getConflictSession(repoId), { type: 'candidate-preview', path, candidateId });
      set({ conflictSessions: { ...get().conflictSessions, [repoId]: next } });
      return next;
    } catch (error: any) {
      const next = conflictSessionReducer(get().getConflictSession(repoId), { type: 'error', message: error?.message || 'Unable to preview resolution candidate' });
      set({ conflictSessions: { ...get().conflictSessions, [repoId]: next } });
      return next;
    }
  },

  acceptConflictCandidate: (repoId, candidateId) => {
    const session = get().getConflictSession(repoId);
    if (!session.activePath) return;
    const next = conflictSessionReducer(session, { type: 'candidate-accept', path: session.activePath, candidateId });
    set({ conflictSessions: { ...get().conflictSessions, [repoId]: next } });
  },

  rejectConflictCandidate: (repoId, candidateId) => {
    const session = get().getConflictSession(repoId);
    if (!session.activePath) return;
    const next = conflictSessionReducer(session, { type: 'candidate-reject', path: session.activePath, candidateId });
    set({ conflictSessions: { ...get().conflictSessions, [repoId]: next } });
  },

  setConflictCandidateReuse: async (repoId, enabled) => {
    const repo = get().repositories.find(item => item.id === repoId);
    const session = get().getConflictSession(repoId);
    if (!repo) return session;
    try {
      const response = await window.api.git.setConflictCandidateEnabled(repo.path, enabled);
      if (!response.success) throw new Error(response.error || 'Unable to update candidate reuse setting');
      const next = conflictSessionReducer(session, { type: 'candidate-settings', enabled });
      set({ conflictSessions: { ...get().conflictSessions, [repoId]: next } });
      return next;
    } catch (error: any) {
      const next = conflictSessionReducer(session, { type: 'error', message: error?.message || 'Unable to update candidate reuse setting' });
      set({ conflictSessions: { ...get().conflictSessions, [repoId]: next } });
      return next;
    }
  },

  forgetConflictCandidate: async (repoId, recordId) => {
    const repo = get().repositories.find(item => item.id === repoId);
    const session = get().getConflictSession(repoId);
    if (!repo) return session;
    try {
      const response = await window.api.git.forgetConflictCandidateRecords(repo.path, recordId);
      if (!response.success) throw new Error(response.error || 'Unable to forget resolution record');
      return get().loadConflictCandidates(repoId);
    } catch (error: any) {
      const next = conflictSessionReducer(session, { type: 'error', message: error?.message || 'Unable to forget resolution record' });
      set({ conflictSessions: { ...get().conflictSessions, [repoId]: next } });
      return next;
    }
  },

  recordConflictCandidate: async (repoId, regionId, proposedBytes, filePath) => {
    const repo = get().repositories.find(item => item.id === repoId);
    const session = get().getConflictSession(repoId);
    const path = filePath || session.activePath;
    if (!repo || !path || !session.generation) return;
    try {
      await window.api.git.recordConflictCandidate(repo.path, path, session.generation, regionId, proposedBytes);
    } catch {}
  },

  applyConflictResolution: async (repoId, filePath) => {
    const repo = get().repositories.find(item => item.id === repoId);
    const session = get().getConflictSession(repoId);
    const path = filePath || session.activePath;
    const draft = path ? session.drafts[path] : undefined;
    if (!repo || !path || !draft || !session.generation) return session;
    const selections = draft.document.regions.map(region => ({ documentGeneration: session.generation!, regionId: region.id, choice: region.choice, selected: region.selected }));
    const started = conflictSessionReducer(session, { type: 'action-start', action: 'apply' });
    set({ conflictSessions: { ...get().conflictSessions, [repoId]: started } });
    try {
      if (session.candidateReuseEnabled) {
        for (const region of draft.document.regions) {
          if (region.choice !== 'unresolved') {
            const proposed = region.choice === 'current' ? region.current : region.choice === 'incoming' ? region.incoming : (region.selected ?? '');
            if (proposed) {
              await window.api.git.recordConflictCandidate(repo.path, path, session.generation!, region.id, proposed).catch(() => {});
            }
          }
        }
      }
      const options = { fileChoice: draft.fileChoice, result: draft.result };
      const response = await window.api.git.applyConflictResolution(repo.path, path, selections, session.generation, options);
      if (!response.success || !response.data) throw new Error(response.error || 'Unable to apply conflict resolution');
      const result = response.data as OperationActionResult & { token?: string };
      const next = conflictSessionReducer(get().getConflictSession(repoId), { type: 'action-result', result });
      set({ conflictSessions: { ...get().conflictSessions, [repoId]: { ...next, undo: result.token ? { token: result.token, generation: result.snapshot.generation } : next.undo } } });
      return get().getConflictSession(repoId);
    } catch (error: any) {
      const next = conflictSessionReducer(get().getConflictSession(repoId), { type: 'error', message: error?.message || 'Unable to apply conflict resolution' });
      set({ conflictSessions: { ...get().conflictSessions, [repoId]: next } });
      return next;
    }
  },

  undoConflictResolution: async (repoId) => {
    const repo = get().repositories.find(item => item.id === repoId);
    const session = get().getConflictSession(repoId);
    if (!repo || !session.undo) return session;
    try {
      const response = await window.api.git.undoConflictResolution(session.undo.token);
      if (!response.success || !response.data) throw new Error(response.error || 'Undo Resolution is no longer available');
      const actionResult = (response.data as any).snapshot ? response.data : { snapshot: response.data };
      const currentSession = get().getConflictSession(repoId);
      const conflictedPaths = new Set<string>((actionResult.snapshot?.conflicts || []).map((c: any) => c.path));
      const cleanedDrafts = { ...currentSession.drafts };
      for (const p of conflictedPaths) {
        delete cleanedDrafts[p];
      }
      const next = conflictSessionReducer({ ...currentSession, drafts: cleanedDrafts }, { type: 'action-result', result: actionResult });
      set({ conflictSessions: { ...get().conflictSessions, [repoId]: { ...next, undo: null } } });
      if (next.activePath && conflictedPaths.has(next.activePath)) {
        void get().loadConflictDocument(repoId, next.activePath);
      }
      return get().getConflictSession(repoId);
    } catch (error: any) {
      const next = conflictSessionReducer(get().getConflictSession(repoId), { type: 'undo-expired' });
      set({ conflictSessions: { ...get().conflictSessions, [repoId]: next } });
      return next;
    }
  },

  runConflictOperation: async (repoId, operation) => {
    const repo = get().repositories.find(item => item.id === repoId);
    const session = get().getConflictSession(repoId);
    if (!repo) return session;
    const started = conflictSessionReducer(session, { type: 'action-start', action: operation });
    set({ conflictSessions: { ...get().conflictSessions, [repoId]: started } });
    try {
      const response = operation === 'continue'
        ? await window.api.git.continueConflictOperation(repo.path)
        : operation === 'skip' ? await window.api.git.skipConflictOperation(repo.path) : await window.api.git.abortConflictOperation(repo.path);
      if (!response.success || !response.data) throw new Error(response.error || `Unable to ${operation} conflict operation`);
      const actionResult = (response.data as any).snapshot ? response.data : { snapshot: response.data };
      const next = conflictSessionReducer(get().getConflictSession(repoId), { type: 'action-result', result: actionResult });
      set({ conflictSessions: { ...get().conflictSessions, [repoId]: next } });
      return next;
    } catch (error: any) {
      const next = conflictSessionReducer(get().getConflictSession(repoId), { type: 'error', message: error?.message || `Unable to ${operation} conflict operation` });
      set({ conflictSessions: { ...get().conflictSessions, [repoId]: next } });
      return next;
    }
  },
  continueConflictOperation: async (repoId) => get().runConflictOperation(repoId, 'continue'),
  skipConflictOperation: async (repoId) => get().runConflictOperation(repoId, 'skip'),
  abortConflictOperation: async (repoId) => get().runConflictOperation(repoId, 'abort'),

  getActiveRepo: () => {
    const { repositories, activeId } = get();
    return repositories.find(r => r.id === activeId);
  },

  setActiveId: (id: string) => {
    const repo = get().repositories.find(r => r.id === id);
    const latestHash = (repo && repo.commits.length > 0) ? repo.commits[0].hash : null;
    set({ activeId: id, selectedCommitHash: latestHash, previewBranch: null, previewCommits: [] });
    if (repo) {
      window.api.git.watchRepo(repo.path).catch(err => console.error('Failed to watch repo on switch', err));
    }
    get().refreshRepo(id).catch(err => console.error('Failed to refresh repo on switch', err));
    saveToLocalStorage(get().repositories, id);
  },

  setSelectedCommitHash: (hash: string | null) => {
    set({ selectedCommitHash: hash });
  },

  reorderRepos: (startIndex: number, endIndex: number) => {
    const { repositories, activeId } = get();
    if (startIndex < 0 || startIndex >= repositories.length || endIndex < 0 || endIndex >= repositories.length) {
      return;
    }
    const nextRepos = [...repositories];
    const [removed] = nextRepos.splice(startIndex, 1);
    nextRepos.splice(endIndex, 0, removed);
    set({ repositories: nextRepos });
    saveToLocalStorage(nextRepos, activeId);
  },

  addRepo: async (path: string) => {
    const { repositories } = get();
    
    let resolvedPath = path;
    try {
      const res = await window.api.app.resolvePath(path);
      if (res.success && res.path) {
        resolvedPath = res.path;
      }
    } catch (e) {
      console.error('Failed to resolve path', e);
    }
    
    // Check if already open
    if (repositories.find(r => normalizePath(r.path) === normalizePath(resolvedPath))) {
      const existing = repositories.find(r => normalizePath(r.path) === normalizePath(resolvedPath))!;
      const latestHash = existing.commits.length > 0 ? existing.commits[0].hash : null;
      get().addRecentRepo(existing.path, existing.customName || existing.name);
      set({ activeId: existing.id, selectedCommitHash: latestHash, previewBranch: null, previewCommits: [] });
      saveToLocalStorage(get().repositories, existing.id);
      return;
    }

    let name = resolvedPath.split(/[\\/]/).pop() || resolvedPath;
    try {
      const wtRes = await window.api.git.getWorktrees(resolvedPath);
      if (wtRes.success && wtRes.data && wtRes.data.length > 0) {
        const mainPath = wtRes.data[0].path;
        name = mainPath.split(/[\\/]/).pop() || name;
      }
    } catch (e) {
      console.error('Failed to get worktrees for naming', e);
    }
    const id = Math.random().toString(36).substring(7);

    const repoIdentities = typeof localStorage !== 'undefined' ? JSON.parse(localStorage.getItem('repo-identities') || '{}') : {};
    const globalIdList = typeof localStorage !== 'undefined' ? JSON.parse(localStorage.getItem('global-identities') || '[]') : [];
    const knownIdentities: Identity[] = get().identities.length > 0 ? get().identities : globalIdList;
    const repoCustomizations = getRepoCustomizations();
    const normalized = normalizePath(resolvedPath);
    const customData = repoCustomizations[normalized] || {};
    const savedIdentityId: string | undefined = repoIdentities[normalized];
    const matchedIdentity = savedIdentityId
      ? knownIdentities.find(i => i.id === savedIdentityId)
      : undefined;
    const identityId = matchedIdentity?.id;

    if (matchedIdentity) {
      await window.api.git.setRepositoryIdentity(resolvedPath, {
        name: matchedIdentity.name,
        email: matchedIdentity.email,
        sshKeyPath: matchedIdentity.sshKeyPath,
        personalAccessToken: matchedIdentity.personalAccessToken,
        username: matchedIdentity.username,
        provider: matchedIdentity.provider
      }).catch(console.error);
    }

    const newRepo: Repository = {
      id,
      path: resolvedPath,
      name,
      customName: customData.customName,
      customColor: customData.customColor,
      autoFetch: customData.autoFetch !== false,
      commitMessage: customData.commitMessage || '',
      branch: 'main',
      status: null,
      commits: [],
      stashes: [],
      isLoading: true,
      error: null,
      identityId
    };

    set({ 
      repositories: [...repositories, newRepo],
      activeId: id,
      selectedCommitHash: null,
      previewBranch: null,
      previewCommits: []
    });
    saveToLocalStorage(get().repositories, id);
    get().addRecentRepo(resolvedPath, customData.customName || name);

    window.api.git.watchRepo(resolvedPath).catch(err => console.error('Failed to watch repo on add', err));
    await get().refreshRepo(id);
  },

  switchActiveRepoPath: async (path: string) => {
    const { repositories, activeId } = get();
    if (!activeId) return;

    let resolvedPath = path;
    try {
      const res = await window.api.app.resolvePath(path);
      if (res.success && res.path) {
        resolvedPath = res.path;
      }
    } catch (e) {
      console.error('Failed to resolve path', e);
    }

    const currentRepo = repositories.find(r => r.id === activeId);
    if (currentRepo?.identityId) {
      const matchedIdentity = get().identities.find(i => i.id === currentRepo.identityId);
      if (matchedIdentity) {
        await window.api.git.setRepositoryIdentity(resolvedPath, {
          name: matchedIdentity.name,
          email: matchedIdentity.email,
          sshKeyPath: matchedIdentity.sshKeyPath,
          personalAccessToken: matchedIdentity.personalAccessToken,
          username: matchedIdentity.username,
          provider: matchedIdentity.provider
        }).catch(console.error);
      }
    }

    set((state) => ({
      repositories: state.repositories.map(r => 
        r.id === activeId ? { ...r, path: resolvedPath, isLoading: true } : r
      ),
      previewBranch: null,
      previewCommits: []
    }));

    window.api.git.watchRepo(resolvedPath).catch(err => 
      console.error('Failed to watch repo on path switch', err)
    );

    await get().refreshRepo(activeId);
    saveToLocalStorage(get().repositories, activeId);
  },

  removeRepo: (id: string) => {
    const { repositories, activeId } = get();
    const newRepos = repositories.filter(r => r.id !== id);
    let newActiveId = activeId;

    if (activeId === id) {
      newActiveId = newRepos.length > 0 ? newRepos[newRepos.length - 1].id : null;
    }

    const nextActiveRepo = newRepos.find(r => r.id === newActiveId);
    const latestHash = (nextActiveRepo && nextActiveRepo.commits.length > 0) ? nextActiveRepo.commits[0].hash : null;

    set({ repositories: newRepos, activeId: newActiveId, selectedCommitHash: latestHash, previewBranch: null, previewCommits: [] });
    saveToLocalStorage(newRepos, newActiveId);

    if (nextActiveRepo) {
      window.api.git.watchRepo(nextActiveRepo.path).catch(err => console.error('Failed to watch next repo on remove', err));
    } else {
      window.api.git.watchRepo(null).catch(err => console.error('Failed to stop watching repo on remove', err));
    }
  },

  initializeRepos: async (paths: string[], activePath: string | null) => {
    // Resolve all paths
    const resolvedPaths = await Promise.all(
      paths.map(async (p) => {
        try {
          const res = await window.api.app.resolvePath(p);
          if (res.success && res.path) {
            return res.path;
          }
        } catch (e) {
          console.error('Failed to resolve path', p, e);
        }
        return p;
      })
    );

    // Filter duplicates
    const uniquePaths = Array.from(new Set(resolvedPaths));
    if (uniquePaths.length === 0) return;

    const repoIdentities = typeof localStorage !== 'undefined' ? JSON.parse(localStorage.getItem('repo-identities') || '{}') : {};
    const globalIdList = typeof localStorage !== 'undefined' ? JSON.parse(localStorage.getItem('global-identities') || '[]') : [];
    const knownIdentities: Identity[] = get().identities.length > 0 ? get().identities : globalIdList;
    const repoCustomizations = getRepoCustomizations();

    // Build Repository objects
    const newRepos: Repository[] = await Promise.all(uniquePaths.map(async (p) => {
      let name = p.split(/[\\/]/).pop() || p;
      try {
        const wtRes = await window.api.git.getWorktrees(p);
        if (wtRes.success && wtRes.data && wtRes.data.length > 0) {
          const mainPath = wtRes.data[0].path;
          name = mainPath.split(/[\\/]/).pop() || name;
        }
      } catch (e) {
        console.error('Failed to get worktrees for naming on init', e);
      }
      const id = Math.random().toString(36).substring(7);
      const normalized = normalizePath(p);
      const customData = repoCustomizations[normalized] || {};
      const savedIdentityId: string | undefined = repoIdentities[normalized];
      const matchedIdentity = savedIdentityId
        ? knownIdentities.find(i => i.id === savedIdentityId)
        : undefined;
      const identityId = matchedIdentity?.id;

      if (matchedIdentity) {
        await window.api.git.setRepositoryIdentity(p, {
          name: matchedIdentity.name,
          email: matchedIdentity.email,
          sshKeyPath: matchedIdentity.sshKeyPath,
          personalAccessToken: matchedIdentity.personalAccessToken,
          username: matchedIdentity.username,
          provider: matchedIdentity.provider
        }).catch(console.error);
      }

      return {
        id,
        path: p,
        name,
        customName: customData.customName,
        customColor: customData.customColor,
        autoFetch: customData.autoFetch !== false,
        commitMessage: customData.commitMessage || '',
        branch: 'main',
        status: null,
        commits: [],
        stashes: [],
        isLoading: true,
        error: null,
        identityId
      };
    }));

    // Resolve active path
    let resolvedActivePath = activePath;
    if (activePath) {
      try {
        const res = await window.api.app.resolvePath(activePath);
        if (res.success && res.path) {
          resolvedActivePath = res.path;
        }
      } catch (e) {
        console.error('Failed to resolve active path', activePath, e);
      }
    }
    
    // Find the repo matching the active path, or default to the first one
    const activeRepo = newRepos.find(r => normalizePath(r.path) === normalizePath(resolvedActivePath || '')) || newRepos[0];
    const activeId = activeRepo ? activeRepo.id : null;

    const currentRepos = get().repositories;
    const mergedRepos = [...currentRepos];
    for (const nr of newRepos) {
      if (!mergedRepos.find(r => normalizePath(r.path) === normalizePath(nr.path))) {
        mergedRepos.push(nr);
      }
      get().addRecentRepo(nr.path, nr.customName || nr.name);
    }

    const finalActiveId = get().activeId || activeId;

    set({
      repositories: mergedRepos,
      activeId: finalActiveId,
      selectedCommitHash: get().selectedCommitHash || null,
      previewBranch: null,
      previewCommits: []
    });
    
    if (finalActiveId) {
      saveToLocalStorage(mergedRepos, finalActiveId);
    }

    const finalActiveRepo = mergedRepos.find(r => r.id === finalActiveId);
    if (finalActiveRepo) {
      window.api.git.watchRepo(finalActiveRepo.path).catch(err => 
        console.error('Failed to watch active repo on init', err)
      );
    }

    // Refresh all loaded repos
    await Promise.all(
      newRepos.map(r => get().refreshRepo(r.id))
    );
  },

  refreshRepo: async (id: string) => {
    const { repositories } = get();
    const repo = repositories.find(r => r.id === id);
    if (!repo) return;

    // Update loading state
    set({
      repositories: repositories.map(r => 
        r.id === id ? { ...r, isLoading: true } : r
      )
    });

    try {
      const commitLimit = repo.commitLimit || 50;
      const [statusRes, logRes, stashRes, branchesRes, tagsRes, tagSyncRes, worktreesRes, mergeStatusRes] = await Promise.all([
        window.api.git.status(repo.path),
        window.api.git.log(repo.path, commitLimit),
        window.api.git.stashList(repo.path),
        window.api.git.getBranches(repo.path),
        window.api.git.getTags(repo.path),
        window.api.git.getTagSyncStatus
          ? window.api.git.getTagSyncStatus(repo.path)
          : window.api.git.getUnpushedTags(repo.path).then(res => ({
              success: res.success,
              data: res.data ? { unpushed: res.data, diverged: [] as string[] } : undefined,
              error: res.error
            })),
        window.api.git.getWorktrees(repo.path),
        window.api.git.getMergeStatus(repo.path)
      ]);

      set((state) => {
        const commits = logRes.success ? logRes.data.all : [];
        const stashes = stashRes.success ? (stashRes.data ?? []) : [];
        let previewBranch = state.previewBranch;
        let previewCommits = state.previewCommits;
        let previewCommitLimit = state.previewCommitLimit;
        let newSelectedHash = state.selectedCommitHash;

        const updatedRepos = state.repositories.map(r => {
          if (r.id === id) {
            const wts = (worktreesRes.success && worktreesRes.data) ? worktreesRes.data : (r.worktrees || []);
            const mainPath = wts[0]?.path || r.path;
            const mainName = mainPath.split(/[\\/]/).pop() || r.name;
            const newBranch = statusRes.success ? statusRes.data.current : r.branch;

            if (state.activeId === id && state.previewBranch) {
              if (state.previewBranch === newBranch) {
                previewBranch = null;
                previewCommits = [];
                previewCommitLimit = 50;
                newSelectedHash = (commits.length > 0) ? commits[0].hash : null;
              } else if (branchesRes.success && branchesRes.data) {
                const localExists = branchesRes.data.local.some((b: any) => {
                  const name = typeof b === 'string' ? b : b.name;
                  return name === state.previewBranch;
                });
                const remoteExists = branchesRes.data.remote.includes(state.previewBranch);
                if (!localExists && !remoteExists) {
                  previewBranch = null;
                  previewCommits = [];
                  previewCommitLimit = 50;
                  newSelectedHash = (commits.length > 0) ? commits[0].hash : null;
                }
              }
            }

            return {
              ...r,
              status: statusRes.success ? statusRes.data : null,
              branch: newBranch,
              commits,
              stashes,
              branches: branchesRes.success ? branchesRes.data : (r.branches || { local: [], remote: [] }),
              tags: tagsRes.success ? tagsRes.data : (r.tags || []),
              unpushedTags: (tagSyncRes.success && tagSyncRes.data) ? tagSyncRes.data.unpushed : (r.unpushedTags || []),
              divergedTags: (tagSyncRes.success && tagSyncRes.data) ? tagSyncRes.data.diverged : (r.divergedTags || []),
              worktrees: wts,
              mergeStatus: (mergeStatusRes.success && mergeStatusRes.data) ? mergeStatusRes.data : {
                isMerge: false,
                isRebase: false,
                isCherryPick: false,
                inProgress: false
              },
              name: mainName,
              error: statusRes.success ? null : (statusRes.error ?? 'Unknown error'),
              isLoading: false
            };
          }
          return r;
        });

        if (state.activeId === id && !newSelectedHash && commits.length > 0) {
          newSelectedHash = commits[0].hash;
        }

        return {
          repositories: updatedRepos,
          selectedCommitHash: newSelectedHash,
          previewBranch,
          previewCommits,
          previewCommitLimit
        };
      });
    } catch (err: any) {
      set((state) => ({
        repositories: state.repositories.map(r => 
          r.id === id ? { ...r, error: err.message, isLoading: false } : r
        )
      }));
    }
  },

  loadMoreCommits: async (id: string) => {
    const { repositories } = get();
    const repo = repositories.find(r => r.id === id);
    if (!repo) return;

    const currentLimit = repo.commitLimit || 50;
    const newLimit = currentLimit + 50;

    set({
      repositories: repositories.map(r => 
        r.id === id ? { ...r, commitLimit: newLimit } : r
      )
    });

    await get().refreshRepo(id);
  },

  loadBranchCommits: async (branchName: string) => {
    console.log('loadBranchCommits: called for branchName:', branchName);
    const activeRepo = get().getActiveRepo();
    if (!activeRepo) {
      console.log('loadBranchCommits: no active repository found!');
      return;
    }

    console.log('loadBranchCommits: activeRepo found, path is:', activeRepo.path);
    // If already previewing this branch, do nothing
    if (get().previewBranch === branchName) {
      console.log('loadBranchCommits: already previewing this branch, ignoring');
      return;
    }

    console.log('loadBranchCommits: setting state previewBranch to:', branchName);
    set({ isLoadingPreview: true, previewBranch: branchName, previewCommits: [] });

    try {
      const limit = get().previewCommitLimit || 50;
      console.log('loadBranchCommits: calling window.api.git.getBranchCommits for:', branchName, 'with limit:', limit);
      const res = await window.api.git.getBranchCommits(activeRepo.path, branchName, limit);
      console.log('loadBranchCommits: window.api.git.getBranchCommits result success:', res.success, 'res has error:', !!res.error, 'commits length:', res.data?.length);
      if (res.success) {
        const commits = res.data || [];
        set({ previewCommits: commits, isLoadingPreview: false });
        // Select the first (latest) commit of the previewed branch
        if (commits.length > 0) {
          set({ selectedCommitHash: commits[0].hash });
        }
      } else {
        console.error('Failed to load branch commits:', res.error);
        set({ isLoadingPreview: false, previewCommits: [] });
      }
    } catch (err: any) {
      console.error('Error loading branch commits:', err);
      set({ isLoadingPreview: false, previewCommits: [] });
    }
  },

  loadMoreBranchCommits: async () => {
    const { previewBranch, previewCommitLimit } = get();
    if (!previewBranch) return;

    const newLimit = (previewCommitLimit || 50) + 50;
    set({ previewCommitLimit: newLimit, isLoadingPreview: true });

    const activeRepo = get().getActiveRepo();
    if (!activeRepo) {
      set({ isLoadingPreview: false });
      return;
    }

    try {
      const res = await window.api.git.getBranchCommits(activeRepo.path, previewBranch, newLimit);
      if (res.success) {
        set({ previewCommits: res.data || [], isLoadingPreview: false });
      } else {
        console.error('Failed to load more branch commits:', res.error);
        set({ isLoadingPreview: false });
      }
    } catch (err: any) {
      console.error('Error loading more branch commits:', err);
      set({ isLoadingPreview: false });
    }
  },

  clearBranchPreview: () => {
    const activeRepo = get().getActiveRepo();
    const latestHash = (activeRepo && activeRepo.commits.length > 0) ? activeRepo.commits[0].hash : null;
    set({ 
      previewBranch: null, 
      previewCommits: [], 
      previewCommitLimit: 50,
      selectedCommitHash: latestHash
    });
  },

  addIdentity: (identityData) => {
    const id = Math.random().toString(36).substring(7);
    const newIdentity = { ...identityData, id };
    const updated = [...get().identities, newIdentity];
    set({ identities: updated });
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('global-identities', JSON.stringify(updated));
    }
  },

  removeIdentity: (id) => {
    console.log('useRepoStore: removeIdentity called for id:', id);
    const updatedIdentities = get().identities.filter(i => i.id !== id);
    
    // Update store repositories state synchronously to avoid race conditions
    const repos = get().repositories;
    const updatedRepos = repos.map(r => 
      r.identityId === id ? { ...r, identityId: undefined } : r
    );
    
    set({ 
      identities: updatedIdentities,
      repositories: updatedRepos 
    });

    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('global-identities', JSON.stringify(updatedIdentities));
    }

    // Also remove from repository mappings
    const repoIdentities = typeof localStorage !== 'undefined' ? JSON.parse(localStorage.getItem('repo-identities') || '{}') : {};
    let changed = false;
    Object.keys(repoIdentities).forEach(k => {
      if (repoIdentities[k] === id) {
        delete repoIdentities[k];
        changed = true;
      }
    });
    if (changed && typeof localStorage !== 'undefined') {
      localStorage.setItem('repo-identities', JSON.stringify(repoIdentities));
    }

    // Unset local git configurations on disk
    console.log('useRepoStore: removeIdentity unsetting local configurations for repos');
    for (const r of repos) {
      if (r.identityId === id) {
        console.log(`useRepoStore: unsetting repo configuration on disk for ${r.path}`);
        window.api.git.setRepositoryIdentity(r.path, { name: '', email: '', sshKeyPath: undefined, personalAccessToken: undefined, username: undefined, provider: undefined })
          .catch(err => console.error('Failed to unset local git config on profile deletion', err));
      }
    }
  },

  updateIdentity: (identity) => {
    const updated = get().identities.map(i => i.id === identity.id ? identity : i);
    set({ identities: updated });
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('global-identities', JSON.stringify(updated));
    }

    // Refresh repository configurations if any repository uses this identity!
    const repos = get().repositories;
    for (const r of repos) {
      if (r.identityId === identity.id) {
        get().setRepoIdentity(r.id, identity.id);
      }
    }
  },

  setRepoIdentity: async (repoId, identityId) => {
    const { repositories, identities } = get();
    const repo = repositories.find(r => r.id === repoId);
    if (!repo) return;

    // Update state
    const updatedRepos = repositories.map(r => 
      r.id === repoId ? { ...r, identityId } : r
    );
    set({ repositories: updatedRepos });

    // Save path mapping to localStorage
    const normalized = normalizePath(repo.path);
    const mappings = typeof localStorage !== 'undefined' ? JSON.parse(localStorage.getItem('repo-identities') || '{}') : {};
    if (identityId) {
      mappings[normalized] = identityId;
    } else {
      delete mappings[normalized];
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('repo-identities', JSON.stringify(mappings));
    }

    // Apply in-memory per-process override in main process (without mutating .git/config)
    const identity = identities.find(i => i.id === identityId);
    if (identity) {
      await window.api.git.setRepositoryIdentity(repo.path, {
        name: identity.name,
        email: identity.email,
        sshKeyPath: identity.sshKeyPath,
        personalAccessToken: identity.personalAccessToken,
        username: identity.username,
        provider: identity.provider
      });
    } else {
      await window.api.git.setRepositoryIdentity(repo.path, { name: '', email: '', sshKeyPath: undefined, personalAccessToken: undefined, username: undefined, provider: undefined });
    }
  },

  clearRepoLocalCredentials: async (repoId) => {
    const { repositories } = get();
    const repo = repositories.find(r => r.id === repoId);
    if (!repo) return;

    await window.api.git.clearLocalCredentialsConfig(repo.path);
  },

  setRepoCustomName: (repoId: string, customName: string | undefined) => {
    const { repositories } = get();
    const repo = repositories.find(r => r.id === repoId);
    if (!repo) return;

    const trimmed = customName?.trim();
    const finalCustomName = trimmed && trimmed.length > 0 ? trimmed : undefined;

    const updatedRepos = repositories.map(r =>
      r.id === repoId ? { ...r, customName: finalCustomName } : r
    );
    set({ repositories: updatedRepos });

    const normalized = normalizePath(repo.path);
    const customizations = getRepoCustomizations();
    if (!customizations[normalized]) {
      customizations[normalized] = {};
    }
    if (finalCustomName) {
      customizations[normalized].customName = finalCustomName;
    } else {
      delete customizations[normalized].customName;
      if (!customizations[normalized].customColor) {
        delete customizations[normalized];
      }
    }
    saveRepoCustomizations(customizations);
  },

  setRepoTabColor: (repoId: string, customColor: string | undefined) => {
    const { repositories } = get();
    const repo = repositories.find(r => r.id === repoId);
    if (!repo) return;

    const updatedRepos = repositories.map(r =>
      r.id === repoId ? { ...r, customColor } : r
    );
    set({ repositories: updatedRepos });

    const normalized = normalizePath(repo.path);
    const customizations = getRepoCustomizations();
    if (!customizations[normalized]) {
      customizations[normalized] = {};
    }
    if (customColor) {
      customizations[normalized].customColor = customColor;
    } else {
      delete customizations[normalized].customColor;
      if (!customizations[normalized].customName && customizations[normalized].autoFetch === undefined) {
        delete customizations[normalized];
      }
    }
    saveRepoCustomizations(customizations);
  },

  setRepoAutoFetch: (repoId: string, autoFetch: boolean) => {
    const { repositories } = get();
    const repo = repositories.find(r => r.id === repoId);
    if (!repo) return;

    const updatedRepos = repositories.map(r =>
      r.id === repoId ? { ...r, autoFetch } : r
    );
    set({ repositories: updatedRepos });

    const normalized = normalizePath(repo.path);
    const customizations = getRepoCustomizations();
    if (!customizations[normalized]) {
      customizations[normalized] = {};
    }
    customizations[normalized].autoFetch = autoFetch;
    saveRepoCustomizations(customizations);
  },

  setRepoCommitMessage: (repoId: string, commitMessage: string) => {
    set((state) => ({
      repositories: state.repositories.map((r) =>
        r.id === repoId ? { ...r, commitMessage } : r
      )
    }));

    const repo = get().repositories.find(r => r.id === repoId);
    if (!repo) return;
    const normalized = normalizePath(repo.path);
    const customizations = getRepoCustomizations();
    if (!customizations[normalized]) {
      customizations[normalized] = {};
    }
    customizations[normalized].commitMessage = commitMessage;
    saveRepoCustomizations(customizations);
  },

  setRepoPushing: (repoId: string, isPushing: boolean) => {
    set((state) => ({
      repositories: state.repositories.map((r) =>
        r.id === repoId ? { ...r, isPushing } : r
      )
    }));
  },

  setRepoPulling: (repoId: string, isPulling: boolean) => {
    set((state) => ({
      repositories: state.repositories.map((r) =>
        r.id === repoId ? { ...r, isPulling } : r
      )
    }));
  },

  setRepoFetching: (repoId: string, isFetching: boolean) => {
    set((state) => ({
      repositories: state.repositories.map((r) =>
        r.id === repoId ? { ...r, isFetching } : r
      )
    }));
  },

  addRecentRepo: (path: string, name?: string) => {
    if (!path) return;
    const normalized = normalizePath(path);
    const current = getRecentReposFromStorage();
    const existing = current.find(r => normalizePath(r.path) === normalized);
    const repoName = name || existing?.name || path.split(/[\\/]/).pop() || path;

    const filtered = current.filter(r => normalizePath(r.path) !== normalized);
    const updated = [{ path, name: repoName }, ...filtered].slice(0, 20);

    saveRecentReposToStorage(updated);
    set({ recentRepos: updated });
  },

  removeRecentRepo: (path: string) => {
    if (!path) return;
    const normalized = normalizePath(path);
    const current = getRecentReposFromStorage();
    const updated = current.filter(r => normalizePath(r.path) !== normalized);

    saveRecentReposToStorage(updated);
    set({ recentRepos: updated });
  }
}));

if (typeof window !== 'undefined') {
  ;(window as any).useRepoStore = useRepoStore;
}
