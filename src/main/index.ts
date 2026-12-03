import { app, shell, BrowserWindow, ipcMain, dialog, clipboard, nativeTheme } from 'electron'
import { join, resolve } from 'path'
import { realpathSync, existsSync } from 'fs'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
// @ts-ignore
import icon from '../../resources/icon.png?asset'
// @ts-ignore
import iconWin from '../../resources/icon-win.png?asset'
import { fixPath } from './env'
import { gitService } from './git'
import { conflictService, ConflictServiceError } from './conflictService'
import { partialPatchService, PartialPatchError } from './partialPatchService'
import { watchDirectory, stopWatching, pauseWatching, resumeWatching } from './watcher'
import { registerUpdateHandlers, scheduleUpdateChecks } from './update'

// Fix the PATH on macOS and Linux before spawning child processes
fixPath()

let mainWindow: BrowserWindow | null = null

// Isolate development userData so dev instances never collide with installed production builds
const isTesting = process.env.ULTRA_GIT_TESTING === 'true' || process.env.NODE_ENV === 'test'
if (is.dev && !isTesting) {
  const devUserData = join(app.getPath('appData'), 'ultra-git-dev')
  app.setPath('userData', devUserData)
}

// Single instance lock — a second launch of UltraGIT focuses the already
// running instance instead of opening a duplicate window.
// The `--no-lock` flag bypasses the lock (used by the E2E suite to run
// multiple isolated app instances in parallel/sequence).
const skipLock = process.argv.includes('--no-lock')
const gotTheLock = skipLock ? true : app.requestSingleInstanceLock()

// Detect headless/test mode
const isHeadful = process.env.ULTRA_GIT_HEADFUL === 'true' || process.env.HEADFUL === 'true'
const isHeadless = !isHeadful && (isTesting || process.env.ULTRA_GIT_HEADLESS === 'true' || process.env.HEADLESS === 'true' || process.argv.includes('--headless'))
console.log(`[UltraGIT] Startup flags: isHeadless=${isHeadless}, isHeadful=${isHeadful}, isTesting=${isTesting}, NODE_ENV=${process.env.NODE_ENV}`)

if (!gotTheLock) {
  // Another UltraGIT instance is already running — quit immediately.
  // The running instance will receive the 'second-instance' event below
  // and restore/focus its own window instead.
  app.quit()
} else {
  app.on('second-instance', () => {
    // A second instance was launched while this one is running.
    // Restore/focus the existing window, or recreate one if it was closed
    // (macOS keeps the app alive after the last window is closed).
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (!isHeadless) {
        if (mainWindow.isMinimized()) mainWindow.restore()
        if (!mainWindow.isVisible()) mainWindow.show()
        // On macOS, also bring a hidden app (Cmd+H) back to the foreground.
        if (process.platform === 'darwin') {
          app.focus({ steal: true })
        }
        mainWindow.focus()
      }
    } else if (app.isReady()) {
      createWindow()
    }
  })
}

