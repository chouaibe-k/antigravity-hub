/* ==========================================================================
   Antigravity Hub — Direct Workspace Studio (Live GitHub IDE + Gemini Agent)
   Work directly inside the standalone window: browse repos, edit & commit
   files, create GitHub issues, and collaborate with Gemini 2.5 Flash/Pro.
   ========================================================================== */

(() => {
  'use strict';

  const CHAT_STORAGE_KEY = 'ag_hub_ai_chats';

  const ws = {
    projectId: null,
    branch: 'main',
    files: [],
    fileFilter: '',
    leftTab: 'files',         // files | tasks
    mobilePane: 'ai',         // files | editor | ai
    activeFile: null,         // { path, sha, originalContent, content, isNew }
    issues: [],
    loadingFiles: false,
    loadingFileContent: false,
    aiSending: false,
    includeOpenFile: true,
    codeBlockRegistry: [],
    chats: loadChats()
  };

  function loadChats() {
    try {
      return JSON.parse(localStorage.getItem(CHAT_STORAGE_KEY) || '{}');
    } catch {
      return {};
    }
  }

  function saveChats() {
    try {
      localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(ws.chats));
    } catch (e) {
      console.warn('Could not persist AI chat history:', e);
    }
  }

  function ctx() {
    return window.AntigravityHubAPI;
  }

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function decodeBase64Utf8(b64) {
    const clean = (b64 || '').replace(/\s/g, '');
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  }

  function encodeBase64Utf8(str) {
    const bytes = new TextEncoder().encode(str);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
  }

  function ghHeaders() {
    const token = (ctx().getSettings().githubToken || '').trim();
    const h = { Accept: 'application/vnd.github+json' };
    if (token) h.Authorization = `Bearer ${token}`;
    return h;
  }

  function getActiveProject() {
    const projects = ctx().getProjects();
    if (!projects.length) return null;
    let p = projects.find(x => x.id === ws.projectId);
    if (!p) {
      p = projects[0];
      ws.projectId = p.id;
    }
    return p;
  }

  // ==========================================================================
  // Public Entrypoint: Open a Project Directly in Studio
  // ==========================================================================

  async function openProject(projectId) {
    const targetId = projectId || ws.projectId || ctx().getProjects()[0]?.id || null;
    const changed = ws.projectId !== targetId;
    ws.projectId = targetId;
    if (changed) {
      ws.files = [];
      ws.issues = [];
      ws.activeFile = null;
      ws.fileFilter = '';
      ws.leftTab = 'files';
    }
    render();
    await loadRepoData();
  }

  async function loadRepoData() {
    const p = getActiveProject();
    if (!p) return;
    const repo = p.sources?.github?.repo;
    if (!repo) {
      ws.files = [];
      ws.issues = [];
      ws.branch = 'local';
      renderFilesPane();
      return;
    }

    ws.loadingFiles = true;
    renderFilesPane();

    const token = (ctx().getSettings().githubToken || '').trim();
    const isPrivate = p.sources.github.visibility === 'private';
    if (isPrivate && !token) {
      ws.loadingFiles = false;
      ws.files = [];
      renderFilesPane();
      return;
    }

    try {
      // Detect default branch
      const repoRes = await fetch(`https://api.github.com/repos/${repo}`, { headers: ghHeaders() });
      if (repoRes.ok) {
        const repoMeta = await repoRes.json();
        ws.branch = repoMeta.default_branch || 'main';
      } else {
        ws.branch = p.liveGithub?.defaultBranch || 'main';
      }

      const branchPill = document.getElementById('ws-branch-pill');
      if (branchPill) branchPill.textContent = `branch: ${ws.branch}`;

      // Fetch recursive file tree
      const treeRes = await fetch(
        `https://api.github.com/repos/${repo}/git/trees/${encodeURIComponent(ws.branch)}?recursive=1`,
        { headers: ghHeaders() }
      );
      if (treeRes.ok) {
        const treeData = await treeRes.json();
        ws.files = (treeData.tree || [])
          .filter(item => item.type === 'blob')
          .filter(item => !item.path.includes('node_modules/') && !item.path.startsWith('.git/'))
          .sort((a, b) => a.path.localeCompare(b.path));
      } else {
        ws.files = [];
      }

      // Fetch open issues
      const issRes = await fetch(
        `https://api.github.com/repos/${repo}/issues?state=open&per_page=20`,
        { headers: ghHeaders() }
      );
      if (issRes.ok) {
        const all = await issRes.json();
        ws.issues = Array.isArray(all) ? all.filter(i => !i.pull_request) : [];
      }
    } catch (e) {
      console.warn('Workspace repo fetch failed:', e);
    } finally {
      ws.loadingFiles = false;
      renderFilesPane();
    }
  }

  async function openRepoFile(filePath) {
    const p = getActiveProject();
    const repo = p?.sources?.github?.repo;
    if (!repo) return;

    ws.loadingFileContent = true;
    ws.mobilePane = 'editor';
    renderMobilePanes();
    renderEditorPane();

    try {
      const encodedPath = filePath.split('/').map(encodeURIComponent).join('/');
      const res = await fetch(
        `https://api.github.com/repos/${repo}/contents/${encodedPath}?ref=${encodeURIComponent(ws.branch)}`,
        { headers: ghHeaders() }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data.size > 800000) {
        ctx().toast('File is larger than 800 KB — open it on GitHub instead.');
        ws.loadingFileContent = false;
        renderEditorPane();
        return;
      }
      const text = data.encoding === 'base64' ? decodeBase64Utf8(data.content) : (data.content || '');
      ws.activeFile = {
        path: filePath,
        sha: data.sha,
        originalContent: text,
        content: text,
        isNew: false
      };
    } catch (err) {
      ctx().toast(`Could not open ${filePath}: ${err.message}`);
    } finally {
      ws.loadingFileContent = false;
      renderFilesPane();
      renderEditorPane();
    }
  }

  function createNewFile() {
    const p = getActiveProject();
    if (!p) return;
    const path = window.prompt('Enter new file path (e.g. notes.md or src/helper.js):', 'notes.md');
    if (!path || !path.trim()) return;
    const cleanPath = path.trim().replace(/^\/+/, '');
    ws.activeFile = {
      path: cleanPath,
      sha: null,
      originalContent: '',
      content: '',
      isNew: true
    };
    ws.mobilePane = 'editor';
    renderMobilePanes();
    renderEditorPane();
    ctx().toast(`Created draft "${cleanPath}" — edit or generate with AI, then Commit.`);
  }

  async function commitActiveFile() {
    const p = getActiveProject();
    const repo = p?.sources?.github?.repo;
    if (!repo || !ws.activeFile) return;

    const token = (ctx().getSettings().githubToken || '').trim();
    if (!token) {
      ctx().toast('Connect a GitHub Token in Connections to commit directly.');
      ctx().openSettings();
      return;
    }

    const msgInput = document.getElementById('ws-commit-msg');
    const message = (msgInput?.value || '').trim() ||
      `${ws.activeFile.isNew ? 'Add' : 'Update'} ${ws.activeFile.path} via Antigravity Hub`;

    const btn = document.getElementById('ws-commit-btn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Committing...';
    }

    try {
      const encodedPath = ws.activeFile.path.split('/').map(encodeURIComponent).join('/');
      const body = {
        message,
        content: encodeBase64Utf8(ws.activeFile.content),
        branch: ws.branch
      };
      if (ws.activeFile.sha) body.sha = ws.activeFile.sha;

      const res = await fetch(`https://api.github.com/repos/${repo}/contents/${encodedPath}`, {
        method: 'PUT',
        headers: { ...ghHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.message || `HTTP ${res.status}`);
      }

      const result = await res.json();
      ws.activeFile.sha = result.content?.sha || ws.activeFile.sha;
      ws.activeFile.originalContent = ws.activeFile.content;
      ws.activeFile.isNew = false;

      ctx().toast(`Committed "${ws.activeFile.path}" to ${repo}!`);
      renderEditorPane();
      loadRepoData();
    } catch (err) {
      ctx().toast(`Commit failed: ${err.message}`);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Commit & Push';
      }
    }
  }

  function downloadActiveFile() {
    if (!ws.activeFile) return;
    const blob = new Blob([ws.activeFile.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = ws.activeFile.path.split('/').pop() || 'file.txt';
    a.click();
    URL.revokeObjectURL(url);
    ctx().toast(`Downloaded ${a.download}`);
  }

  async function createGitHubIssue(title) {
    const p = getActiveProject();
    const repo = p?.sources?.github?.repo;
    const token = (ctx().getSettings().githubToken || '').trim();
    if (!repo) return;
    if (!token) {
      ctx().toast('Connect a GitHub Token in Connections to create GitHub Issues.');
      ctx().openSettings();
      return;
    }

    try {
      const res = await fetch(`https://api.github.com/repos/${repo}/issues`, {
        method: 'POST',
        headers: { ...ghHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ title })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const issue = await res.json();
      ws.issues.unshift(issue);
      renderFilesPane();
      ctx().toast(`Created Issue #${issue.number} on ${repo}`);
    } catch (err) {
      ctx().toast(`Could not create issue: ${err.message}`);
    }
  }

  // ==========================================================================
  // Built-In Gemini AI Agent (Direct HTTPS Call to Google Gemini API)
  // ==========================================================================

  function buildSystemInstruction(project) {
    const allProjects = ctx().getProjects();
    const portfolioSummary = allProjects.map(p =>
      `- ${p.name} (${p.category}, ${p.status})${p.sources?.github?.repo ? ` [GH: ${p.sources.github.repo}]` : ''}${p.sources?.drive?.folderName ? ` [Drive: ${p.sources.drive.folderName}]` : ''}`
    ).join('\n');

    const questions = ctx().getProjectQuestions(project)
      .filter(q => !q.resolved)
      .map(q => `- ${q.text}`).join('\n');

    const fileListPreview = ws.files.slice(0, 80).map(f => f.path).join('\n');

    let prompt = `You are Chouaïbe Kaudeer's built-in Antigravity AI Engineering Partner inside his standalone Antigravity Hub desktop app.
Owner: Chouaïbe Kaudeer (ckaudeer@gmail.com, GitHub: @chouaibe-k, Timezone: Indian/Mauritius UTC+4, Google Drive Root: My Drive > Antigravity).

ACTIVE PROJECT:
- Name: ${project.name}
- Tagline: ${project.tagline}
- Category: ${project.category} | Status: ${project.status}
- Description: ${project.description}
- Tech Stack: ${(project.techStack || []).join(', ')}
- GitHub Repo: ${project.sources?.github?.repo || 'None (Drive/Local only)'}
- Google Drive Folder: ${project.sources?.drive?.folderName || 'None'} (${project.sources?.drive?.url || ''})
- Personal Notes: ${ctx().getNotes(project.id) || 'None'}

OPEN QUESTIONS FOR THIS PROJECT:
${questions || 'None logged'}

REPO FILES (up to 80):
${fileListPreview || 'No repo files loaded'}

ALL 19 TRACKED PROJECTS (for cross-project awareness):
${portfolioSummary}

INSTRUCTIONS:
- Be direct, practical, and concise.
- When writing or modifying code for the currently open file, provide the COMPLETE updated file inside a single fenced code block (\`\`\`lang ... \`\`\`) so the user can click "Apply to Editor" and immediately Commit & Push to GitHub.
`;

    if (ws.includeOpenFile && ws.activeFile) {
      const clipped = ws.activeFile.content.slice(0, 28000);
      prompt += `\nCURRENTLY OPEN FILE IN EDITOR: "${ws.activeFile.path}"\n\`\`\`\n${clipped}\n\`\`\`\n`;
    }

    return prompt;
  }

  async function sendAIMessage(overrideText = null) {
    if (ws.aiSending) return;
    const p = getActiveProject();
    if (!p) return;

    const settings = ctx().getSettings();
    const apiKey = (settings.geminiKey || '').trim();
    if (!apiKey) {
      ctx().toast('Paste your free Gemini API key to activate the AI Studio.');
      return;
    }

    const inputEl = document.getElementById('ws-ai-input');
    const text = (overrideText !== null ? overrideText : (inputEl?.value || '')).trim();
    if (!text) return;

    if (inputEl && overrideText === null) inputEl.value = '';

    if (!Array.isArray(ws.chats[p.id])) ws.chats[p.id] = [];
    ws.chats[p.id].push({ role: 'user', text, time: Date.now() });
    saveChats();

    ws.aiSending = true;
    renderAIPane();

    const model = settings.geminiModel || 'gemini-2.5-flash';
    const history = ws.chats[p.id].slice(-14).map(m => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.text }]
    }));

    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: buildSystemInstruction(p) }] },
          contents: history,
          generationConfig: { temperature: 0.4, maxOutputTokens: 8192 }
        })
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error?.message || `Gemini API HTTP ${res.status}`);
      }

      const reply = (data.candidates?.[0]?.content?.parts || [])
        .map(part => part.text || '')
        .join('\n')
        .trim() || 'No response returned from Gemini.';

      ws.chats[p.id].push({ role: 'assistant', text: reply, model, time: Date.now() });
      saveChats();
    } catch (err) {
      ws.chats[p.id].push({
        role: 'assistant',
        text: `**API Error:** ${err.message}\n\nCheck your Gemini API key in **Connections** (or grab a free key at https://aistudio.google.com/apikey).`,
        model,
        time: Date.now()
      });
      saveChats();
    } finally {
      ws.aiSending = false;
      renderAIPane();
    }
  }

  function renderMarkdown(md) {
    const parts = [];
    const fenceRe = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
    let lastIdx = 0;
    let match;

    while ((match = fenceRe.exec(md)) !== null) {
      if (match.index > lastIdx) {
        parts.push(formatInlineMarkdown(md.slice(lastIdx, match.index)));
      }
      const lang = match[1] || 'code';
      const code = match[2];
      const blockIdx = ws.codeBlockRegistry.length;
      ws.codeBlockRegistry.push(code);

      parts.push(`
        <div class="ai-code-block">
          <div class="ai-code-header">
            <span>${esc(lang)}</span>
            <div class="ai-code-actions">
              <button class="ai-code-btn" data-copy-code="${blockIdx}">Copy</button>
              <button class="ai-code-btn apply-btn" data-apply-code="${blockIdx}">Apply to Editor</button>
            </div>
          </div>
          <pre><code>${esc(code)}</code></pre>
        </div>
      `);
      lastIdx = fenceRe.lastIndex;
    }

    if (lastIdx < md.length) {
      parts.push(formatInlineMarkdown(md.slice(lastIdx)));
    }
    return parts.join('');
  }

  function formatInlineMarkdown(text) {
    let html = esc(text);
    html = html.replace(/`([^`]+)`/g, '<code class="ai-inline-code">$1</code>');
    html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/^### (.+)$/gm, '<div style="font-weight:650;margin:8px 0 4px;">$1</div>');
    html = html.replace(/^## (.+)$/gm, '<div style="font-weight:700;font-size:13.5px;margin:10px 0 4px;">$1</div>');
    html = html.replace(/\n/g, '<br>');
    return html;
  }

  // ==========================================================================
  // Rendering the 3-Pane Studio
  // ==========================================================================

  function render() {
    const root = document.getElementById('workspace-root');
    const p = getActiveProject();
    if (!root || !p) return;

    const projects = ctx().getProjects().filter(x => !ctx().isArchived(x.id));
    const options = projects.map(item =>
      `<option value="${esc(item.id)}" ${item.id === p.id ? 'selected' : ''}>${esc(item.name)} — ${esc(item.category)}</option>`
    ).join('');

    const ghRepo = p.sources?.github?.repo;
    const vsCodeUrl = ghRepo ? `https://github.dev/${ghRepo}` : null;
    const driveUrl = p.sources?.drive?.url;

    root.innerHTML = `
      <div class="workspace-toolbar">
        <div class="workspace-toolbar-left">
          <select id="ws-project-select" class="ws-project-select" aria-label="Select Project">${options}</select>
          <span id="ws-branch-pill" class="ws-branch-pill">${ghRepo ? `branch: ${esc(ws.branch)}` : 'Drive / Local Project'}</span>
        </div>
        <div class="workspace-toolbar-right">
          <button id="ws-new-file-btn" class="btn">+ New File</button>
          ${vsCodeUrl ? `<a class="btn" href="${esc(vsCodeUrl)}" target="_blank" rel="noopener">VS Code Web ↗</a>` : ''}
          ${driveUrl ? `<a class="btn" href="${esc(driveUrl)}" target="_blank" rel="noopener">Drive Folder ↗</a>` : ''}
          <button id="ws-open-settings-btn" class="btn">API Keys</button>
        </div>
      </div>

      <div class="ws-mobile-switcher">
        <button class="ws-tab-btn ${ws.mobilePane === 'files' ? 'active' : ''}" data-mobile-pane="files">Files &amp; Tasks</button>
        <button class="ws-tab-btn ${ws.mobilePane === 'editor' ? 'active' : ''}" data-mobile-pane="editor">Editor</button>
        <button class="ws-tab-btn ${ws.mobilePane === 'ai' ? 'active' : ''}" data-mobile-pane="ai">AI Agent</button>
      </div>

      <div class="workspace-panes">
        <div id="ws-pane-files" class="ws-pane ws-pane-files ${ws.mobilePane === 'files' ? 'mobile-active' : ''}"></div>
        <div id="ws-pane-editor" class="ws-pane ws-pane-editor ${ws.mobilePane === 'editor' ? 'mobile-active' : ''}"></div>
        <div id="ws-pane-ai" class="ws-pane ws-pane-ai ${ws.mobilePane === 'ai' ? 'mobile-active' : ''}"></div>
      </div>
    `;

    document.getElementById('ws-project-select').addEventListener('change', (e) => {
      openProject(e.target.value);
    });
    document.getElementById('ws-new-file-btn').addEventListener('click', createNewFile);
    document.getElementById('ws-open-settings-btn').addEventListener('click', () => ctx().openSettings());

    root.querySelectorAll('[data-mobile-pane]').forEach(btn => {
      btn.addEventListener('click', () => {
        ws.mobilePane = btn.dataset.mobilePane;
        renderMobilePanes();
      });
    });

    renderFilesPane();
    renderEditorPane();
    renderAIPane();
  }

  function renderMobilePanes() {
    ['files', 'editor', 'ai'].forEach(key => {
      const el = document.getElementById(`ws-pane-${key}`);
      if (el) el.classList.toggle('mobile-active', ws.mobilePane === key);
    });
    document.querySelectorAll('[data-mobile-pane]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.mobilePane === ws.mobilePane);
    });
  }

  function renderFilesPane() {
    const pane = document.getElementById('ws-pane-files');
    const p = getActiveProject();
    if (!pane || !p) return;

    const repo = p.sources?.github?.repo;
    const isPrivate = p.sources?.github?.visibility === 'private';
    const hasToken = Boolean((ctx().getSettings().githubToken || '').trim());

    let bodyHtml = '';
    if (ws.leftTab === 'files') {
      if (!repo) {
        bodyHtml = `
          <div style="padding:14px;display:flex;flex-direction:column;gap:10px;">
            <p class="field-help">This project is stored on Google Drive (no GitHub repo attached yet). You can still draft code/docs in the Editor, download files, or chat directly with the AI Agent!</p>
            ${p.sources?.drive?.url ? `<a class="btn" href="${esc(p.sources.drive.url)}" target="_blank" rel="noopener">Open Drive Folder ↗</a>` : ''}
            <button id="ws-files-new-draft" class="btn btn-primary">+ Create Scratchpad File</button>
          </div>
        `;
      } else if (isPrivate && !hasToken) {
        bodyHtml = `
          <div style="padding:14px;display:flex;flex-direction:column;gap:10px;">
            <p class="field-help"><strong>${esc(repo)}</strong> is a private GitHub repository. Connect your GitHub Token once to browse, edit, and commit its live files right here.</p>
            <button id="ws-connect-gh-inline" class="btn btn-primary">Connect GitHub Token</button>
          </div>
        `;
      } else if (ws.loadingFiles) {
        bodyHtml = `<div style="padding:16px;" class="field-help">Loading live files from ${esc(repo)}...</div>`;
      } else {
        const q = ws.fileFilter.toLowerCase().trim();
        const filtered = ws.files.filter(f => !q || f.path.toLowerCase().includes(q));
        bodyHtml = `
          <div class="ws-file-filter">
            <input id="ws-file-filter-input" type="search" value="${esc(ws.fileFilter)}" placeholder="Filter ${ws.files.length} files...">
          </div>
          <div class="ws-file-list">
            ${filtered.length
              ? filtered.slice(0, 300).map(f => `
                  <button class="ws-file-item ${ws.activeFile?.path === f.path ? 'active' : ''}" data-open-file="${esc(f.path)}" title="${esc(f.path)}">
                    <span style="opacity:0.55;">📄</span>
                    <span class="ws-file-path">${esc(f.path)}</span>
                  </button>
                `).join('')
              : '<div style="padding:12px;" class="field-help">No files found.</div>'}
          </div>
        `;
      }
    } else {
      // Tasks & Live GitHub Issues Tab
      const questions = ctx().getProjectQuestions(p);
      bodyHtml = `
        <div class="ws-file-list" style="padding:10px;gap:10px;">
          <div class="nav-section-label" style="padding:0;">Open Questions (${questions.filter(q => !q.resolved).length})</div>
          ${questions.length ? questions.map(q => `
            <div class="question-row ${q.resolved ? 'resolved' : ''}" style="padding:8px 10px;">
              <div class="question-left" style="gap:8px;">
                <button class="question-check" data-ws-toggle-q="${esc(q.key)}">✓</button>
                <div class="question-text" style="font-size:12px;">${esc(q.text)}</div>
              </div>
            </div>
          `).join('') : '<div class="field-help">No open questions.</div>'}

          ${repo ? `
            <div class="nav-section-label" style="padding:8px 0 0;">Live GitHub Issues (${ws.issues.length})</div>
            ${ws.issues.map(iss => `
              <a class="commit-item" href="${esc(iss.html_url)}" target="_blank" rel="noopener">
                <span class="commit-msg">#${iss.number} ${esc(iss.title)}</span>
              </a>
            `).join('') || '<div class="field-help">No open GitHub issues.</div>'}
            <form id="ws-new-issue-form" style="display:flex;gap:6px;margin-top:4px;">
              <input id="ws-new-issue-input" type="text" placeholder="New GitHub issue title..." style="flex:1;height:30px;padding:0 8px;background:var(--bg-input);border:1px solid var(--border-default);border-radius:5px;font-size:12px;">
              <button type="submit" class="btn" style="height:30px;padding:0 9px;">+</button>
            </form>
          ` : ''}
        </div>
      `;
    }

    pane.innerHTML = `
      <div class="ws-pane-header">
        <div class="ws-tabs">
          <button class="ws-tab-btn ${ws.leftTab === 'files' ? 'active' : ''}" data-ws-left-tab="files">Files</button>
          <button class="ws-tab-btn ${ws.leftTab === 'tasks' ? 'active' : ''}" data-ws-left-tab="tasks">Tasks</button>
        </div>
        ${repo ? `<button id="ws-reload-tree-btn" class="icon-link-btn" title="Refresh Files" style="width:26px;height:26px;">↻</button>` : ''}
      </div>
      ${bodyHtml}
    `;

    pane.querySelectorAll('[data-ws-left-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        ws.leftTab = btn.dataset.wsLeftTab;
        renderFilesPane();
      });
    });

    const reloadBtn = document.getElementById('ws-reload-tree-btn');
    if (reloadBtn) reloadBtn.addEventListener('click', loadRepoData);

    const filterInput = document.getElementById('ws-file-filter-input');
    if (filterInput) {
      filterInput.addEventListener('input', (e) => {
        ws.fileFilter = e.target.value;
        const pos = e.target.selectionStart;
        renderFilesPane();
        const fresh = document.getElementById('ws-file-filter-input');
        if (fresh) {
          fresh.focus();
          fresh.setSelectionRange(pos, pos);
        }
      });
    }

    pane.querySelectorAll('[data-open-file]').forEach(btn => {
      btn.addEventListener('click', () => openRepoFile(btn.dataset.openFile));
    });

    const connectBtn = document.getElementById('ws-connect-gh-inline');
    if (connectBtn) connectBtn.addEventListener('click', () => ctx().openSettings());

    const draftBtn = document.getElementById('ws-files-new-draft');
    if (draftBtn) draftBtn.addEventListener('click', createNewFile);

    pane.querySelectorAll('[data-ws-toggle-q]').forEach(btn => {
      btn.addEventListener('click', () => {
        ctx().toggleQuestion(btn.dataset.wsToggleQ);
        renderFilesPane();
      });
    });

    const issueForm = document.getElementById('ws-new-issue-form');
    if (issueForm) {
      issueForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const inp = document.getElementById('ws-new-issue-input');
        const title = (inp?.value || '').trim();
        if (!title) return;
        inp.value = '';
        createGitHubIssue(title);
      });
    }
  }

  function renderEditorPane() {
    const pane = document.getElementById('ws-pane-editor');
    const p = getActiveProject();
    if (!pane || !p) return;

    if (ws.loadingFileContent) {
      pane.innerHTML = `<div class="ws-editor-empty"><h4>Loading file from GitHub...</h4></div>`;
      return;
    }

    if (!ws.activeFile) {
      const repo = p.sources?.github?.repo;
      pane.innerHTML = `
        <div class="ws-editor-empty">
          <h4>Direct Workspace — ${esc(p.name)}</h4>
          <p style="max-width:380px;font-size:13px;">Select any file on the left to inspect or edit it live, click <strong>+ New File</strong> to draft something fresh, or ask the <strong>AI Agent</strong> on the right to write code and click <em>Apply to Editor</em>.</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;margin-top:6px;">
            <button id="ws-empty-new-file" class="btn btn-primary">+ Create New File</button>
            ${repo ? `<a class="btn" href="https://github.dev/${esc(repo)}" target="_blank" rel="noopener">Open Full VS Code (github.dev) ↗</a>` : ''}
          </div>
        </div>
      `;
      const btn = document.getElementById('ws-empty-new-file');
      if (btn) btn.addEventListener('click', createNewFile);
      return;
    }

    const isDirty = ws.activeFile.content !== ws.activeFile.originalContent || ws.activeFile.isNew;
    const lines = ws.activeFile.content.split('\n').length;
    const hasRepo = Boolean(p.sources?.github?.repo);

    pane.innerHTML = `
      <div class="ws-editor-header">
        <div class="ws-active-filepath" title="${esc(ws.activeFile.path)}">
          ${isDirty ? '<span class="dirty-dot" title="Unsaved changes"></span>' : ''}
          <span>${esc(ws.activeFile.path)}</span>
          <span style="color:var(--text-muted);font-size:11px;">(${lines} lines)</span>
        </div>
        <div style="display:flex;gap:6px;flex-shrink:0;">
          <button id="ws-ask-ai-file-btn" class="btn" style="height:27px;font-size:11.5px;">Ask AI</button>
          <button id="ws-download-file-btn" class="btn" style="height:27px;font-size:11.5px;">Download</button>
        </div>
      </div>
      <div class="ws-editor-body">
        <textarea id="ws-code-textarea" class="ws-code-textarea" spellcheck="false"></textarea>
      </div>
      <div class="ws-commit-bar">
        <input id="ws-commit-msg" type="text" placeholder="Commit message (e.g. Update ${esc(ws.activeFile.path)})">
        ${hasRepo
          ? `<button id="ws-commit-btn" class="btn btn-primary" style="height:30px;">Commit &amp; Push</button>`
          : `<button id="ws-save-local-btn" class="btn btn-primary" style="height:30px;">Download File</button>`}
      </div>
    `;

    const textarea = document.getElementById('ws-code-textarea');
    textarea.value = ws.activeFile.content;
    textarea.addEventListener('input', (e) => {
      ws.activeFile.content = e.target.value;
    });

    // Support Tab indentation inside editor
    textarea.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;
        textarea.value = textarea.value.substring(0, start) + '  ' + textarea.value.substring(end);
        textarea.selectionStart = textarea.selectionEnd = start + 2;
        ws.activeFile.content = textarea.value;
      }
    });

    document.getElementById('ws-download-file-btn').addEventListener('click', downloadActiveFile);
    document.getElementById('ws-ask-ai-file-btn').addEventListener('click', () => {
      ws.includeOpenFile = true;
      ws.mobilePane = 'ai';
      renderMobilePanes();
      const aiInput = document.getElementById('ws-ai-input');
      if (aiInput) {
        aiInput.focus();
        aiInput.placeholder = `Ask Gemini about ${ws.activeFile.path}...`;
      }
    });

    const commitBtn = document.getElementById('ws-commit-btn');
    if (commitBtn) commitBtn.addEventListener('click', commitActiveFile);

    const saveLocalBtn = document.getElementById('ws-save-local-btn');
    if (saveLocalBtn) saveLocalBtn.addEventListener('click', downloadActiveFile);
  }

  function renderAIPane() {
    const pane = document.getElementById('ws-pane-ai');
    const p = getActiveProject();
    if (!pane || !p) return;

    const settings = ctx().getSettings();
    const hasKey = Boolean((settings.geminiKey || '').trim());
    const model = settings.geminiModel || 'gemini-2.5-flash';
    const history = ws.chats[p.id] || [];
    ws.codeBlockRegistry = [];

    let messagesHtml = '';
    if (!hasKey) {
      messagesHtml = `
        <div class="ai-setup-card">
          <strong style="font-size:13.5px;">Activate Your Built-In AI Partner</strong>
          <p class="field-help">Connect your free Google Gemini API key once so you can chat, code, debug, and apply edits directly to your projects from this standalone app — without coming back to Antigravity every time.</p>
          <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener" class="btn" style="align-self:flex-start;">1. Get Free Gemini API Key ↗</a>
          <div style="display:flex;gap:6px;">
            <input id="ws-inline-gemini-key" type="password" placeholder="2. Paste AIza... key here" style="flex:1;height:34px;padding:0 10px;background:var(--bg-input);border:1px solid var(--border-default);border-radius:6px;font-size:12.5px;">
            <button id="ws-save-inline-key-btn" class="btn btn-primary">Connect</button>
          </div>
          <span class="field-help">Stored strictly in your browser's local storage.</span>
        </div>
      `;
    } else if (history.length === 0) {
      messagesHtml = `
        <div class="ai-msg assistant">
          <div class="ai-msg-role"><span>Gemini AI Partner</span><span>${esc(model)}</span></div>
          Ready to work directly on <strong>${esc(p.name)}</strong>. I can see all 19 of your projects, this project's files &amp; open questions, and whatever file you open in the editor.<br><br>Ask me anything — or click a quick action below!
        </div>
      `;
    } else {
      messagesHtml = history.map(m => `
        <div class="ai-msg ${m.role === 'user' ? 'user' : 'assistant'}">
          <div class="ai-msg-role">
            <span>${m.role === 'user' ? 'You' : 'Gemini AI'}</span>
            <span>${m.model ? esc(m.model) : ''}</span>
          </div>
          <div>${m.role === 'user' ? esc(m.text).replace(/\n/g, '<br>') : renderMarkdown(m.text)}</div>
        </div>
      `).join('');
    }

    if (ws.aiSending) {
      messagesHtml += `<div class="ai-msg assistant" style="opacity:0.7;"><em>Thinking with ${esc(model)}...</em></div>`;
    }

    pane.innerHTML = `
      <div class="ws-pane-header">
        <span>AI Agent</span>
        <div style="display:flex;align-items:center;gap:6px;">
          <select id="ws-model-select" class="select-control" style="height:26px;font-size:11px;padding:0 6px;">
            <option value="gemini-2.5-flash" ${model === 'gemini-2.5-flash' ? 'selected' : ''}>2.5 Flash</option>
            <option value="gemini-2.5-pro" ${model === 'gemini-2.5-pro' ? 'selected' : ''}>2.5 Pro</option>
          </select>
          <button id="ws-clear-chat-btn" class="icon-link-btn" title="Clear Chat History" style="width:26px;height:26px;font-size:12px;">🗑</button>
        </div>
      </div>

      <div id="ws-ai-messages" class="ws-ai-messages">${messagesHtml}</div>

      ${hasKey ? `
        <div class="ai-quick-prompts">
          <button class="ai-chip" data-quick-ai="Review the open file, find any bugs, and provide the improved code.">Improve open file</button>
          <button class="ai-chip" data-quick-ai="Give me a concise status summary and the best next step for this project.">Next step</button>
          <button class="ai-chip" data-quick-ai="Help me resolve the open questions listed for this project.">Solve questions</button>
        </div>
      ` : ''}

      <div class="ws-ai-composer">
        <div class="ws-ai-composer-meta">
          <label>
            <input id="ws-include-file-cb" type="checkbox" ${ws.includeOpenFile ? 'checked' : ''}>
            <span>Include open file${ws.activeFile ? ` (${esc(ws.activeFile.path.split('/').pop())})` : ''}</span>
          </label>
          <span>Enter to send</span>
        </div>
        <div class="ws-ai-input-row">
          <textarea id="ws-ai-input" placeholder="${hasKey ? `Work directly on ${esc(p.name)}...` : 'Connect Gemini API key above to chat...'}" ${hasKey ? '' : 'disabled'}></textarea>
          <button id="ws-ai-send-btn" class="btn btn-primary" style="height:40px;" ${hasKey && !ws.aiSending ? '' : 'disabled'}>Send</button>
        </div>
      </div>
    `;

    // Scroll chat to bottom
    const msgBox = document.getElementById('ws-ai-messages');
    if (msgBox) msgBox.scrollTop = msgBox.scrollHeight;

    // Bind inline key setup
    const saveKeyBtn = document.getElementById('ws-save-inline-key-btn');
    if (saveKeyBtn) {
      saveKeyBtn.addEventListener('click', () => {
        const key = (document.getElementById('ws-inline-gemini-key')?.value || '').trim();
        if (!key) return;
        ctx().updateSettings({ geminiKey: key });
        ctx().toast('Gemini AI Partner activated!');
        renderAIPane();
      });
    }

    // Bind model change
    document.getElementById('ws-model-select').addEventListener('change', (e) => {
      ctx().updateSettings({ geminiModel: e.target.value });
      ctx().toast(`Switched AI model to ${e.target.value}`);
    });

    // Clear chat
    document.getElementById('ws-clear-chat-btn').addEventListener('click', () => {
      ws.chats[p.id] = [];
      saveChats();
      renderAIPane();
      ctx().toast('Cleared chat for this project');
    });

    // Include open file toggle
    document.getElementById('ws-include-file-cb').addEventListener('change', (e) => {
      ws.includeOpenFile = e.target.checked;
    });

    // Quick prompt chips
    pane.querySelectorAll('[data-quick-ai]').forEach(btn => {
      btn.addEventListener('click', () => sendAIMessage(btn.dataset.quickAi));
    });

    // Copy & Apply code block buttons
    pane.querySelectorAll('[data-copy-code]').forEach(btn => {
      btn.addEventListener('click', () => {
        const code = ws.codeBlockRegistry[Number(btn.dataset.copyCode)] || '';
        navigator.clipboard.writeText(code);
        ctx().toast('Code copied to clipboard');
      });
    });

    pane.querySelectorAll('[data-apply-code]').forEach(btn => {
      btn.addEventListener('click', () => {
        const code = ws.codeBlockRegistry[Number(btn.dataset.applyCode)] || '';
        if (!ws.activeFile) {
          ws.activeFile = {
            path: 'ai-draft.txt',
            sha: null,
            originalContent: '',
            content: code,
            isNew: true
          };
        } else {
          ws.activeFile.content = code;
        }
        ws.mobilePane = 'editor';
        renderMobilePanes();
        renderEditorPane();
        ctx().toast(`Applied AI code to "${ws.activeFile.path}" — review & Commit!`);
      });
    });

    // Send message button & Enter key
    const sendBtn = document.getElementById('ws-ai-send-btn');
    const aiInput = document.getElementById('ws-ai-input');
    if (sendBtn) sendBtn.addEventListener('click', () => sendAIMessage());
    if (aiInput) {
      aiInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          sendAIMessage();
        }
      });
    }
  }

  window.AntigravityWorkspace = {
    openProject,
    render
  };
})();
