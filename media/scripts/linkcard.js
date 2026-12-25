(function() {
  var favicon = document.querySelector('link[rel~="icon"]');
  var defaultImg = favicon ? favicon.href : new URL('/favicon.ico', location.href).href;
  // Personal sites use the blog favicon for every page under these origins.
  var personalProjectUrls = [
    new URL(defaultImg, location.href).origin,
    location.origin,
    'https://podcast.yyl125.top/',
    'https://newsroom.yyl125.top/',
    'https://navigation.yyl125.top/'
  ];

  function isPersonalContent(url) {
    var target = new URL(url);
    return personalProjectUrls.some(function(value) {
      var project = new URL(value);
      return target.origin === project.origin && (project.pathname === '/' || target.pathname === project.pathname || target.pathname.indexOf(project.pathname.replace(/\/$/, '') + '/') === 0);
    });
  }

  function previewImage(value) {
    try {
      var parsed = new URL(value);
      return /^https?:$/.test(parsed.protocol) && !parsed.username && !parsed.password ? parsed.href : null;
    } catch (error) { return null; }
  }

  var contentArea = document.getElementById('post-content');

  var cache = {};
  try { cache = JSON.parse(sessionStorage.getItem('linkCardCache') || '{}') || {}; } catch (error) {}
  var requests = {};

  function fullUrl(value) {
    if (!/^https?:\/\/[^\s<>]+$/i.test(value)) return null;
    try {
      var url = new URL(value);
      return url.hostname && !url.username && !url.password ? url.href : null;
    } catch (error) { return null; }
  }

  // Process the innermost standalone block only; never replace a layout container.
  function standaloneUrl(block) {
    if (block.closest('pre, code, a.linkcard, .memo-quote-card, .bb-cont')) return null;
    var nodes = Array.prototype.filter.call(block.childNodes, function(node) {
      return node.nodeType !== 8 && !(node.nodeType === 3 && !node.textContent.trim());
    });
    // HTML may include a trailing line break in an otherwise standalone paragraph.
    nodes = nodes.filter(function(node) { return node.nodeName !== 'BR'; });
    if (nodes.length !== 1) return null;
    var node = nodes[0];
    if (node.nodeType === 3) return fullUrl(node.textContent.trim());
    if (node.nodeName !== 'A' || node.children.length) return null;
    return fullUrl(node.getAttribute('href') || '');
  }

  // Repository links, releases and wiki pages share a preview, never a destination.
  function githubRepository(url) {
    if (url.protocol !== 'https:' || !/^(www\.)?github\.com$/.test(url.hostname) ||
        url.port || url.username || url.password) return null;
    var match = url.pathname.match(/^\/([a-z0-9][a-z0-9-]{0,38})\/([\w.-]+)(?:\/(?:releases|wiki)(?:\/.*)?)?\/?$/i);
    if (!match) return null;
    var name = match[2].replace(/\.git$/i, '');
    if (!name || name === '.' || name === '..') return null;
    return match[1] + '/' + name;
  }

  // Pause a rate-limited provider for this tab, without blocking other sources.
  var cooldown = {};
  var previewQueue = Promise.resolve();

  async function fetchPreview(url, html) {
    var origin = new URL(url).origin;
    var key = 'linkCardCache:pause:' + origin;
    var until = cooldown[key] || 0;
    try { until = Math.max(until, Number(sessionStorage.getItem(key)) || 0); } catch (error) {}
    if (until > Date.now()) throw new Error('Preview service paused');
    var controller = new AbortController();
    var timeout = setTimeout(function() { controller.abort(); }, 4500);
    try {
      var response = await fetch(url, {
        credentials: 'omit', signal: controller.signal, referrerPolicy: 'no-referrer',
        mode: html ? 'same-origin' : 'cors'
      });
      if (!response.ok) {
        if (response.status === 429 || (response.status === 403 && response.headers.get('X-RateLimit-Remaining') === '0')) {
          var wait = Number(response.headers.get('Retry-After')) || 300;
          cooldown[key] = Date.now() + Math.min(3600, Math.max(1, wait)) * 1000;
          try { sessionStorage.setItem(key, String(cooldown[key])); } catch (error) {}
        }
        throw new Error('HTTP ' + response.status);
      }
      return html ? await response.text() : await response.json();
    } finally {
      clearTimeout(timeout);
    }
  }

  async function articleMetadata(url) {
    var html = await fetchPreview(url, true);
    // Parse inert markup only. Never insert the linked page into the article.
    var template = document.createElement('template');
    template.innerHTML = html;
    var title = template.content.querySelector('meta[property="og:title"]');
    var heading = template.content.querySelector('h1, title');
    var description = template.content.querySelector('meta[name="description"], meta[property="og:description"]');
    return {
      title: title ? title.content : heading && heading.textContent.trim(),
      description: description && description.content
    };
  }

  async function loadMetadata(url, repository) {
    var target = new URL(url);
    if (target.origin === location.origin && target.pathname.startsWith('/post/')) {
      return articleMetadata(target.origin + target.pathname);
    }
    if (repository) {
      try {
        var repo = await fetchPreview('https://api.github.com/repos/' + repository);
        if (repo.private !== false || !repo.full_name) throw new Error('Invalid repository');
        return {
          title: repo.full_name,
          description: repo.description,
          avatar: repo.owner && repo.owner.avatar_url,
          language: repo.language,
          stars: repo.stargazers_count
        };
      } catch (error) {
        // Fall through to the standard preview service on timeout or rate limit.
      }
    }
    // Serialize requests so a 429 on one card also protects the next cards.
    var next = previewQueue.then(function() {
      return fetchPreview('https://api.microlink.io/?url=' + encodeURIComponent(url));
    });
    previewQueue = next.then(function() {}, function() {});
    var data = await next;
    if (data.status !== 'success' || !data.data) throw new Error('Invalid link preview');
    return data.data;
  }

  function metadata(url, repository) {
    var key = repository ? 'https://github.com/' + repository : url;
    if (cache[key]) return Promise.resolve(cache[key]);
    if (!requests[key]) {
      requests[key] = loadMetadata(key, repository).then(function(info) {
        try {
          cache = JSON.parse(sessionStorage.getItem('linkCardCache') || '{}') || {};
          cache[key] = info;
          sessionStorage.setItem('linkCardCache', JSON.stringify(cache));
        } catch (error) {}
        return info;
      });
    }
    return requests[key];
  }

  function enhance(block, url, memoContent) {
    if (!url) return;
    // Preserve the dedicated live Memos quotation renderer.
    var parsed = new URL(url);
    if (parsed.origin === 'https://memos.yyl125.cc' && /^\/m\/[1-9]\d*\/?$/.test(parsed.pathname)) return;
    // Render immediately, even when the metadata service is unavailable.
    var repository = githubRepository(parsed);
    var label = block.textContent.trim();
    var custom = label && !fullUrl(label) && !(repository && /^github$/i.test(label));
    var path = parsed.pathname.replace(/\/$/, '');
    try { path = decodeURIComponent(path); } catch (error) {}
    var host = parsed.hostname.replace(/^www\./, '');
    var title = custom ? label : (repository || path.split('/').pop().replace(/[-_]+/g, ' ') || host);
    var section = repository && parsed.pathname.split('/')[3];
    if (section && !custom) title += ' · ' + section;
    var card = createCard(block, url, title, {}, repository, path);
    // Keep the original destination on the card, but do not forward memo
    // query strings or fragments to the external metadata provider.
    var lookup = memoContent ? parsed.origin + parsed.pathname : url;
    metadata(lookup, repository).then(function(info) {
      if (!(memoContent || contentArea).contains(card)) return;
      if (section || (custom && !repository && parsed.origin !== location.origin)) {
        info = Object.assign({}, info, { title: title });
      }
      createCard(card, url, title, info, repository, path);
    }).catch(function() { /* The basic card is already visible. */ });
  }

  // Memos renders asynchronously and owns its dedicated link types.
  window.RockyLinkCards = {
    enhanceMemo: function(content, link) {
      var url = fullUrl(link.href);
      if (url && content.contains(link)) enhance(link.parentElement, url, content);
    }
  };

  if (!contentArea) return;

  Array.prototype.forEach.call(contentArea.querySelectorAll('p, div'), function(block) {
    if (contentArea.contains(block)) enhance(block, standaloneUrl(block));
  });
  function isolatedAtRoot(node) {
    return ['previousSibling', 'nextSibling'].every(function(direction) {
      var sibling = node[direction];
      while (sibling && (sibling.nodeType === 8 || (sibling.nodeType === 3 && !sibling.textContent.trim()))) sibling = sibling[direction];
      return !sibling || (sibling.nodeType === 1 && /^(BR|P|DIV|SECTION|BLOCKQUOTE|UL|OL|PRE|H[1-6]|HR|TABLE)$/.test(sibling.tagName));
    });
  }

  // Raw HTML can place an anchor or bare URL directly inside the article root.
  Array.prototype.slice.call(contentArea.childNodes).forEach(function(node) {
    if (!isolatedAtRoot(node)) return;
    if (node.nodeType === 3 && fullUrl(node.textContent.trim())) {
      enhance(node, fullUrl(node.textContent.trim()));
    } else if (node.nodeName === 'A' && !node.children.length && !node.classList.contains('linkcard')) {
      enhance(node, fullUrl(node.getAttribute('href') || ''));
    }
  });

  // Use DOM text nodes so remote metadata is never interpreted as HTML.
  function createCard(p, url, title, info, repository, path) {
    var card = document.createElement('a');
    card.href = url;
    card.target = '_blank';
    card.rel = 'noopener noreferrer';
    card.className = 'linkcard';

    var image = document.createElement('img');
    image.className = 'linkcard-image';
    var personal = isPersonalContent(url);
    var logo = previewImage(info.logo && info.logo.url);
    var src = personal ? defaultImg : (repository && previewImage(info.avatar)) || logo;
    var icon = document.createElement('i');
    icon.className = 'linkcard-icon ' + (repository ? 'ri-github-fill' : 'ri-links-line');
    icon.setAttribute('aria-hidden', 'true');
    card.appendChild(icon);
    if (repository) card.classList.add('linkcard-github');
    if (src) {
      if (!personal) image.classList.add('linkcard-image-external');
      image.alt = '';
      image.decoding = 'async';
      image.referrerPolicy = 'no-referrer';
      image.setAttribute('no-view', '');
      image.addEventListener('load', function() { icon.replaceWith(image); }, { once: true });
      image.src = src;
    }

    var content = document.createElement('span');
    content.className = 'linkcard-content';
    var heading = document.createElement('strong');
    heading.className = 'linkcard-title';
    heading.textContent = info.title || title || url;
    content.appendChild(heading);
    var summary = info.description || (!repository && path && path !== '/' ? path : '');
    if (summary) {
      var description = document.createElement('span');
      description.className = 'linkcard-description';
      description.textContent = summary;
      content.appendChild(description);
    }
    var meta = document.createElement('span');
    meta.className = 'linkcard-meta';
    if (repository) {
      var parts = ['GitHub', info.language || 'Repository'];
      if (Number.isSafeInteger(info.stars)) parts.push('★ ' + info.stars.toLocaleString());
      meta.textContent = parts.join(' · ');
    } else {
      var host = new URL(url).hostname.replace(/^www\./, '');
      meta.textContent = host === heading.textContent ? '外部链接 ↗' : host;
    }
    content.appendChild(meta);
    var arrow = document.createElement('i');
    arrow.className = 'ri-arrow-right-up-line linkcard-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    card.appendChild(content);
    card.appendChild(arrow);
    if (p.nodeType === 1 && p.classList.contains('linkcard')) {
      p.replaceChildren(...card.childNodes);
      return p;
    }
    p.parentNode.replaceChild(card, p);
    return card;
  }
})();
