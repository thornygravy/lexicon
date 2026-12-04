(() => {
  'use strict';

  // ---------------------------------------------------------------- helpers

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const enc = encodeURIComponent;
  const dec = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) {
      if (value == null || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key === 'html') node.innerHTML = value; // only ever used with server-escaped snippets and static icons
      else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
      else node.setAttribute(key, value === true ? '' : value);
    }
    for (const child of children.flat()) {
      if (child == null || child === false) continue;
      node.append(child.nodeType ? child : document.createTextNode(String(child)));
    }
    return node;
  }

  const plural = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : many || one + 's'}`;

  function fmtSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    const units = ['KB', 'MB', 'GB'];
    let value = bytes / 1024;
    let i = 0;
    while (value >= 1024 && i < units.length - 1) { value /= 1024; i++; }
    return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[i]}`;
  }

  const store = {
    get(key, fallback) { try { return localStorage.getItem(key) || fallback; } catch { return fallback; } },
    set(key, value) { try { localStorage.setItem(key, value); } catch { /* private mode */ }},
  };

  async function api(url, options) {
    const res = await fetch(url, options);
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return res.json();
  }

  const ICONS = {
    folder: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 7.2c0-.9.7-1.7 1.7-1.7h4l2 2.2h7.6c.9 0 1.7.8 1.7 1.7v7.9c0 .9-.8 1.7-1.7 1.7H5.2c-1 0-1.7-.8-1.7-1.7V7.2Z"/></svg>',
    page: '<svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><path d="M6 2.75h8.2L19 7.55V20a1.25 1.25 0 0 1-1.25 1.25H6A1.25 1.25 0 0 1 4.75 20V4A1.25 1.25 0 0 1 6 2.75Z"/><path d="M14 2.9v4.7h4.8"/></svg>',
    chevron: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>',
    chevronDown: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
  };

  // ---------------------------------------------------------------- state and routes

  const state = {
    view: null,          // the folder or search currently on screen (documents open on top of it)
    renderedKey: null,
    token: 0,            // lets a slow response be dropped when the person has already moved on
    sort: store.get('lexicon.sort', 'name'),
    order: store.get('lexicon.order', 'asc'),
    // Search results start collapsed. There's no switch for this in the UI yet; a future one only needs to set this key to 'yes'.
    expandResults: store.get('lexicon.expandResults', 'no') === 'yes',
    tree: null,
    expanded: new Set(),
    status: null,
    revision: null,
    lastFolder: '',
    navCount: 0,
    viewerKey: null,
    pollTimer: null,
  };

  const ORDER_LABELS = {
    name: ['A to Z', 'Z to A'],
    added: ['Oldest first', 'Newest first'],
    modified: ['Oldest first', 'Newest first'],
    size: ['Smallest first', 'Largest first'],
    pages: ['Fewest first', 'Most first'],
  };

  const hashes = {
    browse: (path = '') => (path ? `#/browse/${enc(path)}` : '#/'),
    search: (q, folder = '') => `#/search/${enc(q)}${folder ? `?in=${enc(folder)}` : ''}`,
    doc: (id, page = 1, q = '') => `#/doc/${id}/${page || 1}${q ? `?q=${enc(q)}` : ''}`,
  };

  function parseHash() {
    const raw = location.hash.replace(/^#/, '') || '/';
    const [path, query = ''] = raw.split('?');
    const seg = path.split('/').filter(Boolean).map(dec);
    const params = new URLSearchParams(query);
    if (seg[0] === 'search') return { name: 'search', q: seg[1] || '', folder: params.get('in') || '' };
    if (seg[0] === 'doc') return { name: 'doc', id: Number(seg[1]), page: Number(seg[2]) || 1, q: params.get('q') || '' };
    return { name: 'browse', path: seg[0] === 'browse' ? seg[1] || '' : '' };
  }

  const viewKey = (v) => JSON.stringify(v) + state.sort + state.order;

  async function route() {
    const r = parseHash();
    if (r.name === 'doc') {
      if (!state.view) {
        state.view = { name: 'browse', path: '' };
        await render(state.view);
      }
      openViewer(r);
      return;
    }
    closeViewerUI();
    const searchBox = $('#q');
    if (r.name === 'search') searchBox.value = r.q;
    else if (document.activeElement !== searchBox) searchBox.value = '';
    state.view = r;
    if (state.renderedKey === viewKey(r)) { markTree(); return; } // came back from a document: keep scroll position
    await render(r);
  }

  async function render(view, { keepScroll = false } = {}) {
    const token = ++state.token;
    const main = $('#main');
    const scroll = main.scrollTop;
    let node;
    try {
      node = view.name === 'search' ? await buildSearch(view) : await buildBrowse(view);
    } catch (err) {
      node = errorView(err);
    }
    if (token !== state.token) return;
    main.replaceChildren(node);
    main.scrollTop = keepScroll ? scroll : 0;
    state.renderedKey = viewKey(view);
    markTree();
  }

  function errorView(err) {
    if (err.status === 404) {
      return el('div', { class: 'empty' },
        el('h1', null, 'That folder is gone'),
        el('p', null, 'It may have been moved or deleted. Pick another folder from the list, or go back to the whole library.'),
        el('a', { class: 'btn', href: '#/' }, 'Open the library'));
    }
    return el('div', { class: 'empty' },
      el('h1', null, 'Lexicon can’t reach the server'),
      el('p', null, 'Check that the container is running, then reload this page.'));
  }

  // ---------------------------------------------------------------- documents

  function thumb(doc) {
    const placeholder = () => el('span', { class: 'ph', html: ICONS.page });
    if (!doc.thumb) return placeholder();
    const img = el('img', { src: doc.thumb, alt: '', loading: 'lazy', decoding: 'async' });
    img.addEventListener('error', () => img.replaceWith(placeholder()));
    return img;
  }

  function docCard(doc) {
    let note = null;
    if (doc.status === 'error') note = el('div', { class: 'note is-warn', title: doc.error || '' }, doc.error || 'This file can’t be read.');
    else if (doc.status === 'ocr') note = el('div', { class: 'note' }, `Reading scans, ${doc.ocr_done} of ${doc.ocr_total} pages`);
    else if (doc.status === 'queued' || doc.status === 'indexing') note = el('div', { class: 'note' }, 'Waiting to be indexed');
    return el('a', { class: 'card', href: hashes.doc(doc.id), title: doc.path },
      el('div', { class: 'cover' }, thumb(doc)),
      el('div', { class: 'card-title' }, doc.title),
      doc.status === 'error' ? null : el('div', { class: 'card-meta' }, el('span', null, plural(doc.pages, 'page')), el('span', null, fmtSize(doc.size))),
      note);
  }

  function folderTile(folder) {
    return el('a', { class: 'folder', href: hashes.browse(folder.path) },
      el('span', { html: ICONS.folder }),
      el('span', { class: 'folder-name' }, folder.name),
      el('span', { class: 'count' }, folder.count));
  }

  function breadcrumbs(crumbs) {
    const nodes = [el('a', { href: '#/' }, 'Library')];
    for (const crumb of crumbs) {
      nodes.push(el('span', { class: 'sep', 'aria-hidden': 'true' }, '/'));
      nodes.push(el('a', { href: hashes.browse(crumb.path) }, crumb.name));
    }
    return el('nav', { class: 'crumbs', 'aria-label': 'Breadcrumb' }, nodes);
  }

  async function buildBrowse({ path }) {
    state.lastFolder = path;
    const data = await api(`/api/browse?path=${enc(path)}&sort=${state.sort}&order=${state.order}`);
    const atRoot = path === '';
    const page = el('div', { class: 'page' });

    const title = atRoot ? 'Library' : data.breadcrumbs[data.breadcrumbs.length - 1].name;
    const tools = el('div', { class: 'tools' });
    if (data.documents.length > 1) {
      const select = el('select', { class: 'select', 'aria-label': 'Sort by' },
        [['name', 'Name'], ['added', 'Date added'], ['modified', 'Date modified'], ['size', 'Size'], ['pages', 'Pages']]
          .map(([value, label]) => el('option', { value, selected: value === state.sort }, label)));
      select.addEventListener('change', () => {
        state.sort = select.value;
        state.order = state.sort === 'name' ? 'asc' : 'desc'; // dates, sizes and page counts read best biggest or newest first
        store.set('lexicon.sort', state.sort);
        store.set('lexicon.order', state.order);
        render(state.view);
      });
      const labels = ORDER_LABELS[state.sort];
      const order = el('button', { class: 'btn', type: 'button', 'aria-label': `Order: ${state.order === 'asc' ? labels[0] : labels[1]}. Click to reverse.` },
        state.order === 'asc' ? labels[0] : labels[1]);
      order.addEventListener('click', () => { state.order = state.order === 'asc' ? 'desc' : 'asc'; store.set('lexicon.order', state.order); render(state.view); });
      tools.append(select, order);
    }

    page.append(el('div', { class: 'head' },
      el('div', null,
        atRoot ? null : breadcrumbs(data.breadcrumbs.slice(0, -1)),
        el('h1', null, title),
        el('div', { class: 'sub' }, plural(data.total, 'PDF'))),
      tools));

    if (data.total === 0) {
      page.append(emptyLibrary(atRoot));
      return page;
    }

    if (data.folders.length) page.append(el('div', { class: 'folders' }, data.folders.map(folderTile)));

    let showedRecent = false;
    if (atRoot && data.total >= 6) {
      const recent = await api('/api/recent?limit=12');
      if (recent.documents.length) {
        showedRecent = true;
        page.append(el('h2', null, 'Recently added'), el('div', { class: 'grid' }, recent.documents.map(docCard)));
      }
    }

    if (data.documents.length) {
      if (data.folders.length || showedRecent) page.append(el('h2', null, atRoot ? 'PDFs in the library folder' : 'PDFs in this folder'));
      page.append(el('div', { class: 'grid' }, data.documents.map(docCard)));
    }
    return page;
  }

  function emptyLibrary(atRoot) {
    if (!atRoot) {
      return el('div', { class: 'empty' }, el('h1', null, 'No PDFs here'), el('p', null, 'This folder is empty. Pick another one from the list.'));
    }
    const interval = state.status && state.status.scan_interval;
    const every = interval ? `Lexicon checks for new files every ${interval >= 120 ? `${Math.round(interval / 60)} minutes` : `${interval} seconds`}, or you can` : 'You can';
    return el('div', { class: 'empty' },
      el('h1', null, 'Your library is empty'),
      el('p', null, 'Put PDFs in the folder you mounted at ', el('code', null, '/pdfs'), '. Subfolders become folders here.'),
      el('p', null, `${every} look for them now.`),
      el('button', { class: 'btn', type: 'button', onclick: rescan }, 'Look for PDFs'));
  }

  // ---------------------------------------------------------------- search

  async function buildSearch({ q, folder }) {
    const page = el('div', { class: 'page' });
    const scopeFolder = folder || state.lastFolder;
    const first = await api(`/api/search?q=${enc(q)}&folder=${enc(folder)}&limit=30&offset=0`);

    const head = el('div', null,
      el('h1', null, `“${q}”`),
      el('div', { class: 'sub' }, first.total ? plural(first.total, 'PDF') + (folder ? ` in ${folder}` : '') : `Nothing found${folder ? ` in ${folder}` : ''}`));
    if (scopeFolder) {
      const box = el('input', { type: 'checkbox', checked: !!folder });
      box.addEventListener('change', () => { location.hash = hashes.search(q, box.checked ? scopeFolder : ''); });
      head.append(el('label', { class: 'scope' }, box, `Only search in ${scopeFolder}`));
    }
    page.append(el('div', { class: 'head' }, head));

    if (!first.total) {
      const working = state.status && (state.status.queued || state.status.ocr_pages_left);
      page.append(el('div', { class: 'empty', style: 'margin-top:4vh' },
        el('p', null, 'No PDF has those words in its text or its file name. Check the spelling, or try fewer words.'),
        working ? el('p', null, 'Lexicon is still reading some files. Scanned pages become searchable as soon as they’re read.') : null));
      return page;
    }

    const list = el('div', { class: 'results' });
    first.results.forEach((r) => list.append(resultItem(r, q)));
    page.append(list);

    let offset = first.results.length;
    if (offset < first.total) {
      const button = el('button', { class: 'btn', type: 'button' }, `Show more results`);
      const wrap = el('div', { class: 'load-more' }, button);
      button.addEventListener('click', async () => {
        button.disabled = true;
        const next = await api(`/api/search?q=${enc(q)}&folder=${enc(folder)}&limit=30&offset=${offset}`);
        next.results.forEach((r) => list.append(resultItem(r, q)));
        offset += next.results.length;
        if (offset >= first.total) wrap.remove(); else button.disabled = false;
      });
      page.append(wrap);
    }
    return page;
  }

  function excerpt(pageNumber, snippetHtml, href) {
    return el('a', { class: 'excerpt', href },
      el('span', { class: 'pg' }, `p. ${pageNumber}`),
      el('span', { class: 'tx', html: snippetHtml }));
  }

  function resultItem(doc, q) {
    const href = hashes.doc(doc.id, doc.page || 1, q);
    const hasText = !!doc.snippet; // a file whose name matches but whose pages don't has nothing to preview
    const pagesHit = doc.matches || 1;

    const meta = el('div', { class: 'result-meta' },
      el('span', null, doc.folder || 'Library'),
      el('span', { class: 'hits' }, hasText ? (pagesHit === 1 ? '1 page matches' : `${pagesHit.toLocaleString()} pages match`) : 'File name matches'));

    const main = el('div', { class: 'result-main' }, el('a', { class: 'result-title', href }, doc.title), meta);
    const row = el('article', { class: 'result' },
      el('a', { class: 'cover', href, tabindex: '-1', 'aria-hidden': 'true' }, thumb(doc)),
      main);
    if (!hasText) return row;

    // The matching text: the best page first, and the rest of the matching pages on request.
    const excerpts = el('div', { class: 'excerpts' }, excerpt(doc.page, doc.snippet, href));
    const detail = el('div', { class: 'result-detail', id: `result-${doc.id}`, hidden: !state.expandResults }, excerpts);

    if (doc.matches > 1) {
      const more = el('button', { class: 'more', type: 'button', 'aria-expanded': 'false' }, `Show ${plural(doc.matches - 1, 'more page')}`);
      let expanded = false;
      more.addEventListener('click', async () => {
        if (!expanded) {
          const data = await api(`/api/documents/${doc.id}/matches?q=${enc(q)}`);
          excerpts.replaceChildren(...data.pages.map((p) => excerpt(p.page, p.snippet, hashes.doc(doc.id, p.page, q))));
          more.textContent = 'Show fewer pages';
        } else {
          excerpts.replaceChildren(excerpt(doc.page, doc.snippet, href));
          more.textContent = `Show ${plural(doc.matches - 1, 'more page')}`;
        }
        expanded = !expanded;
        more.setAttribute('aria-expanded', String(expanded));
      });
      detail.append(more);
    }

    const label = el('span', null, state.expandResults ? 'Hide' : 'See');
    const see = el('button', {
      class: 'btn btn-small see', type: 'button', 'aria-expanded': String(state.expandResults), 'aria-controls': detail.id,
    }, label, el('span', { html: ICONS.chevronDown }));
    see.addEventListener('click', () => {
      const open = detail.hidden;
      detail.hidden = !open;
      label.textContent = open ? 'Hide' : 'See';
      see.setAttribute('aria-expanded', String(open));
    });

    row.append(el('div', { class: 'result-action' }, see), detail);
    return row;
  }

  const searchBox = $('#q');
  let searchTimer = null;

  function goSearch(value) {
    const text = value.trim();
    const current = parseHash();
    if (!text) {
      if (current.name === 'search') location.hash = hashes.browse(state.lastFolder);
      return;
    }
    const target = hashes.search(text, current.name === 'search' ? current.folder : '');
    if (current.name === 'search') {
      history.replaceState(null, '', target); // typing shouldn't fill the back button with one entry per letter
      route();
    } else {
      location.hash = target;
    }
  }

  searchBox.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => goSearch(searchBox.value), 260); });
  $('#searchForm').addEventListener('submit', (e) => { e.preventDefault(); clearTimeout(searchTimer); goSearch(searchBox.value); searchBox.blur(); });

  // ---------------------------------------------------------------- folder tree

  async function loadTree() {
    state.tree = await api('/api/folders');
    renderTree();
  }

  function treeItem(node, isRoot) {
    const kids = node.children || [];
    const open = isRoot || state.expanded.has(node.path);
    const li = el('li');
    const row = el('div', { class: 'tree-row', 'data-path': node.path });
    if (kids.length && !isRoot) {
      const chev = el('button', { class: 'chev', type: 'button', 'aria-expanded': String(open), 'aria-label': `Show folders inside ${node.name}`, html: ICONS.chevron });
      chev.addEventListener('click', () => {
        const nowOpen = chev.getAttribute('aria-expanded') !== 'true';
        chev.setAttribute('aria-expanded', String(nowOpen));
        if (nowOpen) state.expanded.add(node.path); else state.expanded.delete(node.path);
        const sub = li.querySelector(':scope > ul');
        if (sub) sub.hidden = !nowOpen;
      });
      row.append(chev);
    } else {
      row.append(el('span', { class: 'chev-gap' }));
    }
    row.append(el('a', { class: 'tree-link', href: hashes.browse(node.path), onclick: () => document.body.classList.remove('nav-open') },
      el('span', { class: 'tree-name' }, node.name),
      el('span', { class: 'count' }, node.count)));
    li.append(row);
    if (kids.length) {
      const ul = el('ul', null, kids.map((k) => treeItem(k, false)));
      ul.hidden = !open;
      li.append(ul);
    }
    return li;
  }

  function renderTree() {
    if (!state.tree) return;
    const root = { name: 'Library', path: '', count: state.tree.total, children: state.tree.folders };
    $('#tree').replaceChildren(el('ul', null, treeItem(root, true)));
    markTree();
  }

  function markTree() {
    if (!state.tree) return;
    const current = state.view && state.view.name === 'browse' ? state.view.path : null;
    if (current) {
      const parts = current.split('/');
      let changed = false;
      for (let i = 1; i < parts.length; i++) {
        const ancestor = parts.slice(0, i).join('/');
        if (!state.expanded.has(ancestor)) { state.expanded.add(ancestor); changed = true; }
      }
      if (changed) { renderTree(); return; }
    }
    $$('.tree-row').forEach((row) => {
      const here = current !== null && row.dataset.path === current;
      row.classList.toggle('is-current', here);
      if (here) row.querySelector('.tree-link').setAttribute('aria-current', 'page');
      else row.querySelector('.tree-link').removeAttribute('aria-current');
    });
  }

  // ---------------------------------------------------------------- status

  function renderStatus(s) {
    const box = $('#status');
    box.classList.remove('is-warn');
    if (!s) { box.textContent = 'Can’t reach the server'; box.classList.add('is-warn'); return; }
    let text;
    let busy = false;
    if (s.last_scan_error) { text = s.last_scan_error; box.classList.add('is-warn'); }
    else if (s.last_scan === null) { text = 'Looking for PDFs'; busy = true; }
    else if (s.queued) { text = `Indexing ${plural(s.queued, 'PDF')}`; busy = true; }
    else if (s.ocr_pages_left) { text = `Reading scans, ${plural(s.ocr_pages_left, 'page')} left`; busy = true; }
    else { text = `${plural(s.documents, 'PDF')}, ${plural(s.pages, 'page')}`; }
    box.replaceChildren(...[busy ? el('span', { class: 'dot' }) : null, el('span', null, text)].filter(Boolean));
  }

  async function pollStatus() {
    clearTimeout(state.pollTimer);
    let busy = false;
    try {
      const s = await api('/api/status');
      state.status = s;
      renderStatus(s);
      busy = !!(s.scanning || s.queued || s.ocr_pages_left);
      if (state.revision !== null && s.revision !== state.revision) {
        await loadTree();
        const v = state.view;
        if (v && v.name === 'browse' && $('#viewer').hidden) await render(v, { keepScroll: true });
      }
      state.revision = s.revision;
    } catch {
      renderStatus(null);
    }
    state.pollTimer = setTimeout(pollStatus, busy ? 2500 : 15000);
  }

  async function rescan() {
    try { await api('/api/scan', { method: 'POST' }); } catch { /* status line shows the problem */ }
    setTimeout(pollStatus, 400);
  }
  $('#rescan').addEventListener('click', rescan);

  // ---------------------------------------------------------------- viewer

  async function openViewer({ id, page, q }) {
    const key = `${id}:${page}:${q}`;
    const viewer = $('#viewer');
    if (!viewer.hidden && state.viewerKey === key) return;
    state.viewerKey = key;
    viewer.hidden = false;
    document.body.classList.remove('nav-open');
    document.body.style.overflow = 'hidden';

    let doc = null;
    try { doc = await api(`/api/documents/${id}`); } catch { /* handled below */ }
    if (state.viewerKey !== key) return;

    const body = $('#viewerBody');
    if (!doc) {
      $('#viewerName').textContent = 'Document not found';
      $('#viewerPath').textContent = '';
      body.replaceChildren(el('div', { class: 'viewer-msg' }, 'This PDF is no longer in the library. Close this and rescan to refresh the list.'));
    } else {
      const url = `/api/documents/${doc.id}/file`;
      $('#viewerName').textContent = doc.title;
      $('#viewerPath').textContent = `${doc.folder || 'Library'}, ${plural(doc.pages, 'page')}`;
      $('#viewerOpen').href = `${url}#page=${page}`;
      $('#viewerDownload').href = `${url}?download=true`;
      if (doc.status === 'error') {
        body.replaceChildren(el('div', { class: 'viewer-msg' }, doc.error || 'This file can’t be opened.'));
      } else {
        const hash = `#page=${page}${q ? `&search=${enc(q)}` : ''}`;
        body.replaceChildren(el('iframe', { src: url + hash, title: doc.title }));
      }
    }
    $('#viewerClose').focus({ preventScroll: true });
  }

  function closeViewerUI() {
    const viewer = $('#viewer');
    if (viewer.hidden) return;
    viewer.hidden = true;
    state.viewerKey = null;
    $('#viewerBody').replaceChildren();
    document.body.style.overflow = '';
  }

  function closeViewer() {
    if (state.navCount > 0) history.back();
    else location.hash = state.view && state.view.name === 'search' ? hashes.search(state.view.q, state.view.folder) : hashes.browse(state.lastFolder);
  }
  $('#viewerClose').addEventListener('click', closeViewer);

  // ---------------------------------------------------------------- wiring

  $('#menuBtn').addEventListener('click', () => document.body.classList.toggle('nav-open'));
  $('#scrim').addEventListener('click', () => document.body.classList.remove('nav-open'));

  document.addEventListener('keydown', (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
    if (e.key === 'Escape') {
      if (!$('#viewer').hidden) closeViewer();
      else if (document.activeElement === searchBox) searchBox.blur();
      else document.body.classList.remove('nav-open');
    } else if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey && $('#viewer').hidden) {
      e.preventDefault();
      searchBox.focus();
      searchBox.select();
    }
  });

  window.addEventListener('hashchange', () => { state.navCount++; route(); });

  loadTree().catch(() => {});
  pollStatus();
  route();
})();
