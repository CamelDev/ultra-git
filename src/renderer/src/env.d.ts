/// <reference types="vite/client" />
import { ElectronAPI } from '@electron-toolkit/preload'

declare global {
  // Smart Pull types (mirrors src/main/git.ts — keep in sync)
  type PullDirtyKind = 'clean' | 'untracked-only' | 'tracked-dirty'
  type PullBlocker = 'NO_UPSTREAM' | 'MERGE_IN_PROGRESS' | 'REBASE_IN_PROGRESS' | 'CHERRY_PICK_IN_PROGRESS' | 'FETCH_FAILED'
  type PullStrategy = 'merge' | 'rebase' | 'ff-only'

  interface PullPlan {
    ok: boolean
    blocker?: PullBlocker
    upstream?: string
    ahead: number
    behind: number
    canFastForward: boolean
    diverged: boolean
    dirtyKind: PullDirtyKind
    changedFiles: string[]
    untrackedFiles: string[]
    incomingFiles: string[]
    overlappingFiles: string[]
    hasStaged: boolean
    needsStash: boolean
    detail?: string
  }

  interface SmartPullOptions {
    strategy?: PullStrategy
    stash?: boolean
    stashIncludeUntracked?: boolean
    prune?: boolean
  }

  interface PullResult {
    status: 'up-to-date' | 'success' | 'merge-conflicts' | 'operation-in-progress' | 'stash-pop-conflicts' | 'failed'
    errorCode?: 'NO_UPSTREAM' | 'UNRELATED_HISTORIES' | 'FF_ONLY_DIVERGED' | 'DIRTY_OVERLAP' | 'AUTH' | 'NETWORK' | 'STASH_FAILED' | 'UNKNOWN'
    conflictedFiles?: Array<{ path: string; status: string }>
    operation?: 'merge' | 'rebase' | 'cherry-pick'
    stashedChanges: boolean
    stashRef?: string
    strategy?: PullStrategy
    detail?: string
  }

  // Update checker types (mirrors src/main/update.ts — keep in sync)
  interface UpdateInfo {
    latest: string
    url: string
    publishedAt: string | null
    notes: string
  }

  interface UpdateSettings {
    skippedVersion: string | null
    lastCheckedAt: string | null
  }

  interface Window {
    electron: ElectronAPI
    api: {
      git: {
        status: (repoPath: string) => Promise<{ success: boolean; data?: any; error?: string }>;
        log: (repoPath: string, maxCount?: number) => Promise<{ success: boolean; data?: any; error?: string }>;
        fetch: (repoPath: string) => Promise<{ success: boolean; error?: string }>;
        pull: (repoPath: string, prune?: boolean) => Promise<{ success: boolean; data?: { hadConflicts: boolean }; error?: string }>;
        pullPreflight: (repoPath: string) => Promise<{ success: boolean; data?: PullPlan; error?: string }>;
        smartPull: (repoPath: string, options?: SmartPullOptions) => Promise<{ success: boolean; data?: PullResult; error?: string }>;
        push: (repoPath: string, force?: boolean, remote?: string, branch?: string, setUpstream?: boolean) => Promise<{ success: boolean; error?: string }>;
        getRemotes: (repoPath: string) => Promise<{ success: boolean; data?: Array<{ name: string; refs: { fetch: string; push: string } }>; error?: string }>;
        addRemote: (repoPath: string, name: string, url: string) => Promise<{ success: boolean; error?: string }>;
        removeRemote: (repoPath: string, name: string) => Promise<{ success: boolean; error?: string }>;
        createBranch: (repoPath: string, branchName: string, startPoint?: string) => Promise<{ success: boolean; error?: string }>;
        deleteBranch: (repoPath: string, branchName: string, force?: boolean) => Promise<{ success: boolean; error?: string }>;
        renameBranch: (repoPath: string, oldName: string, newName: string) => Promise<{ success: boolean; error?: string }>;
        getBranches: (repoPath: string) => Promise<{ success: boolean; data?: { current: string; local: Array<{ name: string; ahead: number; behind: number }>; remote: string[] }; error?: string }>;
        checkout: (repoPath: string, branchName: string) => Promise<{ success: boolean; data?: any; error?: string }>;
        checkIndexLock: (repoPath: string) => Promise<{ success: boolean; data?: { exists: boolean; lockPath: string; ageSeconds?: number }; error?: string }>;
        removeIndexLock: (repoPath: string) => Promise<{ success: boolean; data?: any; error?: string }>;
        getCommitFiles: (repoPath: string, commitHash: string) => Promise<{ success: boolean; data?: any; error?: string }>;
        getCommitFileDiff: (repoPath: string, commitHash: string, filePath: string, oldPath?: string, status?: string) => Promise<{ success: boolean; data?: any; error?: string }>;
        getFileHistory: (repoPath: string, filePath: string, maxCount?: number) => Promise<{ success: boolean; data?: import('../../shared/fileHistory').FileHistoryEntry[]; error?: string }>;
        add: (repoPath: string, filePath: string | string[], force?: boolean) => Promise<{ success: boolean; error?: string; isIgnoredTracked?: boolean; files?: string[] }>;
        untrack: (repoPath: string, filePath: string | string[]) => Promise<{ success: boolean; error?: string }>;
        addToGitignore: (repoPath: string, pattern: string) => Promise<{ success: boolean; data?: { pattern: string; alreadyExisted: boolean }; error?: string }>;
        reset: (repoPath: string, filePath: string | string[]) => Promise<{ success: boolean; error?: string }>;
        applyPatch: (repoPath: string, patch: string, options?: { cached?: boolean; reverse?: boolean }) => Promise<{ success: boolean; error?: string }>;
        discardChanges: (repoPath: string, filePath: string | string[], isStaged: boolean) => Promise<{ success: boolean; error?: string }>;
        resetToCommit: (repoPath: string, commitHash: string, mode: 'hard' | 'soft') => Promise<{ success: boolean; error?: string }>;
        squashCommits: (repoPath: string, commitHash: string, message: string) => Promise<{ success: boolean; error?: string }>;
        addAll: (repoPath: string) => Promise<{ success: boolean; error?: string }>;
        resetAll: (repoPath: string) => Promise<{ success: boolean; error?: string }>;
        commit: (repoPath: string, message: string) => Promise<{ success: boolean; error?: string }>;
        getActiveFileDiff: (repoPath: string, filePath: string, isStaged: boolean, oldPath?: string) => Promise<{ success: boolean; data?: any; error?: string }>;
        stashAll: (repoPath: string, message?: string) => Promise<{ success: boolean; error?: string }>;
        stashList: (repoPath: string) => Promise<{ success: boolean; data?: Array<{ index: number; ref: string; message: string; date: string }>; error?: string }>;
        stashPop: (repoPath: string, index: number) => Promise<{ success: boolean; data?: { hadConflicts: boolean }; error?: string }>;
        stashDrop: (repoPath: string, index: number) => Promise<{ success: boolean; data?: any; error?: string }>;
        getStashFiles: (repoPath: string, index: number) => Promise<{ success: boolean; data?: Array<{ status: string; path: string; oldPath?: string; isUntracked?: boolean }>; error?: string }>;
        getStashFileDiff: (repoPath: string, index: number, filePath: string, oldPath?: string, status?: string, isUntracked?: boolean) => Promise<{ success: boolean; data?: { before: string; after: string; isBinary: boolean }; error?: string }>;
        setRepositoryIdentity: (repoPath: string, identity: { name: string; email: string; sshKeyPath?: string; personalAccessToken?: string; username?: string; provider?: string }) => Promise<{ success: boolean; data?: any; error?: string }>;
        clearLocalCredentialsConfig: (repoPath: string) => Promise<{ success: boolean; data?: any; error?: string }>;
        validateToken: (provider: string, token: string, email?: string) => Promise<{ success: boolean; data?: { name: string; email: string; username: string; avatarUrl: string }; error?: string }>;
        createRemoteRepo: (provider: string, token: string, repoName: string, makePublic: boolean) => Promise<{ success: boolean; data?: any; error?: string }>;
        watchRepo: (repoPath: string | null) => Promise<{ success: boolean; error?: string }>;
        onRepoChanged: (callback: (repoPath: string) => void) => () => void;
        merge: (repoPath: string, sourceBranch: string, strategy: 'merge' | 'no-ff' | 'squash') => Promise<{ success: boolean; data?: { hadConflicts: boolean; conflictedFiles: Array<{ path: string; status: string }> }; error?: string }>;
        rebase: (repoPath: string, ontoBranch: string) => Promise<{ success: boolean; data?: { hadConflicts: boolean; conflictedFiles: Array<{ path: string; status: string }> }; error?: string }>;
        abortMerge: (repoPath: string) => Promise<{ success: boolean; error?: string }>;
        abortRebase: (repoPath: string) => Promise<{ success: boolean; error?: string }>;
        continueRebase: (repoPath: string) => Promise<{ success: boolean; data?: { success: boolean; hadConflicts?: boolean; conflictedFiles?: Array<{ path: string; status: string }> }; error?: string }>;
        skipRebase: (repoPath: string) => Promise<{ success: boolean; data?: { success: boolean; hadConflicts?: boolean; conflictedFiles?: Array<{ path: string; status: string }> }; error?: string }>;
        getConflictedFiles: (repoPath: string) => Promise<{ success: boolean; data?: Array<{ path: string; status: string }>; error?: string }>;
        getConflictFileDiff: (repoPath: string, filePath: string) => Promise<{ success: boolean; data?: { raw: string; hunks: Array<{ ours: string; base: string; theirs: string; startLine: number }> }; error?: string }>;
        resolveConflict: (repoPath: string, filePath: string, resolvedContent: string) => Promise<{ success: boolean; error?: string }>;
        conflictSnapshot: (repoPath: string) => Promise<{ success: boolean; data?: any; code?: string; error?: string }>;
        conflictDocument: (repoPath: string, filePath: string, generation: string) => Promise<{ success: boolean; data?: any; code?: string; error?: string }>;
        applyConflictResolution: (repoPath: string, filePath: string, selections: any[], generation: string, options?: { fileChoice?: string; result?: string }) => Promise<{ success: boolean; data?: any; code?: string; error?: string }>;
        undoConflictResolution: (token: string) => Promise<{ success: boolean; data?: any; code?: string; error?: string }>;
        continueConflictOperation: (repoPath: string) => Promise<{ success: boolean; data?: any; code?: string; error?: string }>;
        skipConflictOperation: (repoPath: string) => Promise<{ success: boolean; data?: any; code?: string; error?: string }>;
        abortConflictOperation: (repoPath: string) => Promise<{ success: boolean; data?: any; code?: string; error?: string }>;
        getPartialDiff: (repoPath: string, filePath: string, target: 'stage' | 'unstage' | 'discard' | 'staged-discard') => Promise<{ success: boolean; data?: import('../../shared/conflicts').PartialDiff; code?: string; error?: string }>;
        applyPartialPatchTransaction: (repoPath: string, target: 'stage' | 'unstage' | 'discard' | 'staged-discard', selections: Array<import('../../shared/conflicts').PartialSelection>, generation: string) => Promise<{ success: boolean; data?: import('../../shared/conflicts').PartialTransactionResult; code?: string; error?: string }>;
        undoPartialTransaction: (transactionId: string) => Promise<{ success: boolean; data?: import('../../shared/conflicts').PartialTransactionResult; code?: string; error?: string }>;
        redoPartialTransaction: (transactionId: string) => Promise<{ success: boolean; data?: import('../../shared/conflicts').PartialTransactionResult; code?: string; error?: string }>;
        getMergeStatus: (repoPath: string) => Promise<{
          success: boolean;
          data?: {
            isMerge: boolean;
            isRebase: boolean;
            isCherryPick?: boolean;
            inProgress: boolean;
            currentStep?: number;
            totalSteps?: number;
            currentCommitSubject?: string;
            branchName?: string;
          };
          error?: string;
        }>;
        getTags: (repoPath: string) => Promise<{ success: boolean; data?: string[]; error?: string }>;
        getUnpushedTags: (repoPath: string) => Promise<{ success: boolean; data?: string[]; error?: string }>;
        getTagSyncStatus: (repoPath: string) => Promise<{ success: boolean; data?: { unpushed: string[]; diverged: string[] }; error?: string }>;
        createTag: (repoPath: string, tagName: string, target?: string) => Promise<{ success: boolean; error?: string }>;
        pushTags: (repoPath: string, remote?: string) => Promise<{ success: boolean; data?: { pushed: string[]; diverged: string[] }; error?: string }>;
        pushTag: (repoPath: string, tagName: string, remote?: string) => Promise<{ success: boolean; error?: string }>;
        syncTagFromRemote: (repoPath: string, tagName: string, remote?: string) => Promise<{ success: boolean; error?: string }>;
        deleteTag: (repoPath: string, tagName: string, deleteRemote?: boolean, remote?: string) => Promise<{ success: boolean; error?: string }>;
        getWorktrees: (repoPath: string) => Promise<{ success: boolean; data?: Array<{ path: string; branch: string; hash: string; locked?: boolean; lockReason?: string; prunable?: boolean; prunableReason?: string }>; error?: string }>;
        addWorktree: (repoPath: string, newPath: string, branch: string, baseBranch?: string) => Promise<{ success: boolean; error?: string }>;
        removeWorktree: (repoPath: string, targetPath: string, force?: boolean) => Promise<{ success: boolean; error?: string }>;
        getBranchCommits: (repoPath: string, branchName: string, maxCount?: number) => Promise<{ success: boolean; data?: any; error?: string }>;
        cherryPick: (repoPath: string, commitHash: string) => Promise<{ success: boolean; data?: { success: boolean; error?: string; hadConflicts?: boolean; needsResolution?: boolean }; error?: string }>;
        abortCherryPick: (repoPath: string) => Promise<{ success: boolean; error?: string }>;
        continueCherryPick: (repoPath: string) => Promise<{ success: boolean; error?: string }>;
        undoCommit: (repoPath: string) => Promise<{ success: boolean; error?: string }>;
        createSafetySnapshot: (repoPath: string, filePaths?: string[]) => Promise<{ success: boolean; snapshotId?: string; error?: string }>;
        restoreSafetySnapshot: (repoPath: string, snapshotId: string) => Promise<{ success: boolean; error?: string }>;
        deleteSafetySnapshot: (repoPath: string, snapshotId: string) => Promise<{ success: boolean; error?: string }>;
        getConflictCandidates: (repoPath: string, filePath: string, generation: string) => Promise<{ success: boolean; data?: any[]; code?: string; error?: string }>;
        previewConflictCandidate: (repoPath: string, filePath: string, generation: string, candidateId: string) => Promise<{ success: boolean; data?: any; code?: string; error?: string }>;
        recordConflictCandidate: (repoPath: string, filePath: string, generation: string, regionId: string, proposedBytes: string) => Promise<{ success: boolean; data?: any; error?: string }>;
        getConflictCandidateRecords: (repoPath: string) => Promise<{ success: boolean; data?: any[]; error?: string }>;
        getConflictCandidateSettings: (repoPath: string) => Promise<{ success: boolean; data?: { enabled: boolean }; code?: string; error?: string }>;
        setConflictCandidateEnabled: (repoPath: string, enabled: boolean) => Promise<{ success: boolean; code?: string; error?: string }>;
        forgetConflictCandidateRecords: (repoPath: string, recordId?: string) => Promise<{ success: boolean; code?: string; error?: string }>;
      };
      app: {
        openDirectory: () => Promise<{ canceled: boolean; path?: string }>;
        openFile: (options?: { filters?: Array<{ name: string; extensions: string[] }> }) => Promise<{ canceled: boolean; path?: string }>;
        resolvePath: (...paths: string[]) => Promise<{ success: boolean; path?: string; error?: string }>;
        exists: (repoPath: string) => Promise<{ success: boolean; exists: boolean; error?: string }>;
        copyToClipboard: (text: string) => Promise<{ success: boolean; error?: string }>;
        showMessageBox: (options: {
          type: 'info' | 'warning' | 'error' | 'question';
          title: string;
          message: string;
          buttons?: string[];
          defaultId?: number;
          cancelId?: number;
          checkboxLabel?: string;
          checkboxChecked?: boolean;
        }) => Promise<{ success: boolean; response?: number; checkboxChecked?: boolean; error?: string }>;
        setTitleBarOverlay?: (isDark: boolean) => Promise<{ success: boolean; error?: string }>;
        isTesting: boolean;
        disableDefaultTab: boolean;
      };
      updates: {
        check: () => Promise<{ success: boolean; current?: string; update?: UpdateInfo | null; error?: string }>;
        skipVersion: (version: string) => Promise<{ success: boolean; error?: string }>;
        getSettings: () => Promise<{ success: boolean; data?: UpdateSettings; error?: string }>;
        onUpdateAvailable: (callback: (info: UpdateInfo) => void) => () => void;
      };
    }
  }
}
