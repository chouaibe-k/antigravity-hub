/* ==========================================================================
   Antigravity Hub — Core Application Engine
   Live GitHub Sync • Antigravity Registry Sync • Command Palette • Bridge
   ========================================================================== */

(() => {
  'use strict';

  const STORAGE_KEYS = {
    theme: 'ag_hub_theme',
    archived: 'ag_hub_archived',
    notes: 'ag_hub_notes',
    resolvedQ: 'ag_hub_resolved_q',
    addedQ: 'ag_hub_added_q',
    customProjects: 'ag_hub_custom_projects',
    settings: 'ag_hub_settings',
    cachedRegistry: 'ag_hub_cached_registry',
    layout: 'ag_hub_layout'
  };

  const DEFAULT_SETTINGS = {
    githubUser: 'chouaibe-k',
    githubToken: '',
    geminiKey: '',
    geminiModel: 'gemini-2.5-flash',
    antigravityUrl: 'https://antigravity.google/'
  };

  // App State
  const state = {
    registry: null,
    projects: [],
    liveReposBySlug: new Map(),
    view: 'overview',      // overview | questions | activity | archived
    category: 'all',       // all | android | os | web | media | extensions
    search: '',
    sortBy: 'recent',      // recent | name | questions | category
    layout: localStorage.getItem(STORAGE_KEYS.layout) || 'grid',
    selectedProjectId: null,
    activePromptType: 'resume',
    lastSyncTime: null,
    syncMode: 'Registry',
    deferredInstallPrompt: null,
    cmdkIndex: 0
  };

  // Persisted Local Data
  const store = {
    archived: loadJSON(STORAGE_KEYS.archived, []),
    notes: loadJSON(STORAGE_KEYS.notes, {}),
    resolvedQ: loadJSON(STORAGE_KEYS.resolvedQ, {}),
    addedQ: loadJSON(STORAGE_KEYS.addedQ, {}),
    customProjects: loadJSON(STORAGE_KEYS.customProjects, []),
    settings: { ...DEFAULT_SETTINGS, ...loadJSON(STORAGE_KEYS.settings, {}) }
  };

  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      console.warn('localStorage save failed:', e);
    }
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function relativeTime(isoString) {
    if (!isoString) return '—';
    const d = new Date(isoString);
    if (Number.isNaN(d.getTime())) return '—';
    const diffMs = Date.now() - d.getTime();
    const mins = Math.floor(diffMs / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    if (days < 30) return `${days}d ago`;
    const months = Math.floor(days / 30);
    if (months < 12) return `${months}mo ago`;
    return `${Math.floor(months / 12)}y ago`;
  }

  function toast(message) {
    const container = document.getElementById('toast-container');
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(6px)';
      el.style.transition = 'all 0.2s ease';
      setTimeout(() => el.remove(), 220);
    }, 3000);
  }

  // ==========================================================================
  // Data Helpers
  // ==========================================================================

  function isArchived(id) {
    return store.archived.includes(id);
  }

  function getProjectQuestions(project) {
    const base = Array.isArray(project.openQuestions) ? project.openQuestions : [];
    const added = Array.isArray(store.addedQ[project.id]) ? store.addedQ[project.id] : [];
    return [...base, ...added].map((text, idx) => {
      const qKey = `${project.id}::${text}`;
      return {
        key: qKey,
        index: idx,
        text,
        resolved: Boolean(store.resolvedQ[qKey])
      };
    });
  }

  function getUnresolvedCount(project) {
    return getProjectQuestions(project).filter(q => !q.resolved).length;
  }

  function normalizeCategorySlug(catSlug) {
    if (catSlug === 'ai') return 'media';
    return catSlug || 'web';
  }

  function inferCategoryFromRepo(repo) {
    const text = `${repo.name} ${repo.description || ''} ${repo.language || ''}`.toLowerCase();
    if (text.includes('android') || text.includes('apk') || text.includes('mobile') || text.includes('islam')) {
      return { category: 'Mobile & Android', categorySlug: 'android' };
    }
    if (text.includes('windows') || text.includes('os') || text.includes('tray') || text.includes('shell') || text.includes('c#') || text.includes('go')) {
      return { category: 'Desktop & OS', categorySlug: 'os' };
    }
    if (text.includes('extension') || text.includes('chrome')) {
      return { category: 'Browser Extensions', categorySlug: 'extensions' };
    }
    if (text.includes('video') || text.includes('drama') || text.includes('iptv') || text.includes('torrent') || text.includes('ai')) {
      return { category: 'Media & AI', categorySlug: 'media' };
    }
    return { category: 'Web & Corporate', categorySlug: 'web' };
  }

  // ==========================================================================
  // Live Sync Engine (Antigravity Registry + GitHub API)
  // ==========================================================================

  function setSyncIndicator(status, label) {
    const dot = document.getElementById('sync-dot');
    const txt = document.getElementById('sync-status-label');
    const btn = document.getElementById('sync-now-btn');
    dot.className = 'status-dot' + (status === 'syncing' ? ' syncing' : status === 'offline' ? ' offline' : '');
    txt.textContent = label;
    btn.classList.toggle('spinning', status === 'syncing');
  }

  async function syncAll(silent = false) {
    setSyncIndicator('syncing', 'Syncing...');

    // 1. Load projects.json from same origin (with cache-busting)
    let registryData = null;
    try {
      const res = await fetch(`./projects.json?t=${Date.now()}`, { cache: 'no-store' });
      if (res.ok) {
        registryData = await res.json();
        saveJSON(STORAGE_KEYS.cachedRegistry, registryData);
      }
    } catch (e) {
      console.warn('Registry fetch failed, falling back to cache:', e);
    }

    if (!registryData) {
      registryData = loadJSON(STORAGE_KEYS.cachedRegistry, { owner: {}, projects: [] });
    }
    state.registry = registryData;

    // 2. Sync live repositories from GitHub API
    const ghUser = (store.settings.githubUser || 'chouaibe-k').trim();
    const ghToken = (store.settings.githubToken || '').trim();
    let liveRepos = [];
    let ghConnected = false;

    try {
      const endpoint = ghToken
        ? 'https://api.github.com/user/repos?per_page=100&sort=pushed&affiliation=owner'
        : `https://api.github.com/users/${encodeURIComponent(ghUser)}/repos?per_page=100&sort=pushed`;
      const headers = { Accept: 'application/vnd.github+json' };
      if (ghToken) headers.Authorization = `Bearer ${ghToken}`;

      const res = await fetch(endpoint, { headers });
      if (res.ok) {
        liveRepos = await res.json();
        ghConnected = true;
      }
    } catch (e) {
      console.warn('GitHub live sync unavailable:', e);
    }

    // 3. Merge Registry + Custom Projects + Live GitHub Metadata
    state.liveReposBySlug.clear();
    liveRepos.forEach(r => {
      if (r && r.full_name) {
        state.liveReposBySlug.set(r.full_name.toLowerCase(), r);
      }
    });

    const baseProjects = (registryData.projects || []).map(p => ({ ...p }));
    const merged = [...baseProjects, ...store.customProjects.map(p => ({ ...p }))];
    const trackedRepos = new Set();

    merged.forEach(p => {
      const ghSlug = p.sources?.github?.repo?.toLowerCase();
      const ghCoreSlug = p.sources?.githubCore?.repo?.toLowerCase();
      if (ghSlug) trackedRepos.add(ghSlug);
      if (ghCoreSlug) trackedRepos.add(ghCoreSlug);

      const live = ghSlug ? state.liveReposBySlug.get(ghSlug) : null;
      if (live) {
        p.lastUpdated = live.pushed_at || p.lastUpdated;
        p.sources.github.visibility = live.private ? 'private' : 'public';
        p.liveGithub = {
          language: live.language,
          stars: live.stargazers_count,
          openIssues: live.open_issues_count,
          defaultBranch: live.default_branch,
          isArchivedOnGitHub: live.archived,
          pushedAt: live.pushed_at
        };
        if (live.homepage && !p.sources.live) {
          p.sources.live = { url: live.homepage, label: 'Open Live App' };
        }
      }
    });

    // Discover any brand-new GitHub repos not yet in projects.json
    liveRepos.forEach(repo => {
      const slug = repo.full_name.toLowerCase();
      if (trackedRepos.has(slug)) return;
      if (repo.name.toLowerCase() === 'antigravity-hub') return;

      const inferred = inferCategoryFromRepo(repo);
      merged.push({
        id: `gh-${repo.name.toLowerCase().replace(/[^a-z0-9-]+/g, '-')}`,
        name: repo.name,
        tagline: repo.description || 'Auto-discovered live from GitHub',
        category: inferred.category,
        categorySlug: inferred.categorySlug,
        type: 'GitHub Repository (Live Synced)',
        status: repo.archived ? 'Archived on GitHub' : 'Live Synced',
        badge: repo.private ? 'Private' : 'Active',
        lastUpdated: repo.pushed_at,
        description: repo.description || `Repository ${repo.full_name} synced live via GitHub API.`,
        techStack: repo.language ? [repo.language, 'GitHub'] : ['GitHub'],
        sources: {
          github: {
            repo: repo.full_name,
            url: repo.html_url,
            visibility: repo.private ? 'private' : 'public'
          },
          ...(repo.homepage ? { live: { url: repo.homepage, label: 'Open Live Link' } } : {})
        },
        highlights: [
          `Automatically discovered from @${ghUser} via live GitHub sync`,
          `Default branch: ${repo.default_branch || 'main'}`
        ],
        openQuestions: [],
        liveGithub: {
          language: repo.language,
          stars: repo.stargazers_count,
          openIssues: repo.open_issues_count,
          defaultBranch: repo.default_branch,
          isArchivedOnGitHub: repo.archived,
          pushedAt: repo.pushed_at
        }
      });
    });

    state.projects = merged;
    state.lastSyncTime = new Date();
    state.syncMode = ghConnected
      ? (ghToken ? 'GitHub (Full + Private)' : 'GitHub Live + Registry')
      : 'Offline Registry Cache';

    document.getElementById('sync-source-label').textContent = state.syncMode;
    document.getElementById('sync-time-label').textContent = state.lastSyncTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    document.getElementById('jump-antigravity').href = store.settings.antigravityUrl || DEFAULT_SETTINGS.antigravityUrl;

    setSyncIndicator(ghConnected ? 'online' : 'offline', ghConnected ? 'Connected' : 'Cached Mode');
    renderAll();

    if (!silent) {
      toast(ghConnected
        ? `Synced ${state.projects.length} projects live (${liveRepos.length} GitHub repos)`
        : `Loaded ${state.projects.length} projects from cached registry`);
    }
  }

  // ==========================================================================
  // Filtering, Sorting & Counts
  // ==========================================================================

  function getFilteredProjects() {
    const q = state.search.toLowerCase().trim();
    const list = state.projects.filter(p => {
      const archived = isArchived(p.id);
      if (state.view === 'archived') {
        if (!archived) return false;
      } else {
        if (archived) return false;
        if (state.view === 'overview' && state.category !== 'all') {
          if (normalizeCategorySlug(p.categorySlug) !== state.category) return false;
        }
      }

      if (!q) return true;
      const haystack = [
        p.name,
        p.tagline,
        p.description,
        p.category,
        p.status,
        ...(p.techStack || []),
        ...(p.aliases || []),
        p.sources?.github?.repo || '',
        p.sources?.drive?.folderName || '',
        ...getProjectQuestions(p).map(item => item.text),
        store.notes[p.id] || ''
      ].join(' ').toLowerCase();

      return haystack.includes(q);
    });

    list.sort((a, b) => {
      if (state.sortBy === 'name') return a.name.localeCompare(b.name);
      if (state.sortBy === 'questions') return getUnresolvedCount(b) - getUnresolvedCount(a);
      if (state.sortBy === 'category') return a.category.localeCompare(b.category) || a.name.localeCompare(b.name);
      const da = a.lastUpdated ? new Date(a.lastUpdated).getTime() : 0;
      const db = b.lastUpdated ? new Date(b.lastUpdated).getTime() : 0;
      return db - da;
    });

    return list;
  }

  function updateSidebarCountsAndMetrics() {
    const active = state.projects.filter(p => !isArchived(p.id));
    const archived = state.projects.filter(p => isArchived(p.id));

    const catCounts = { android: 0, os: 0, web: 0, media: 0, extensions: 0 };
    let totalOpenQuestions = 0;
    let ghCount = 0;
    let driveCount = 0;

    active.forEach(p => {
      const slug = normalizeCategorySlug(p.categorySlug);
      if (catCounts[slug] !== undefined) catCounts[slug]++;
      totalOpenQuestions += getUnresolvedCount(p);
      if (p.sources?.github) ghCount++;
      if (p.sources?.drive) driveCount++;
    });

    document.getElementById('count-all').textContent = active.length;
    document.getElementById('count-archived').textContent = archived.length;
    document.getElementById('count-questions').textContent = totalOpenQuestions;
    document.getElementById('count-activity').textContent = active.length;

    Object.entries(catCounts).forEach(([k, v]) => {
      const el = document.getElementById(`count-${k}`);
      if (el) el.textContent = v;
    });

    document.getElementById('stat-active').textContent = active.length;
    document.getElementById('stat-total-sub').textContent = archived.length ? `+ ${archived.length} archived` : 'tracked';
    document.getElementById('stat-github').textContent = ghCount;
    document.getElementById('stat-drive').textContent = driveCount;
    document.getElementById('stat-questions').textContent = totalOpenQuestions;
  }

  // ==========================================================================
  // Rendering Views
  // ==========================================================================

  function openDirectWorkspace(projectId = null) {
    closeDossier();
    state.view = 'workspace';
    document.querySelectorAll('.nav-item[data-view]').forEach(b => b.classList.remove('active'));
    const navBtn = document.getElementById('nav-workspace-btn');
    if (navBtn) navBtn.classList.add('active');
    renderAll();
    if (window.AntigravityWorkspace) {
      const targetId = projectId || state.projects.find(p => !isArchived(p.id))?.id;
      if (targetId) window.AntigravityWorkspace.openProject(targetId);
    }
  }

  function renderAll() {
    updateSidebarCountsAndMetrics();
    updateViewHeaders();

    const scrollEl = document.getElementById('content-scroll');
    const headerEl = document.getElementById('view-header');
    const container = document.getElementById('main-content');
    const workspaceRoot = document.getElementById('workspace-root');
    const overviewControls = document.getElementById('overview-controls');
    const metricsStrip = document.getElementById('metrics-strip');

    if (state.view === 'workspace') {
      scrollEl.classList.add('workspace-mode');
      headerEl.style.display = 'none';
      metricsStrip.style.display = 'none';
      container.style.display = 'none';
      workspaceRoot.style.display = 'flex';
      if (window.AntigravityWorkspace && state.projects.length > 0) {
        if (!workspaceRoot.innerHTML.trim()) {
          window.AntigravityWorkspace.openProject(null);
        } else {
          window.AntigravityWorkspace.render();
        }
      }
      return;
    }

    scrollEl.classList.remove('workspace-mode');
    headerEl.style.display = 'flex';
    container.style.display = 'block';
    workspaceRoot.style.display = 'none';

    if (state.view === 'overview' || state.view === 'archived') {
      overviewControls.style.display = 'flex';
      metricsStrip.style.display = state.view === 'overview' && state.category === 'all' ? 'grid' : 'none';
      renderProjectsView(container);
    } else if (state.view === 'questions') {
      overviewControls.style.display = 'none';
      metricsStrip.style.display = 'none';
      renderQuestionsView(container);
    } else if (state.view === 'activity') {
      overviewControls.style.display = 'none';
      metricsStrip.style.display = 'none';
      renderActivityView(container);
    }

    if (state.selectedProjectId) {
      renderDossierContent(state.selectedProjectId);
    }
  }

  function updateViewHeaders() {
    const titleEl = document.getElementById('view-title');
    const subEl = document.getElementById('view-subtitle');
    const catTitles = {
      all: ['All Projects', 'Unified live overview of your Antigravity projects, GitHub repositories, and Google Drive folders.'],
      android: ['Mobile & Android', 'Android APKs, PWAs, mobile security tools, and personal distribution hubs.'],
      os: ['Desktop & OS', 'Windows utilities, system tray monitors, native security tools, and Linux distributions.'],
      web: ['Web & Corporate', 'Client websites, corporate portals, and production web properties.'],
      media: ['Media & AI', 'Streaming engines, AI studios, media players, and executive automation skills.'],
      extensions: ['Browser Extensions', 'Chrome Manifest V3 productivity extensions and browser utilities.']
    };

    if (state.view === 'overview') {
      const [t, s] = catTitles[state.category] || catTitles.all;
      titleEl.textContent = t;
      subEl.textContent = s;
    } else if (state.view === 'questions') {
      titleEl.textContent = 'Open Questions & Next Steps';
      subEl.textContent = 'Cross-project tracker of every unresolved question, technical decision, and follow-up task.';
    } else if (state.view === 'activity') {
      titleEl.textContent = 'Live Activity Timeline';
      subEl.textContent = 'Chronological feed sorted by most recent GitHub pushes and Google Drive updates.';
    } else if (state.view === 'archived') {
      titleEl.textContent = 'Archived Projects';
      subEl.textContent = 'Locally archived projects kept out of your active workspace. Restore any project with one click.';
    }
  }

  function badgeClass(project) {
    if (isArchived(project.id)) return 'archived';
    const b = (project.badge || '').toLowerCase();
    if (b === 'shipped') return 'shipped';
    if (b === 'private') return 'private';
    return 'active';
  }

  function renderProjectsView(container) {
    const list = getFilteredProjects();
    if (list.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <h3>${state.view === 'archived' ? 'No archived projects' : 'No matching projects found'}</h3>
          <p>${state.view === 'archived'
            ? 'Open any project dossier and click "Archive Project" to tuck it away here.'
            : 'Try clearing your search filter or click "Sync Live" to check GitHub.'}</p>
        </div>
      `;
      return;
    }

    if (state.layout === 'table') {
      const rows = list.map(p => {
        const openQ = getUnresolvedCount(p);
        const archived = isArchived(p.id);
        return `
          <tr data-open-project="${escapeHtml(p.id)}">
            <td>
              <div style="font-weight:600;color:var(--text-primary);">${escapeHtml(p.name)}</div>
              <div style="font-size:12px;color:var(--text-muted);">${escapeHtml(p.tagline)}</div>
            </td>
            <td><span class="card-category">${escapeHtml(p.category)}</span></td>
            <td><span class="status-badge ${badgeClass(p)}">${archived ? 'Archived' : escapeHtml(p.status)}</span></td>
            <td><span class="card-time">${relativeTime(p.lastUpdated)}</span></td>
            <td>${openQ > 0 ? `<span class="q-indicator">${openQ} open</span>` : '<span style="color:var(--text-muted);font-size:12px;">Clear</span>'}</td>
            <td style="text-align:right;" onclick="event.stopPropagation()">
              ${renderQuickLinks(p)}
            </td>
          </tr>
        `;
      }).join('');

      container.innerHTML = `
        <div class="projects-table-wrap">
          <table class="projects-table">
            <thead>
              <tr>
                <th>Project</th>
                <th>Category</th>
                <th>Status</th>
                <th>Updated</th>
                <th>Questions</th>
                <th style="text-align:right;">Links</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      `;
    } else {
      const cards = list.map(p => {
        const openQ = getUnresolvedCount(p);
        const archived = isArchived(p.id);
        const tags = (p.techStack || []).slice(0, 3).map(t => `<span class="tech-tag">${escapeHtml(t)}</span>`).join('');
        return `
          <article class="project-card" data-open-project="${escapeHtml(p.id)}">
            <div>
              <div class="card-top">
                <span class="card-category">${escapeHtml(p.category)}</span>
                <span class="status-badge ${badgeClass(p)}">${archived ? 'Archived' : escapeHtml(p.status)}</span>
              </div>
              <h3 class="card-title">${escapeHtml(p.name)}</h3>
              <p class="card-tagline">${escapeHtml(p.tagline)}</p>
              <div class="card-meta-row">${tags}</div>
            </div>
            <div class="card-footer">
              <div class="card-time">
                <span>${relativeTime(p.lastUpdated)}</span>
                ${openQ > 0 ? `<span class="q-indicator">${openQ} Q</span>` : ''}
              </div>
              <div class="card-links" onclick="event.stopPropagation()">
                ${renderQuickLinks(p)}
              </div>
            </div>
          </article>
        `;
      }).join('');

      container.innerHTML = `<div class="projects-grid">${cards}</div>`;
    }

    container.querySelectorAll('[data-open-project]').forEach(el => {
      el.addEventListener('click', () => openDossier(el.dataset.openProject));
    });

    container.querySelectorAll('[data-work-project]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openDirectWorkspace(btn.dataset.workProject);
      });
    });
  }

  function renderQuickLinks(p) {
    let html = `<button class="card-work-btn" data-work-project="${escapeHtml(p.id)}" title="Work directly on this project in AI Studio">Work Here</button>`;
    if (p.sources?.live?.url) {
      html += `<a class="icon-link-btn" href="${escapeHtml(p.sources.live.url)}" target="_blank" rel="noopener" title="Open Live App">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
      </a>`;
    }
    if (p.sources?.github?.url) {
      html += `<a class="icon-link-btn" href="${escapeHtml(p.sources.github.url)}" target="_blank" rel="noopener" title="Open GitHub (${escapeHtml(p.sources.github.visibility || 'repo')})">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22"/></svg>
      </a>`;
    }
    if (p.sources?.drive?.url) {
      html += `<a class="icon-link-btn" href="${escapeHtml(p.sources.drive.url)}" target="_blank" rel="noopener" title="Open Google Drive Folder">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
      </a>`;
    }
    return html;
  }

  function renderQuestionsView(container) {
    const q = state.search.toLowerCase().trim();
    const items = [];
    state.projects.filter(p => !isArchived(p.id)).forEach(p => {
      getProjectQuestions(p).forEach(item => {
        if (!q || item.text.toLowerCase().includes(q) || p.name.toLowerCase().includes(q)) {
          items.push({ project: p, ...item });
        }
      });
    });

    items.sort((a, b) => Number(a.resolved) - Number(b.resolved));

    if (items.length === 0) {
      container.innerHTML = `<div class="empty-state"><h3>All clear</h3><p>No open questions match your current filter.</p></div>`;
      return;
    }

    container.innerHTML = `<div class="questions-list">${items.map(it => `
      <div class="question-row ${it.resolved ? 'resolved' : ''}">
        <div class="question-left">
          <button class="question-check" data-toggle-q="${escapeHtml(it.key)}" aria-label="Toggle Resolved">✓</button>
          <div>
            <div class="question-text">${escapeHtml(it.text)}</div>
            <button class="question-project-link" data-open-project="${escapeHtml(it.project.id)}">${escapeHtml(it.project.name)} &middot; ${escapeHtml(it.project.category)}</button>
          </div>
        </div>
        <button class="btn" data-ask-q="${escapeHtml(it.project.id)}" data-q-text="${escapeHtml(it.text)}">Copy for Antigravity</button>
      </div>
    `).join('')}</div>`;

    container.querySelectorAll('[data-toggle-q]').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.toggleQ;
        store.resolvedQ[key] = !store.resolvedQ[key];
        saveJSON(STORAGE_KEYS.resolvedQ, store.resolvedQ);
        renderAll();
      });
    });

    container.querySelectorAll('[data-open-project]').forEach(btn => {
      btn.addEventListener('click', () => openDossier(btn.dataset.openProject));
    });

    container.querySelectorAll('[data-ask-q]').forEach(btn => {
      btn.addEventListener('click', () => {
        const p = state.projects.find(x => x.id === btn.dataset.askQ);
        const prompt = `In my project "${p?.name || ''}" (${p?.sources?.github?.repo || p?.sources?.drive?.folderName || ''}), please help me resolve this open question:\n\n- ${btn.dataset.qText}`;
        navigator.clipboard.writeText(prompt);
        toast('Copied question prompt for Antigravity');
      });
    });
  }

  function renderActivityView(container) {
    const q = state.search.toLowerCase().trim();
    const list = state.projects
      .filter(p => !isArchived(p.id))
      .filter(p => !q || p.name.toLowerCase().includes(q) || p.tagline.toLowerCase().includes(q))
      .sort((a, b) => new Date(b.lastUpdated || 0) - new Date(a.lastUpdated || 0));

    container.innerHTML = `<div class="activity-list">${list.map(p => {
      const sourceMeta = [
        p.sources?.github ? `GitHub: ${p.sources.github.repo} (${p.sources.github.visibility || 'public'})` : null,
        p.sources?.drive ? `Drive: ${p.sources.drive.folderName}` : null
      ].filter(Boolean).join('  •  ');
      const dateLabel = p.lastUpdated ? new Date(p.lastUpdated).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : 'Unknown';

      return `
        <div class="activity-row" data-open-project="${escapeHtml(p.id)}">
          <div class="activity-info">
            <h4>${escapeHtml(p.name)} <span class="status-badge ${badgeClass(p)}" style="margin-left:6px;">${escapeHtml(p.status)}</span></h4>
            <p>${escapeHtml(sourceMeta || p.tagline)}</p>
          </div>
          <div class="activity-time">${dateLabel} (${relativeTime(p.lastUpdated)})</div>
        </div>
      `;
    }).join('')}</div>`;

    container.querySelectorAll('[data-open-project]').forEach(el => {
      el.addEventListener('click', () => openDossier(el.dataset.openProject));
    });
  }

  // ==========================================================================
  // Slide-Over Project Dossier Drawer
  // ==========================================================================

  function openDossier(projectId) {
    state.selectedProjectId = projectId;
    state.activePromptType = 'resume';
    renderDossierContent(projectId);
    document.getElementById('drawer-backdrop').classList.add('open');
    document.getElementById('dossier-drawer').classList.add('open');
    document.getElementById('dossier-drawer').setAttribute('aria-hidden', 'false');
    loadLiveCommits(projectId);
  }

  function closeDossier() {
    state.selectedProjectId = null;
    document.getElementById('drawer-backdrop').classList.remove('open');
    document.getElementById('dossier-drawer').classList.remove('open');
    document.getElementById('dossier-drawer').setAttribute('aria-hidden', 'true');
  }

  function buildAntigravityPrompt(p, type) {
    const repo = p.sources?.github?.repo ? `GitHub repo: ${p.sources.github.repo}` : '';
    const drive = p.sources?.drive?.folderId ? `Google Drive folder: "${p.sources.drive.folderName}" (ID: ${p.sources.drive.folderId})` : '';
    const context = [repo, drive].filter(Boolean).join(' | ');
    const openQs = getProjectQuestions(p).filter(q => !q.resolved).map(q => `- ${q.text}`).join('\n');

    if (type === 'audit') {
      return `Give me a complete status audit of "${p.name}" (${context}). Check the latest files, summarize recent progress, highlight any issues or pending deployments, and update my Antigravity Hub registry.`;
    }
    if (type === 'questions') {
      return `Let's tackle the open questions for "${p.name}" (${context}):\n${openQs || '- Review roadmap and suggest the highest-impact next milestone.'}`;
    }
    if (type === 'sync') {
      return `Sync all latest artifacts and backups for "${p.name}" into my Google Drive subfolder inside My Drive > Antigravity (${drive || 'create dedicated subfolder under 1fGEFbV1iQX1jm6CTXyWxp6T4O0XxuNYn'}) and run ./hub.py sync to update Antigravity Hub.`;
    }
    return `Let's resume work on "${p.name}" (${context}). Inspect the current codebase/files, check recent changes, and let me know where we left off so we can continue.`;
  }

  function renderDossierContent(projectId) {
    const p = state.projects.find(x => x.id === projectId);
    if (!p) return;

    const archived = isArchived(p.id);
    document.getElementById('drawer-category').textContent = p.category;
    const statusEl = document.getElementById('drawer-status');
    statusEl.textContent = archived ? 'Archived' : p.status;
    statusEl.className = `status-badge ${badgeClass(p)}`;

    const visEl = document.getElementById('drawer-visibility');
    if (p.sources?.github?.visibility) {
      visEl.style.display = 'inline-block';
      visEl.textContent = `GitHub ${p.sources.github.visibility}`;
    } else {
      visEl.style.display = 'none';
    }

    document.getElementById('drawer-title').textContent = p.name;
    document.getElementById('drawer-tagline').textContent = p.tagline;
    document.getElementById('drawer-description').textContent = p.description || p.tagline;

    // Tech stack
    document.getElementById('drawer-stack').innerHTML = (p.techStack || [])
      .map(t => `<span class="tech-tag">${escapeHtml(t)}</span>`).join('');

    // Direct Resources
    const resEl = document.getElementById('drawer-resources');
    const links = [];
    if (p.sources?.live?.url) {
      links.push(`<a class="resource-chip primary-chip" href="${escapeHtml(p.sources.live.url)}" target="_blank" rel="noopener">${escapeHtml(p.sources.live.label || 'Open Live App')} ↗</a>`);
    }
    if (p.sources?.github?.url) {
      links.push(`<a class="resource-chip" href="${escapeHtml(p.sources.github.url)}" target="_blank" rel="noopener">GitHub Repo ↗</a>`);
    }
    if (p.sources?.githubCore?.url) {
      links.push(`<a class="resource-chip" href="${escapeHtml(p.sources.githubCore.url)}" target="_blank" rel="noopener">Core Repo (${escapeHtml(p.sources.githubCore.visibility)}) ↗</a>`);
    }
    if (p.sources?.drive?.url) {
      links.push(`<a class="resource-chip" href="${escapeHtml(p.sources.drive.url)}" target="_blank" rel="noopener">Google Drive Folder ↗</a>`);
    }
    if (p.sources?.drive?.apkFile?.downloadUrl) {
      links.push(`<a class="resource-chip" href="${escapeHtml(p.sources.drive.apkFile.downloadUrl)}" target="_blank" rel="noopener">Download APK (${escapeHtml(p.sources.drive.apkFile.name)}) ↓</a>`);
    }
    if (p.sources?.drive?.fullWebsiteZip?.url) {
      links.push(`<a class="resource-chip" href="${escapeHtml(p.sources.drive.fullWebsiteZip.url)}" target="_blank" rel="noopener">Website ZIP (${escapeHtml(p.sources.drive.fullWebsiteZip.size)}) ↓</a>`);
    }
    if (p.sources?.drive?.databaseSql?.url) {
      links.push(`<a class="resource-chip" href="${escapeHtml(p.sources.drive.databaseSql.url)}" target="_blank" rel="noopener">database.sql ↓</a>`);
    }
    resEl.innerHTML = links.join('') || '<span class="field-help">No external links attached yet.</span>';

    // Bridge prompt preview
    document.getElementById('bridge-prompt-preview').textContent = buildAntigravityPrompt(p, state.activePromptType);
    document.querySelectorAll('[data-prompt-type]').forEach(btn => {
      btn.classList.toggle('btn-primary', btn.dataset.promptType === state.activePromptType);
    });

    // Highlights
    document.getElementById('drawer-highlights').innerHTML = (p.highlights || [])
      .map(h => `<li>${escapeHtml(h)}</li>`).join('') || '<li>Tracked inside Antigravity Hub</li>';

    // Open Questions
    const qList = getProjectQuestions(p);
    const qContainer = document.getElementById('drawer-questions');
    qContainer.innerHTML = qList.length
      ? qList.map(it => `
          <div class="question-row ${it.resolved ? 'resolved' : ''}" style="padding:10px 12px;">
            <div class="question-left">
              <button class="question-check" data-drawer-q="${escapeHtml(it.key)}" aria-label="Toggle Resolved">✓</button>
              <div class="question-text" style="font-size:12.5px;">${escapeHtml(it.text)}</div>
            </div>
          </div>
        `).join('')
      : '<span class="field-help">No open questions logged for this project.</span>';

    qContainer.querySelectorAll('[data-drawer-q]').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.drawerQ;
        store.resolvedQ[key] = !store.resolvedQ[key];
        saveJSON(STORAGE_KEYS.resolvedQ, store.resolvedQ);
        renderAll();
      });
    });

    // Notes
    const notesEl = document.getElementById('drawer-notes');
    notesEl.value = store.notes[p.id] || '';

    // Archive button
    const archBtn = document.getElementById('drawer-archive-btn');
    archBtn.textContent = archived ? 'Restore to Active' : 'Archive Project';
  }

  async function loadLiveCommits(projectId) {
    const section = document.getElementById('drawer-commits-section');
    const listEl = document.getElementById('drawer-commits');
    const p = state.projects.find(x => x.id === projectId);
    const repo = p?.sources?.github?.repo;

    if (!repo) {
      section.style.display = 'none';
      return;
    }

    const token = (store.settings.githubToken || '').trim();
    if (p.sources.github.visibility === 'private' && !token) {
      section.style.display = 'block';
      listEl.innerHTML = `<div class="field-help">Connect a GitHub Token in <strong>Connections</strong> to view live commits for private repo <code>${escapeHtml(repo)}</code>.</div>`;
      return;
    }

    section.style.display = 'block';
    listEl.innerHTML = `<div class="field-help">Loading latest commits from GitHub...</div>`;

    try {
      const headers = { Accept: 'application/vnd.github+json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`https://api.github.com/repos/${repo}/commits?per_page=5`, { headers });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const commits = await res.json();
      if (!Array.isArray(commits) || commits.length === 0) {
        listEl.innerHTML = `<div class="field-help">No commits found on default branch yet.</div>`;
        return;
      }
      listEl.innerHTML = commits.map(c => `
        <a class="commit-item" href="${escapeHtml(c.html_url)}" target="_blank" rel="noopener">
          <span class="commit-msg">${escapeHtml((c.commit?.message || '').split('\n')[0])}</span>
          <span class="commit-sha">${escapeHtml((c.sha || '').slice(0, 7))} &middot; ${relativeTime(c.commit?.author?.date)}</span>
        </a>
      `).join('');
    } catch {
      listEl.innerHTML = `<div class="field-help">Live commits unavailable (API limit or private repo).</div>`;
    }
  }

  // ==========================================================================
  // Cloud Push Back to chouaibe-k/antigravity-hub (Optional with GitHub Token)
  // ==========================================================================

  async function pushRegistryToGitHub() {
    const token = (store.settings.githubToken || '').trim();
    if (!token) {
      toast('Add a GitHub Token first to push changes back to GitHub.');
      return;
    }
    const repo = state.registry?.owner?.hubRepo || 'chouaibe-k/antigravity-hub';
    const headers = {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    };

    try {
      const getRes = await fetch(`https://api.github.com/repos/${repo}/contents/projects.json`, { headers });
      if (!getRes.ok) throw new Error('Could not read projects.json from repo');
      const existing = await getRes.json();

      const updatedPayload = buildExportPayload();
      const jsonText = JSON.stringify(updatedPayload, null, 2) + '\n';
      const encoded = btoa(unescape(encodeURIComponent(jsonText)));

      const putRes = await fetch(`https://api.github.com/repos/${repo}/contents/projects.json`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          message: 'chore: sync projects.json updates from Antigravity Hub App',
          content: encoded,
          sha: existing.sha
        })
      });

      if (!putRes.ok) throw new Error(`Push failed (${putRes.status})`);
      toast('Saved & pushed updated projects.json to GitHub!');
    } catch (err) {
      toast(`Cloud push error: ${err.message}`);
    }
  }

  function buildExportPayload() {
    const mergedProjects = state.projects.map(p => {
      const cleaned = { ...p };
      delete cleaned.liveGithub;
      const openOnly = getProjectQuestions(p).filter(q => !q.resolved).map(q => q.text);
      cleaned.openQuestions = openOnly;
      if (store.notes[p.id]) cleaned.notes = store.notes[p.id];
      return cleaned;
    });
    return {
      ...(state.registry || {}),
      updatedAt: new Date().toISOString(),
      projects: mergedProjects
    };
  }

  // ==========================================================================
  // Command Palette (Ctrl + K)
  // ==========================================================================

  function openCmdK() {
    const modal = document.getElementById('cmdk-modal');
    const input = document.getElementById('cmdk-input');
    modal.classList.add('open');
    input.value = '';
    state.cmdkIndex = 0;
    renderCmdK('');
    setTimeout(() => input.focus(), 20);
  }

  function closeCmdK() {
    document.getElementById('cmdk-modal').classList.remove('open');
  }

  function getCmdKItems(query) {
    const q = query.toLowerCase().trim();
    const actions = [
      { type: 'action', title: 'Open Work Directly (AI Studio + Code Editor)', sub: 'Edit GitHub files, commit, and chat with Gemini right here', run: () => openDirectWorkspace() },
      { type: 'action', title: 'Sync Live from GitHub & Registry', sub: 'Refresh repositories and timestamps', run: () => syncAll(false) },
      { type: 'action', title: 'Open Antigravity Workspace', sub: store.settings.antigravityUrl, run: () => window.open(store.settings.antigravityUrl, '_blank') },
      { type: 'action', title: 'Open Google Drive: My Drive > Antigravity', sub: 'Root project storage folder', run: () => window.open('https://drive.google.com/drive/folders/1fGEFbV1iQX1jm6CTXyWxp6T4O0XxuNYn', '_blank') },
      { type: 'action', title: 'Register New Project', sub: 'Add a project manually to Hub', run: () => openModal('add-project-modal') },
      { type: 'action', title: 'Configure Connections & GitHub Token', sub: 'Enable private repo sync & cloud write-back', run: () => openSettingsModal() }
    ];

    const projectItems = state.projects.map(p => ({
      type: 'project',
      title: p.name,
      sub: `${p.category} • ${p.tagline}`,
      run: () => openDossier(p.id)
    }));

    return [...projectItems, ...actions].filter(item =>
      !q || item.title.toLowerCase().includes(q) || item.sub.toLowerCase().includes(q)
    ).slice(0, 12);
  }

  function renderCmdK(query) {
    const items = getCmdKItems(query);
    if (state.cmdkIndex >= items.length) state.cmdkIndex = 0;
    const el = document.getElementById('cmdk-results');

    if (items.length === 0) {
      el.innerHTML = `<div style="padding:20px;text-align:center;color:var(--text-muted);font-size:13px;">No matching projects or commands</div>`;
      return;
    }

    el.innerHTML = items.map((it, idx) => `
      <button class="cmdk-item ${idx === state.cmdkIndex ? 'selected' : ''}" data-cmdk-idx="${idx}">
        <div>
          <div class="cmdk-item-title">${escapeHtml(it.title)}</div>
          <div class="cmdk-item-sub">${escapeHtml(it.sub)}</div>
        </div>
        <span class="tech-tag">${it.type === 'project' ? 'Project' : 'Action'}</span>
      </button>
    `).join('');

    el.querySelectorAll('[data-cmdk-idx]').forEach(btn => {
      btn.addEventListener('click', () => {
        const chosen = items[Number(btn.dataset.cmdkIdx)];
        closeCmdK();
        if (chosen) chosen.run();
      });
    });
  }

  // ==========================================================================
  // Modals & Event Wiring
  // ==========================================================================

  function openModal(id) {
    document.getElementById(id).classList.add('open');
  }

  function closeAllModals() {
    document.querySelectorAll('.modal-overlay').forEach(m => m.classList.remove('open'));
  }

  function openSettingsModal() {
    document.getElementById('setting-antigravity-url').value = store.settings.antigravityUrl || DEFAULT_SETTINGS.antigravityUrl;
    document.getElementById('setting-github-user').value = store.settings.githubUser || 'chouaibe-k';
    document.getElementById('setting-github-token').value = store.settings.githubToken || '';
    document.getElementById('setting-gemini-key').value = store.settings.geminiKey || '';
    document.getElementById('setting-gemini-model').value = store.settings.geminiModel || 'gemini-2.5-flash';
    openModal('settings-modal');
  }

  function initTheme() {
    const saved = localStorage.getItem(STORAGE_KEYS.theme) || 'dark';
    document.documentElement.setAttribute('data-theme', saved);
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme') || 'dark';
    const next = current === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem(STORAGE_KEYS.theme, next);
  }

  function initEvents() {
    // Sidebar Navigation
    document.querySelectorAll('.nav-item[data-view]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (btn.dataset.view === 'workspace') {
          document.getElementById('sidebar').classList.remove('mobile-open');
          openDirectWorkspace();
          return;
        }
        state.view = btn.dataset.view;
        state.category = btn.dataset.cat || 'all';
        document.querySelectorAll('.nav-item[data-view]').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById('sidebar').classList.remove('mobile-open');
        renderAll();
      });
    });

    // Mobile drawer toggle
    document.getElementById('mobile-menu-btn').addEventListener('click', () => {
      document.getElementById('sidebar').classList.toggle('mobile-open');
    });

    // Theme toggle
    document.getElementById('theme-toggle-btn').addEventListener('click', toggleTheme);

    // Search
    document.getElementById('global-search').addEventListener('input', (e) => {
      state.search = e.target.value;
      renderAll();
    });

    // Sort & Layout
    document.getElementById('sort-select').addEventListener('change', (e) => {
      state.sortBy = e.target.value;
      renderAll();
    });

    const gridBtn = document.getElementById('layout-grid-btn');
    const tableBtn = document.getElementById('layout-table-btn');
    const applyLayoutBtns = () => {
      gridBtn.classList.toggle('active', state.layout === 'grid');
      tableBtn.classList.toggle('active', state.layout === 'table');
    };
    applyLayoutBtns();

    gridBtn.addEventListener('click', () => {
      state.layout = 'grid';
      localStorage.setItem(STORAGE_KEYS.layout, 'grid');
      applyLayoutBtns();
      renderAll();
    });
    tableBtn.addEventListener('click', () => {
      state.layout = 'table';
      localStorage.setItem(STORAGE_KEYS.layout, 'table');
      applyLayoutBtns();
      renderAll();
    });

    // Topbar actions
    document.getElementById('sync-now-btn').addEventListener('click', () => syncAll(false));
    document.getElementById('add-project-btn').addEventListener('click', () => openModal('add-project-modal'));
    document.getElementById('open-settings-btn').addEventListener('click', openSettingsModal);
    document.getElementById('open-connections-mini').addEventListener('click', openSettingsModal);
    document.getElementById('open-desktop-help-btn').addEventListener('click', () => openModal('desktop-modal'));

    // Drawer controls
    document.getElementById('close-drawer-btn').addEventListener('click', closeDossier);
    document.getElementById('drawer-backdrop').addEventListener('click', closeDossier);

    document.querySelectorAll('[data-prompt-type]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.activePromptType = btn.dataset.promptType;
        if (state.selectedProjectId) renderDossierContent(state.selectedProjectId);
      });
    });

    document.getElementById('copy-bridge-prompt-btn').addEventListener('click', () => {
      const txt = document.getElementById('bridge-prompt-preview').textContent;
      navigator.clipboard.writeText(txt);
      toast('Prompt copied — paste into Antigravity');
    });

    document.getElementById('launch-antigravity-btn').addEventListener('click', () => {
      const txt = document.getElementById('bridge-prompt-preview').textContent;
      navigator.clipboard.writeText(txt);
      toast('Prompt copied — opening Antigravity...');
      window.open(store.settings.antigravityUrl || DEFAULT_SETTINGS.antigravityUrl, '_blank', 'noopener');
    });

    document.getElementById('add-question-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = document.getElementById('new-question-input');
      const val = input.value.trim();
      if (!val || !state.selectedProjectId) return;
      if (!Array.isArray(store.addedQ[state.selectedProjectId])) {
        store.addedQ[state.selectedProjectId] = [];
      }
      store.addedQ[state.selectedProjectId].push(val);
      saveJSON(STORAGE_KEYS.addedQ, store.addedQ);
      input.value = '';
      renderAll();
      toast('Added open question');
    });

    document.getElementById('drawer-notes').addEventListener('input', (e) => {
      if (!state.selectedProjectId) return;
      store.notes[state.selectedProjectId] = e.target.value;
      saveJSON(STORAGE_KEYS.notes, store.notes);
    });

    document.getElementById('drawer-archive-btn').addEventListener('click', () => {
      const id = state.selectedProjectId;
      if (!id) return;
      if (isArchived(id)) {
        store.archived = store.archived.filter(x => x !== id);
        toast('Project restored to Active');
      } else {
        store.archived.push(id);
        toast('Project archived locally');
      }
      saveJSON(STORAGE_KEYS.archived, store.archived);
      closeDossier();
      renderAll();
    });

    document.getElementById('drawer-copy-cli-btn').addEventListener('click', () => {
      if (!state.selectedProjectId) return;
      navigator.clipboard.writeText(`./hub.py inspect ${state.selectedProjectId}`);
      toast(`Copied: ./hub.py inspect ${state.selectedProjectId}`);
    });

    document.getElementById('drawer-work-direct-btn').addEventListener('click', () => {
      if (!state.selectedProjectId) return;
      openDirectWorkspace(state.selectedProjectId);
    });

    // Modals close
    document.querySelectorAll('.close-modal-btn').forEach(btn => {
      btn.addEventListener('click', closeAllModals);
    });
    document.querySelectorAll('.modal-overlay').forEach(overlay => {
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) closeAllModals();
      });
    });

    // Save Settings
    document.getElementById('save-settings-btn').addEventListener('click', () => {
      store.settings = {
        antigravityUrl: document.getElementById('setting-antigravity-url').value.trim() || DEFAULT_SETTINGS.antigravityUrl,
        githubUser: document.getElementById('setting-github-user').value.trim() || 'chouaibe-k',
        githubToken: document.getElementById('setting-github-token').value.trim(),
        geminiKey: document.getElementById('setting-gemini-key').value.trim(),
        geminiModel: document.getElementById('setting-gemini-model').value || 'gemini-2.5-flash'
      };
      saveJSON(STORAGE_KEYS.settings, store.settings);
      closeAllModals();
      syncAll(false);
      if (state.view === 'workspace' && window.AntigravityWorkspace) {
        window.AntigravityWorkspace.openProject(null);
      }
    });

    document.getElementById('push-cloud-btn').addEventListener('click', pushRegistryToGitHub);

    document.getElementById('export-json-btn').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(buildExportPayload(), null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'projects.json';
      a.click();
      URL.revokeObjectURL(url);
      toast('Exported projects.json backup');
    });

    // Add Project Form
    document.getElementById('add-project-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = document.getElementById('add-name').value.trim();
      const tagline = document.getElementById('add-tagline').value.trim();
      const [categorySlug, category] = document.getElementById('add-category').value.split('|');
      const status = document.getElementById('add-status').value.trim() || 'Active';
      const ghUrl = document.getElementById('add-github').value.trim();
      const driveUrl = document.getElementById('add-drive').value.trim();
      const stack = document.getElementById('add-stack').value.split(',').map(s => s.trim()).filter(Boolean);

      const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + Date.now().toString(36).slice(-3);
      const sources = {};
      if (ghUrl) {
        const match = ghUrl.match(/github\.com\/([^/]+\/[^/?#]+)/i);
        sources.github = { repo: match ? match[1].replace(/\.git$/, '') : name, url: ghUrl, visibility: 'public' };
      }
      if (driveUrl) {
        const match = driveUrl.match(/folders\/([a-zA-Z0-9_-]+)/);
        sources.drive = { folderName: name, folderId: match ? match[1] : '', url: driveUrl };
      }

      store.customProjects.push({
        id,
        name,
        tagline,
        category,
        categorySlug,
        type: 'Custom Project',
        status,
        badge: 'Active',
        lastUpdated: new Date().toISOString(),
        description: tagline,
        techStack: stack.length ? stack : ['Antigravity'],
        sources,
        highlights: ['Added directly from Antigravity Hub standalone app'],
        openQuestions: []
      });
      saveJSON(STORAGE_KEYS.customProjects, store.customProjects);
      e.target.reset();
      closeAllModals();
      syncAll(true);
      toast(`Registered "${name}" in Antigravity Hub`);
    });

    // Command Palette Keyboard Navigation
    const cmdkInput = document.getElementById('cmdk-input');
    cmdkInput.addEventListener('input', () => {
      state.cmdkIndex = 0;
      renderCmdK(cmdkInput.value);
    });

    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openCmdK();
        return;
      }

      const cmdkOpen = document.getElementById('cmdk-modal').classList.contains('open');
      if (cmdkOpen) {
        const items = getCmdKItems(cmdkInput.value);
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          state.cmdkIndex = (state.cmdkIndex + 1) % Math.max(items.length, 1);
          renderCmdK(cmdkInput.value);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          state.cmdkIndex = (state.cmdkIndex - 1 + Math.max(items.length, 1)) % Math.max(items.length, 1);
          renderCmdK(cmdkInput.value);
        } else if (e.key === 'Enter' && items[state.cmdkIndex]) {
          e.preventDefault();
          const chosen = items[state.cmdkIndex];
          closeCmdK();
          chosen.run();
        } else if (e.key === 'Escape') {
          closeCmdK();
        }
        return;
      }

      if (e.key === 'Escape') {
        closeDossier();
        closeAllModals();
      }
    });

    // PWA Install Prompt
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      document.getElementById('pwa-install-btn').classList.add('visible');
    });

    document.getElementById('pwa-install-btn').addEventListener('click', async () => {
      if (!state.deferredInstallPrompt) {
        openModal('desktop-modal');
        return;
      }
      state.deferredInstallPrompt.prompt();
      const result = await state.deferredInstallPrompt.userChoice;
      if (result.outcome === 'accepted') {
        toast('Antigravity Hub installed as standalone desktop app!');
        document.getElementById('pwa-install-btn').classList.remove('visible');
      }
      state.deferredInstallPrompt = null;
    });

    // URL Hash shortcuts
    if (window.location.hash === '#questions') {
      state.view = 'questions';
    } else if (window.location.hash === '#workspace') {
      state.view = 'workspace';
    } else if (window.location.hash === '#sync') {
      setTimeout(() => syncAll(false), 300);
    }
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  // Expose internal bridge for workspace.js
  window.AntigravityHubAPI = {
    getProjects: () => state.projects,
    getSettings: () => store.settings,
    updateSettings: (patch) => {
      store.settings = { ...store.settings, ...patch };
      saveJSON(STORAGE_KEYS.settings, store.settings);
    },
    isArchived,
    getProjectQuestions,
    toggleQuestion: (key) => {
      store.resolvedQ[key] = !store.resolvedQ[key];
      saveJSON(STORAGE_KEYS.resolvedQ, store.resolvedQ);
      updateSidebarCountsAndMetrics();
    },
    getNotes: (id) => store.notes[id] || '',
    toast,
    openSettings: openSettingsModal
  };

  // Boot
  initTheme();
  initEvents();
  registerServiceWorker();
  syncAll(true);
})();