function createWindow(): void {
  // Create the browser window.
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    show: !isHeadless,
    autoHideMenuBar: true,
    icon: process.platform === 'win32' ? iconWin : icon,
    titleBarStyle: 'hidden',
    ...(process.platform === 'win32' ? {
      titleBarOverlay: {
        color: nativeTheme.shouldUseDarkColors ? '#1a1d28' : '#f1f5f9',
        symbolColor: nativeTheme.shouldUseDarkColors ? '#94a3b8' : '#334155',
        height: 48
      }
    } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  const showWindow = (): void => {
    if (!isHeadless && mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      console.log('[UltraGIT] Showing mainWindow...')
      mainWindow.show()
      mainWindow.focus()
    }
  }

  mainWindow?.on('ready-to-show', () => {
    console.log('[UltraGIT] ready-to-show event fired')
    showWindow()
  })

  // Fallback to ensure window displays even if ready-to-show is delayed
  setTimeout(showWindow, 2000)

  mainWindow?.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // HMR for renderer base on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.whenReady().then(() => {
  // Second instance — app.quit() is already in progress, so don't register
  // IPC handlers or create a window here.
  if (!gotTheLock) return

  // Set app user model id for windows
  electronApp.setAppUserModelId('com.electron.ultra-git')

  // Default open or close DevTools by F12 in development
  // and ignore CommandOrControl + R in production.
  // see https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  // Register Git IPC Handlers
  ipcMain.handle('git:status', async (_, repoPath) => {
    try {
      const data = await gitService.status(repoPath)
      return { success: true, data: JSON.parse(JSON.stringify(data)) }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:log', async (_, repoPath, maxCount) => {
    try {
      const data = await gitService.log(repoPath, maxCount)
      return { success: true, data: JSON.parse(JSON.stringify(data)) }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:fetch', async (_, repoPath) => {
    try {
      await gitService.fetch(repoPath)
      return { success: true }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:pull', async (_, repoPath, prune) => {
    try {
      const data = await gitService.pull(repoPath, prune)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:pullPreflight', async (_, repoPath) => {
    try {
      const data = await gitService.pullPreflight(repoPath)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:smartPull', async (_, repoPath, options) => {
    pauseWatching()
    try {
      const data = await gitService.smartPull(repoPath, options)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    } finally {
      resumeWatching(true)
    }
  })

  ipcMain.handle('git:push', async (_, repoPath, force, remote, branch, setUpstream) => {
    try {
      const data = await gitService.push(repoPath, force, remote, branch, setUpstream)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:getRemotes', async (_, repoPath) => {
    try {
      const data = await gitService.getRemotes(repoPath)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:addRemote', async (_, repoPath, name, url) => {
    try {
      const data = await gitService.addRemote(repoPath, name, url)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:removeRemote', async (_, repoPath, name) => {
    try {
      const data = await gitService.removeRemote(repoPath, name)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:checkIndexLock', async (_, repoPath) => {
    try {
      const data = await gitService.checkIndexLock(repoPath)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:removeIndexLock', async (_, repoPath) => {
    try {
      const data = await gitService.removeIndexLock(repoPath)
      return { success: data.success, error: data.error, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:checkout', async (_, repoPath, branchName) => {
    try {
      const data = await gitService.checkout(repoPath, branchName)
      return { success: true, data: JSON.parse(JSON.stringify(data)) }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:createBranch', async (_, repoPath, branchName, startPoint) => {
    try {
      const data = await gitService.createBranch(repoPath, branchName, startPoint)
      return { success: true, data: JSON.parse(JSON.stringify(data)) }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:deleteBranch', async (_, repoPath, branchName, force) => {
    try {
      const data = await gitService.deleteBranch(repoPath, branchName, force)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:renameBranch', async (_, repoPath, oldName, newName) => {
    try {
      const data = await gitService.renameBranch(repoPath, oldName, newName)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:getBranches', async (_, repoPath) => {
    try {
      const data = await gitService.getBranches(repoPath)
      return { success: true, data: JSON.parse(JSON.stringify(data)) }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:getCommitFiles', async (_, repoPath, commitHash) => {
    try {
      const data = await gitService.getCommitFiles(repoPath, commitHash)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:getCommitFileDiff', async (_, repoPath, commitHash, filePath, oldPath, status) => {
    try {
      const data = await gitService.getCommitFileDiff(repoPath, commitHash, filePath, oldPath, status)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:getFileHistory', async (_, repoPath, filePath, maxCount) => {
    try {
      const data = await gitService.getFileHistory(repoPath, filePath, maxCount)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:add', async (_, repoPath, filePath, force) => {
    try {
      await gitService.add(repoPath, filePath, force)
      return { success: true }
    } catch (error: any) {
      return {
        success: false,
        error: error.message,
        isIgnoredTracked: !!error.isIgnoredTracked,
        files: error.files
      }
    }
  })

  ipcMain.handle('git:untrack', async (_, repoPath, filePath) => {
    try {
      await gitService.untrack(repoPath, filePath)
      return { success: true }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:addToGitignore', async (_, repoPath, pattern) => {
    try {
      const data = await gitService.addToGitignore(repoPath, pattern)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:reset', async (_, repoPath, filePath) => {
    try {
      await gitService.reset(repoPath, filePath)
      return { success: true }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:applyPatch', async (_, repoPath, patch, options) => {
    try {
      await gitService.applyPatch(repoPath, patch, options)
      return { success: true }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:discardChanges', async (_, repoPath, filePath, isStaged) => {
    try {
      await gitService.discardChanges(repoPath, filePath, isStaged)
      return { success: true }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:resetToCommit', async (_, repoPath, commitHash, mode) => {
    try {
      await gitService.resetToCommit(repoPath, commitHash, mode)
      return { success: true }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:squashCommits', async (_, repoPath, commitHash, message) => {
    try {
      await gitService.squashCommits(repoPath, commitHash, message)
      return { success: true }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:addAll', async (_, repoPath) => {
    try {
      await gitService.addAll(repoPath)
      return { success: true }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:resetAll', async (_, repoPath) => {
    try {
      await gitService.resetAll(repoPath)
      return { success: true }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:commit', async (_, repoPath, message) => {
    try {
      await gitService.commit(repoPath, message)
      return { success: true }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:getActiveFileDiff', async (_, repoPath, filePath, isStaged, oldPath) => {
    try {
      const data = await gitService.getActiveFileDiff(repoPath, filePath, isStaged, oldPath)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:stashAll', async (_, repoPath, message) => {
    try {
      await gitService.stashAll(repoPath, message)
      return { success: true }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:stashList', async (_, repoPath) => {
    try {
      const data = await gitService.stashList(repoPath)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:stashPop', async (_, repoPath, index) => {
    try {
      const data = await gitService.stashPop(repoPath, index)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:stashDrop', async (_, repoPath, index) => {
    try {
      const data = await gitService.stashDrop(repoPath, index)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:getStashFiles', async (_, repoPath, index) => {
    try {
      const data = await gitService.getStashFiles(repoPath, index)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:getStashFileDiff', async (_, repoPath, index, filePath, oldPath, status, isUntracked) => {
    try {
      const data = await gitService.getStashFileDiff(repoPath, index, filePath, oldPath, status, isUntracked)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:setRepositoryIdentity', async (_, repoPath, identity) => {
    const redactedIdentity = identity
      ? { ...identity, personalAccessToken: identity.personalAccessToken ? '[REDACTED]' : undefined }
      : identity
    console.log('Main Process: git:setRepositoryIdentity called for path:', repoPath, 'with identity:', redactedIdentity)
    try {
      const data = await gitService.setRepositoryIdentity(repoPath, identity)
      return { success: true, data }
    } catch (error: any) {
      console.error('Main Process: git:setRepositoryIdentity failed:', error.message)
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:clearLocalCredentialsConfig', async (_, repoPath) => {
    console.log('Main Process: git:clearLocalCredentialsConfig called for path:', repoPath)
    try {
      const data = await gitService.clearLocalCredentialsConfig(repoPath)
      return { success: true, data }
    } catch (error: any) {
      console.error('Main Process: git:clearLocalCredentialsConfig failed:', error.message)
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:validateToken', async (_, { provider, token, email: emailInput }) => {
    try {
      let url = ''
      const headers: Record<string, string> = {
        'User-Agent': 'ultra-git'
      }

      if (provider === 'github') {
        url = 'https://api.github.com/user'
        headers['Authorization'] = `token ${token}`
        headers['Accept'] = 'application/vnd.github.v3+json'
      } else if (provider === 'gitlab') {
        url = 'https://gitlab.com/api/v4/user'
        headers['Authorization'] = `Bearer ${token}`
      } else if (provider === 'bitbucket') {
        url = 'https://api.bitbucket.org/2.0/user'
        if (emailInput) {
          const authString = Buffer.from(`${emailInput}:${token}`).toString('base64')
          headers['Authorization'] = `Basic ${authString}`
        } else {
          headers['Authorization'] = `Bearer ${token}`
        }
      } else if (provider === 'azure-devops') {
        url = 'https://app.vssps.visualstudio.com/_apis/profile/profiles/me?api-version=7.1-preview.1'
        const authString = Buffer.from(`:${token}`).toString('base64')
        headers['Authorization'] = `Basic ${authString}`
        headers['Accept'] = 'application/json'
      } else {
        return { success: false, error: 'Unsupported provider' }
      }

      const response = await fetch(url, { headers })
      if (!response.ok) {
        if (provider === 'azure-devops' && (response.status === 401 || response.status === 403)) {
          return {
            success: false,
            error: 'Azure DevOps authentication failed (401/403). Ensure your Personal Access Token is valid and has at least "User profile (read)" permission.'
          }
        }
        return { success: false, error: `API error: ${response.status} ${response.statusText}` }
      }

      const data: any = await response.json()
      let name = ''
      let email = ''
      let username = ''
      let avatarUrl = ''

      if (provider === 'github') {
        name = data.name || data.login || ''
        email = data.email || `${data.login}@users.noreply.github.com`
        username = data.login || ''
        avatarUrl = data.avatar_url || ''
      } else if (provider === 'gitlab') {
        name = data.name || data.username || ''
        email = data.email || `${data.username}@noreply.gitlab.com`
        username = data.username || ''
        avatarUrl = data.avatar_url || ''
      } else if (provider === 'bitbucket') {
        name = data.display_name || data.username || ''
        email = data.email || ''
        username = data.username || ''
        avatarUrl = data.links?.avatar?.href || ''
      } else if (provider === 'azure-devops') {
        name = data.displayName || data.publicAlias || ''
        email = data.emailAddress || (emailInput || '')
        username = data.publicAlias || data.displayName || ''
        avatarUrl = ''
      }

      return {
        success: true,
        data: { name, email, username, avatarUrl }
      }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:createRemoteRepo', async (_, { provider, token, repoName, makePublic }) => {
    try {
      let url = ''
      const headers: Record<string, string> = {
        'User-Agent': 'ultra-git',
        'Content-Type': 'application/json'
      }
      let body: any = {}

      if (provider === 'github') {
        url = 'https://api.github.com/user/repos'
        headers['Authorization'] = `token ${token}`
        headers['Accept'] = 'application/vnd.github.v3+json'
        body = {
          name: repoName,
          private: !makePublic
        }
      } else if (provider === 'gitlab') {
        url = 'https://gitlab.com/api/v4/projects'
        headers['Authorization'] = `Bearer ${token}`
        body = {
          name: repoName,
          visibility: makePublic ? 'public' : 'private'
        }
      } else {
        return { success: false, error: 'Unsupported provider for automatic repository creation' }
      }

      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body)
      })

      if (!response.ok) {
        const errorText = await response.text()
        return { success: false, error: `API error (${response.status}): ${errorText}` }
      }

      const data = await response.json()
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('dialog:openDirectory', async () => {
    console.log('Main Process: Received dialog:openDirectory request');
    const result = await dialog.showOpenDialog(mainWindow!, {
      properties: ['openDirectory']
    })
    if (result.canceled) {
      return { canceled: true }
    } else {
      return { canceled: false, path: result.filePaths[0] }
    }
  })

  ipcMain.handle('dialog:openFile', async (_, options) => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      properties: ['openFile'],
      ...options
    })
    if (result.canceled) {
      return { canceled: true }
    } else {
      return { canceled: false, path: result.filePaths[0] }
    }
  })

  ipcMain.handle('dialog:showMessageBox', async (_, options) => {
    try {
      const result = await dialog.showMessageBox(mainWindow!, options)
      return { success: true, response: result.response, checkboxChecked: result.checkboxChecked }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('app:resolvePath', async (_, ...paths: string[]) => {
    try {
      const validPaths = paths.filter((p) => typeof p === 'string' && p.trim().length > 0)
      if (validPaths.length === 0) {
        return { success: false, error: 'No path provided' }
      }
      const base = validPaths[0]
      const rest = validPaths.slice(1).map((p) => p.replace(/^[/\\]+/, ''))
      const combined = resolve(base, ...rest)
      try {
        return { success: true, path: realpathSync(combined) }
      } catch {
        return { success: true, path: combined }
      }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('app:exists', async (_, pathStr) => {
    try {
      const exists = existsSync(pathStr)
      return { success: true, exists }
    } catch (error: any) {
      return { success: false, exists: false, error: error.message }
    }
  })

  ipcMain.handle('app:copyToClipboard', async (_, text) => {
    try {
      clipboard.writeText(text)
      return { success: true }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('app:setTitleBarOverlay', async (_, isDark: boolean) => {
    if (process.platform === 'win32' && mainWindow && !mainWindow.isDestroyed()) {
      try {
        mainWindow.setTitleBarOverlay({
          color: isDark ? '#1a1d28' : '#f1f5f9',
          symbolColor: isDark ? '#94a3b8' : '#334155',
          height: 48
        })
        return { success: true }
      } catch (err: any) {
        console.warn('[UltraGIT] Failed to update titleBarOverlay:', err)
        return { success: false, error: err?.message }
      }
    }
    return { success: false }
  })

  ipcMain.handle('app:isTesting', async () => {
    return process.env.ULTRA_GIT_TESTING === 'true'
  })

  ipcMain.handle('git:watchRepo', async (_, repoPath) => {
    try {
      if (!repoPath) {
        stopWatching()
        return { success: true }
      }
      watchDirectory(repoPath, () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('git:repo-changed', repoPath)
        }
      })
      return { success: true }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:merge', async (_, repoPath, sourceBranch, strategy) => {
    pauseWatching()
    try {
      const data = await gitService.merge(repoPath, sourceBranch, strategy)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    } finally {
      resumeWatching(true)
    }
  })

  ipcMain.handle('git:rebase', async (_, repoPath, ontoBranch) => {
    pauseWatching()
    try {
      const data = await gitService.rebase(repoPath, ontoBranch)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    } finally {
      resumeWatching(true)
    }
  })

  ipcMain.handle('git:abortMerge', async (_, repoPath) => {
    pauseWatching()
    try {
      const data = await gitService.abortMerge(repoPath)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    } finally {
      resumeWatching(true)
    }
  })

  ipcMain.handle('git:abortRebase', async (_, repoPath) => {
    pauseWatching()
    try {
      const data = await gitService.abortRebase(repoPath)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    } finally {
      resumeWatching(true)
    }
  })

  ipcMain.handle('git:continueRebase', async (_, repoPath) => {
    pauseWatching()
    try {
      const data = await gitService.continueRebase(repoPath)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    } finally {
      resumeWatching(true)
    }
  })

  ipcMain.handle('git:skipRebase', async (_, repoPath) => {
    pauseWatching()
    try {
      const data = await gitService.skipRebase(repoPath)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    } finally {
      resumeWatching(true)
    }
  })

  ipcMain.handle('git:getConflictedFiles', async (_, repoPath) => {
    try {
      const data = await gitService.getConflictedFiles(repoPath)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:getConflictFileDiff', async (_, repoPath, filePath) => {
    try {
      const data = await gitService.getConflictFileDiff(repoPath, filePath)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:resolveConflict', async (_, repoPath, filePath, resolvedContent) => {
    try {
      const data = await gitService.resolveConflict(repoPath, filePath, resolvedContent)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  // Conflict operations use the authoritative stage-based service. Keep these
  // channels separate from the legacy marker parser while the workbench rolls
  // over to typed snapshots.
  ipcMain.handle('conflict:snapshot', async (_, repoPath) => {
    try { return { success: true, data: await conflictService.getSnapshot(repoPath) } }
    catch (error: any) { return { success: false, code: error.code ?? 'PREFLIGHT_FAILED', error: error.message } }
  })
  ipcMain.handle('conflict:document', async (_, repoPath, filePath, generation) => {
    try { return { success: true, data: await conflictService.getDocument(repoPath, filePath, generation) } }
    catch (error: any) { return { success: false, code: error.code ?? 'PREFLIGHT_FAILED', error: error.message } }
  })
  ipcMain.handle('conflict:apply', async (_, repoPath, filePath, selections, generation, options) => {
    try { return { success: true, data: await conflictService.apply(repoPath, filePath, selections, generation, options) } }
    catch (error: any) { return { success: false, code: error.code ?? 'PREFLIGHT_FAILED', error: error.message } }
  })
  ipcMain.handle('conflict:undo', async (_, token) => {
    try { return { success: true, data: await conflictService.undo(token) } }
    catch (error: any) { return { success: false, code: error.code ?? 'UNDO_EXPIRED', error: error.message } }
  })
  ipcMain.handle('conflict:candidate-settings', async (_, repoPath) => {
    try { return { success: true, data: await conflictService.candidates.getSettings(repoPath) } }
    catch (error: any) { return { success: false, error: error.message } }
  })
  ipcMain.handle('conflict:candidate-settings-set', async (_, repoPath, enabled) => {
    try { return { success: true, data: await conflictService.candidates.setEnabled(repoPath, enabled === true) } }
    catch (error: any) { return { success: false, error: error.message } }
  })
  ipcMain.handle('conflict:candidate-records', async (_, repoPath) => {
    try { return { success: true, data: await conflictService.candidates.listRecords(repoPath) } }
    catch (error: any) { return { success: false, error: error.message } }
  })
  ipcMain.handle('conflict:candidates', async (_, repoPath, filePath, generation) => {
    try { const document = await conflictService.getDocument(repoPath, filePath, generation); return { success: true, data: await conflictService.candidates.generate(repoPath, document) } }
    catch (error: any) { return { success: false, code: error.code ?? 'PREFLIGHT_FAILED', error: error.message } }
  })
  ipcMain.handle('conflict:candidate-preview', async (_, repoPath, filePath, generation, candidateId) => {
    try { const document = await conflictService.getDocument(repoPath, filePath, generation); return { success: true, data: await conflictService.candidates.preview(repoPath, document, candidateId) } }
    catch (error: any) { return { success: false, code: error.code ?? 'STALE_DIFF', error: error.message } }
  })
  ipcMain.handle('conflict:candidate-record', async (_, repoPath, filePath, generation, regionId, proposedBytes) => {
    try { const document = await conflictService.getDocument(repoPath, filePath, generation); return { success: true, data: await conflictService.candidates.recordConfirmed(repoPath, document, regionId, proposedBytes) } }
    catch (error: any) { return { success: false, code: error.code ?? 'PREFLIGHT_FAILED', error: error.message } }
  })
  ipcMain.handle('conflict:candidate-forget', async (_, repoPath, id) => {
    try { return { success: true, data: await conflictService.candidates.forget(repoPath, id) } }
    catch (error: any) { return { success: false, error: error.message } }
  })

  // Ordinary diffs use opaque, generation-bound selections. Conflict paths are
  // deliberately rejected by PartialPatchService and must use conflict:*.
  ipcMain.handle('partial:getDiff', async (_, repoPath, filePath, target) => {
    try { return { success: true, data: await partialPatchService.getPartialDiff(repoPath, filePath, target) } }
    catch (error: any) { return { success: false, code: error instanceof PartialPatchError ? error.code : 'PREFLIGHT_FAILED', error: error.message } }
  })
  ipcMain.handle('partial:apply', async (_, repoPath, target, selections, generation) => {
    try { return { success: true, data: await partialPatchService.apply(repoPath, target, selections, generation) } }
    catch (error: any) { return { success: false, code: error instanceof PartialPatchError ? error.code : 'PREFLIGHT_FAILED', error: error.message } }
  })
  ipcMain.handle('partial:undo', async (_, transactionId) => {
    try { return { success: true, data: await partialPatchService.undo(transactionId) } }
    catch (error: any) { return { success: false, code: error instanceof PartialPatchError ? error.code : 'UNDO_EXPIRED', error: error.message } }
  })
  ipcMain.handle('partial:redo', async (_, transactionId) => {
    try { return { success: true, data: await partialPatchService.redo(transactionId) } }
    catch (error: any) { return { success: false, code: error instanceof PartialPatchError ? error.code : 'UNDO_EXPIRED', error: error.message } }
  })
  ipcMain.handle('conflict:continue', async (_, repoPath) => {
    try { return { success: true, data: await conflictService.continue(repoPath) } }
    catch (error: any) { return { success: false, code: error.code ?? 'PREFLIGHT_FAILED', error: error.message } }
  })
  ipcMain.handle('conflict:skip', async (_, repoPath) => {
    try { return { success: true, data: await conflictService.skip(repoPath) } }
    catch (error: any) { return { success: false, code: error.code ?? 'PREFLIGHT_FAILED', error: error.message } }
  })
  ipcMain.handle('conflict:abort', async (_, repoPath) => {
    try { return { success: true, data: await conflictService.abort(repoPath) } }
    catch (error: any) { return { success: false, code: error.code ?? 'PREFLIGHT_FAILED', error: error.message } }
  })

  ipcMain.handle('git:getMergeStatus', async (_, repoPath) => {
    try {
      const data = await gitService.getMergeStatus(repoPath)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:getTags', async (_, repoPath) => {
    try {
      const data = await gitService.getTags(repoPath)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:getUnpushedTags', async (_, repoPath) => {
    try {
      const data = await gitService.getUnpushedTags(repoPath)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:getTagSyncStatus', async (_, repoPath) => {
    try {
      const data = await gitService.getTagSyncStatus(repoPath)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:createTag', async (_, repoPath, tagName, target) => {
    try {
      await gitService.createTag(repoPath, tagName, target)
      return { success: true }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:pushTags', async (_, repoPath, remote) => {
    try {
      const data = await gitService.pushTags(repoPath, remote)
      return { success: true, data }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:pushTag', async (_, repoPath, tagName, remote) => {
    try {
      await gitService.pushTag(repoPath, tagName, remote)
      return { success: true }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:syncTagFromRemote', async (_, repoPath, tagName, remote) => {
    try {
      await gitService.syncTagFromRemote(repoPath, tagName, remote)
      return { success: true }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:deleteTag', async (_, repoPath, tagName, deleteRemote, remote) => {
    try {
      await gitService.deleteTag(repoPath, tagName, deleteRemote, remote)
      return { success: true }
    } catch (error: any) {
      console.error('Failed to delete tag:', error)
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:getWorktrees', async (_, repoPath) => {
    try {
      const data = await gitService.getWorktrees(repoPath)
      return { success: true, data }
    } catch (error: any) {
      console.error('Failed to get worktrees:', error)
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:addWorktree', async (_, repoPath, newPath, branch, baseBranch) => {
    try {
      await gitService.addWorktree(repoPath, newPath, branch, baseBranch)
      return { success: true }
    } catch (error: any) {
      console.error('Failed to add worktree:', error)
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:removeWorktree', async (_, repoPath, targetPath, force = false) => {
    try {
      await gitService.removeWorktree(repoPath, targetPath, Boolean(force))
      return { success: true }
    } catch (error: any) {
      console.error('Failed to remove worktree:', error)
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:getBranchCommits', async (_, repoPath, branchName, maxCount) => {
    try {
      const data = await gitService.getBranchCommits(repoPath, branchName, maxCount)
      return { success: true, data: JSON.parse(JSON.stringify(data)) }
    } catch (error: any) {
      console.error('Failed to get branch commits:', error)
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:cherryPick', async (_, repoPath, commitHash) => {
    try {
      const data = await gitService.cherryPick(repoPath, commitHash)
      return { success: true, data }
    } catch (error: any) {
      console.error('Failed to cherry-pick:', error)
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:abortCherryPick', async (_, repoPath) => {
    try {
      const data = await gitService.abortCherryPick(repoPath)
      return { success: true, data }
    } catch (error: any) {
      console.error('Failed to abort cherry-pick:', error)
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:continueCherryPick', async (_, repoPath) => {
    try {
      const data = await gitService.continueCherryPick(repoPath)
      return { success: true, data }
    } catch (error: any) {
      console.error('Failed to continue cherry-pick:', error)
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:undoCommit', async (_, repoPath) => {
    try {
      return await gitService.undoCommit(repoPath)
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:createSafetySnapshot', async (_, repoPath, filePaths) => {
    try {
      return await gitService.createSafetySnapshot(repoPath, filePaths)
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:restoreSafetySnapshot', async (_, repoPath, snapshotId) => {
    try {
      return await gitService.restoreSafetySnapshot(repoPath, snapshotId)
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('git:deleteSafetySnapshot', async (_, repoPath, snapshotId) => {
    try {
      return await gitService.deleteSafetySnapshot(repoPath, snapshotId)
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  // Update checker IPC handlers
  registerUpdateHandlers(() => mainWindow)

  createWindow()

  // Schedule update checks (runs only when packaged; dev/test: no ping)
  scheduleUpdateChecks(() => mainWindow)

  app.on('activate', function () {
    // On macOS it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// Quit when all windows are closed.
app.on('window-all-closed', () => {
  stopWatching()
  app.quit()
})
