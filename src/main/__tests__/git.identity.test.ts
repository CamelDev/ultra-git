import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { simpleGit } from 'simple-git';
import {
  buildGitEnv,
  clearGitInstances,
  getRepositoryIdentity,
  gitService,
  hasActiveCredentialHelper
} from '../git';
import { conflictService } from '../conflictService';

function createTempRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ultra-git-identity-'));
  execFileSync('git', ['-C', dir, 'init', '-b', 'main'], { stdio: 'ignore' });
  execFileSync('git', ['-C', dir, 'config', '--local', 'user.name', 'Local Original'], { stdio: 'ignore' });
  execFileSync('git', ['-C', dir, 'config', '--local', 'user.email', 'local@example.com'], { stdio: 'ignore' });
  fs.writeFileSync(path.join(dir, 'README.md'), 'initial\n');
  execFileSync('git', ['-C', dir, 'add', '.'], { stdio: 'ignore' });
  execFileSync('git', ['-C', dir, 'commit', '-m', 'initial commit'], { stdio: 'ignore' });
  return dir;
}

describe('Per-process repository identity & credential overrides', () => {
  const tempDirs: string[] = [];

  beforeEach(() => {
    clearGitInstances();
  });

  afterEach(() => {
    clearGitInstances();
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      } catch {
        // Ignore transient Windows file lock cleanup errors
      }
    }
  });

  it('runs simple-git commands (log) for a repo with an active PAT + SSH identity', async () => {
    const repo = createTempRepo();
    tempDirs.push(repo);
    await gitService.setRepositoryIdentity(repo, {
      name: 'GH User',
      email: 'gh@example.com',
      sshKeyPath: 'C:\\Users\\dev\\.ssh\\id_ed25519',
      personalAccessToken: 'ghp_dummy',
      username: 'gh_handle',
      provider: 'github'
    });

    const log: any = await gitService.log(repo, 10);
    const entries = Array.isArray(log) ? log : log?.all ?? log?.commits ?? [];
    expect(JSON.stringify(entries)).toContain('initial commit');
  });

  it('leaves GIT_CONFIG_COUNT untouched when repo uses System Default', () => {
    const repo = path.join(os.tmpdir(), 'sys-default-repo');
    const env = buildGitEnv(repo);
    expect(getRepositoryIdentity(repo)).toBeUndefined();
    expect(hasActiveCredentialHelper(repo)).toBe(false);
    expect(env.GIT_CONFIG_COUNT).toBe(process.env.GIT_CONFIG_COUNT);
  });

  it('injects name, email, SSH command, and provider credential helper via GIT_CONFIG_* env vars', async () => {
    const repo = path.join(os.tmpdir(), 'override-env-repo');
    await gitService.setRepositoryIdentity(repo, {
      name: 'Bitbucket User',
      email: 'bb@example.com',
      sshKeyPath: 'C:\\Users\\dev\\.ssh\\id_ed25519',
      personalAccessToken: 'tok_"quoted"',
      username: 'bb_handle',
      provider: 'bitbucket'
    });

    expect(hasActiveCredentialHelper(repo)).toBe(true);
    const env = buildGitEnv(repo, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'advice.detachedHead', GIT_CONFIG_VALUE_0: 'false' });

    expect(env.GIT_CONFIG_COUNT).toBe('6');
    expect(env.GIT_CONFIG_KEY_0).toBe('advice.detachedHead');
    expect(env.GIT_CONFIG_VALUE_0).toBe('false');
    expect(env.GIT_CONFIG_KEY_1).toBe('user.name');
    expect(env.GIT_CONFIG_VALUE_1).toBe('Bitbucket User');
    expect(env.GIT_CONFIG_KEY_2).toBe('user.email');
    expect(env.GIT_CONFIG_VALUE_2).toBe('bb@example.com');
    expect(env.GIT_CONFIG_KEY_3).toBe('core.sshCommand');
    expect(env.GIT_CONFIG_VALUE_3).toBe('ssh -i "C:/Users/dev/.ssh/id_ed25519" -o IdentitiesOnly=yes');
    expect(env.GIT_CONFIG_KEY_4).toBe('credential.helper');
    expect(env.GIT_CONFIG_VALUE_4).toBe('');
    expect(env.GIT_CONFIG_KEY_5).toBe('credential.helper');
    expect(env.GIT_CONFIG_VALUE_5).toContain('username=bb_handle');
    expect(env.GIT_CONFIG_VALUE_5).toContain('password=tok_\\"quoted\\"');
  });

  it('applies identity per-process during commits without modifying .git/config and restores fallback when cleared', async () => {
    const repo = createTempRepo();
    tempDirs.push(repo);
    const readLocalConfig = (key: string) => {
      try {
        return execFileSync('git', ['-C', repo, 'config', '--local', key], { encoding: 'utf8' }).trim();
      } catch {
        return '';
      }
    };

    execFileSync('git', ['-C', repo, 'config', '--local', 'credential.helper', 'store'], { stdio: 'ignore' });
    execFileSync('git', ['-C', repo, 'config', '--local', 'core.sshCommand', 'ssh -i /orig/key'], { stdio: 'ignore' });

    await gitService.setRepositoryIdentity(repo, {
      name: 'Override Author',
      email: 'override@example.com',
      sshKeyPath: '/override/key',
      personalAccessToken: 'ghp_test_token',
      username: 'override-user',
      provider: 'github'
    });

    // Local .git/config must remain completely untouched
    expect(readLocalConfig('user.name')).toBe('Local Original');
    expect(readLocalConfig('user.email')).toBe('local@example.com');
    expect(readLocalConfig('core.sshCommand')).toBe('ssh -i /orig/key');
    expect(readLocalConfig('credential.helper')).toBe('store');

    // Commit through gitService uses the in-memory override
    fs.writeFileSync(path.join(repo, 'file1.txt'), 'hello\n');
    execFileSync('git', ['-C', repo, 'add', 'file1.txt'], { stdio: 'ignore' });
    await gitService.commit(repo, 'commit with override');
    const overrideAuthor = execFileSync('git', ['-C', repo, 'log', '-1', '--format=%an|%ae'], { encoding: 'utf8' }).trim();
    expect(overrideAuthor).toBe('Override Author|override@example.com');

    // Clearing back to System Default falls back to repo local .git/config
    await gitService.setRepositoryIdentity(repo, { name: '', email: '' });
    fs.writeFileSync(path.join(repo, 'file2.txt'), 'world\n');
    execFileSync('git', ['-C', repo, 'add', 'file2.txt'], { stdio: 'ignore' });
    await gitService.commit(repo, 'commit with system default');
    const fallbackAuthor = execFileSync('git', ['-C', repo, 'log', '-1', '--format=%an|%ae'], { encoding: 'utf8' }).trim();
    expect(fallbackAuthor).toBe('Local Original|local@example.com');

    // Explicit clearLocalCredentialsConfig unsets all local credential/identity keys
    await gitService.clearLocalCredentialsConfig(repo);
    expect(readLocalConfig('user.name')).toBe('');
    expect(readLocalConfig('user.email')).toBe('');
    expect(readLocalConfig('core.sshCommand')).toBe('');
    expect(readLocalConfig('credential.helper')).toBe('');
  });

  it('uses active per-process identity during conflictService.continue without modifying .git/config', async () => {
    const repo = createTempRepo();
    tempDirs.push(repo);
    const rawGit = simpleGit(repo);

    // Create a merge conflict
    execFileSync('git', ['-C', repo, 'checkout', '-b', 'feature'], { stdio: 'ignore' });
    fs.writeFileSync(path.join(repo, 'README.md'), 'feature line\n');
    execFileSync('git', ['-C', repo, 'commit', '-am', 'feature change'], { stdio: 'ignore' });
    execFileSync('git', ['-C', repo, 'checkout', 'main'], { stdio: 'ignore' });
    fs.writeFileSync(path.join(repo, 'README.md'), 'main line\n');
    execFileSync('git', ['-C', repo, 'commit', '-am', 'main change'], { stdio: 'ignore' });
    try {
      execFileSync('git', ['-C', repo, 'merge', 'feature'], { stdio: 'ignore' });
    } catch {
      // Expected merge conflict
    }

    // Resolve conflict manually and stage
    fs.writeFileSync(path.join(repo, 'README.md'), 'resolved line\n');
    execFileSync('git', ['-C', repo, 'add', 'README.md'], { stdio: 'ignore' });

    // Set per-process identity before continuing merge
    await gitService.setRepositoryIdentity(repo, {
      name: 'Conflict Resolver',
      email: 'resolver@example.com'
    });

    await conflictService.continue(repo);

    const mergeAuthor = (await rawGit.raw(['log', '-1', '--format=%an|%ae'])).trim();
    expect(mergeAuthor).toBe('Conflict Resolver|resolver@example.com');
    expect((await rawGit.raw(['config', '--local', 'user.name'])).trim()).toBe('Local Original');
    expect((await rawGit.raw(['config', '--local', 'user.email'])).trim()).toBe('local@example.com');
  });
});
