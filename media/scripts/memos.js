/** Rocky renderer for the Memos v0.18.2 API used by memos.yyl125.cc. */
(function () {
  'use strict'

  const defaults = {
    memos: 'https://demo.usememos.com/',
    limit: 10,
    creatorId: 1,
    domId: '#memos',
    detailPageUrl: '/reflection-detail/',
    detail: false,
    reactions: false,
    reactionEndpoint: 'https://memos-reaction.yyl125.cc'
  }
  const supplied = typeof window.bbMemos === 'object' && window.bbMemos ? window.bbMemos : {}
  const config = Object.assign({}, defaults)
  Object.keys(supplied).forEach(function (key) {
    if (supplied[key] !== '' && supplied[key] !== null && supplied[key] !== undefined) config[key] = supplied[key]
  })
  config.memos = String(config.memos).replace(/\/?$/, '/')
  config.limit = Math.max(1, parseInt(config.limit, 10) || defaults.limit)
  config.creatorId = parseInt(config.creatorId, 10) || defaults.creatorId
  config.reactions = !(config.reactions === false || config.reactions === 'false' || config.reactions === 0 || config.reactions === '0')

  const articleRoot = document.getElementById('post-content')
  const articleReferences = articleRoot ? Array.from(articleRoot.querySelectorAll('p > a')).filter(function (link) {
    const paragraph = link.parentElement
    return link.textContent.trim() && Array.from(paragraph.childNodes).filter(function (node) { return node.nodeType !== 3 || node.textContent.trim() }).length === 1 && memoReferenceId(link.href)
  }) : []
  const root = document.querySelector(config.domId) || (articleReferences.length ? articleRoot : null)
  if (!root) return

  const state = { ids: new Set(), offset: 0, loading: false, finished: false, reactionWarningShown: false }
  const pendingRelations = new Map()
  const memoCache = new Map()
  const githubPreviewRequests = new Map()
  injectStyles()
  if (root === articleRoot) {
    renderArticleReferences()
    return
  }
  root.setAttribute('aria-live', 'polite')
  root.setAttribute('aria-busy', 'true')
  root.innerHTML = loadingMarkup()
  start()

  function memoReferenceId(value) {
    try {
      const url = new URL(value, config.memos)
      const match = url.pathname.match(/^\/m\/([1-9]\d*)\/?$/)
      return url.origin === new URL(config.memos).origin && match ? Number(match[1]) : null
    } catch (error) { return null }
  }

  function memoDetailUrl(id) {
    const url = new URL(config.detailPageUrl, window.location.href)
    url.searchParams.set('id', String(id))
    return url.href
  }

  async function renderArticleReferences() {
    const requests = new Map()
    await Promise.all(articleReferences.map(async function (link, index) {
      const id = memoReferenceId(link.href)
      const selectedText = link.textContent.trim() === '引用随想' ? '' : link.textContent.trim()
      const container = document.createElement('section')
      container.className = 'bb-timeline bb-article-reference'
      container.setAttribute('aria-label', '引用随想')
      container.setAttribute('aria-busy', 'true')
      container.setAttribute('aria-live', 'polite')
      link.parentElement.replaceWith(container)
      async function loadReference() {
        container.setAttribute('aria-busy', 'true')
        container.innerHTML = loadingMarkup()
        try {
          if (!requests.has(id)) {
            const request = requestJson(endpoint('memo/' + id), true).catch(function (error) {
              requests.delete(id)
              throw error
            })
            requests.set(id, request)
          }
          const memo = await requests.get(id)
          if (!memo || Number(memo.id) !== id || typeof memo.content !== 'string') throw new Error('Unexpected memo response')
          const excerpt = selectedText ? memoExcerpt(memo, selectedText) : null
          const item = await renderMemo(memo, 'article-' + index, excerpt)
          const card = item.firstElementChild
          // Embedded headings belong to the quotation, not the article outline.
          card.querySelectorAll('.bb-cont h1, .bb-cont h2, .bb-cont h3, .bb-cont h4, .bb-cont h5, .bb-cont h6').forEach(function (heading) {
            const replacement = document.createElement('div')
            replacement.className = 'bb-reference-heading bb-reference-' + heading.tagName.toLowerCase()
            replacement.setAttribute('role', 'heading')
            replacement.setAttribute('aria-level', heading.tagName.slice(1))
            replacement.append.apply(replacement, Array.from(heading.childNodes))
            heading.replaceWith(replacement)
          })
          if (selectedText && !excerpt) {
            const notice = document.createElement('p')
            notice.className = 'bb-excerpt-notice'
            notice.textContent = '原摘句已更新，现显示完整随想。'
            card.querySelector('.bb-info').before(notice)
          }
          if (excerpt && (excerpt.before || excerpt.after)) {
            const original = document.createElement('a')
            original.href = memoDetailUrl(id)
            original.target = '_blank'
            original.rel = 'noopener noreferrer'
            original.textContent = '查看随想原文 ↗'
            card.querySelector('.bb-info').append(' · ', original)
          }
          container.replaceChildren(card)
          enhanceContent()

        } catch (error) {
          requests.delete(id)
          const message = document.createElement('div')
          message.className = 'bb-error'
          message.setAttribute('role', 'alert')
          const status = document.createElement('p')
          status.textContent = '暂时无法读取这条随想，可能已删除、转为私密或网络不可用。'
          const retry = document.createElement('button')
          retry.type = 'button'
          retry.className = 'bb-retry'
          retry.textContent = '重新加载'
          retry.addEventListener('click', loadReference)
          message.append(status, retry)
          container.replaceChildren(message)
          console.warn('[Rocky Memos] Unable to load article reference #' + id + '.', error)
        } finally {
          container.setAttribute('aria-busy', 'false')
        }
      }
      await loadReference()
    }))
  }

  function splitMemoExcerpt(text, selectedText) {
    const plain = text.replace(/[^\S\n]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim()
    const selected = selectedText.replace(/\s+/g, ' ').trim()
    if (!selected) return null
    const escapedWords = selected.split(' ').map(function (word) {
      return word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    })
    const match = new RegExp(escapedWords.join('\\s+')).exec(plain)
    if (!match) return null
    const offset = match.index
    const matchedText = match[0]
    const before = Array.from(plain.slice(0, offset))
    const after = Array.from(plain.slice(offset + matchedText.length))
    return {
      before: before.slice(-100).join(''),
      selected: matchedText,
      after: after.slice(0, 100).join('')
    }
  }

  function memoExcerpt(memo, selectedText) {
    const fragment = markdownFragment(String(memo.content || ''))
    const blockTags = new Set(['P', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE', 'TR', 'DIV', 'UL', 'OL'])
    function readText(node) {
      if (node.nodeType === 3) return node.textContent.replace(/\s+/g, ' ')
      if (node.nodeName === 'BR') return '\n'
      const text = Array.from(node.childNodes).map(readText).join('')
      return blockTags.has(node.nodeName) ? '\n\n' + text + '\n\n' : text
    }
    return splitMemoExcerpt(readText(fragment), selectedText)
  }

  async function start() {
    if (config.detail === true) return renderDetailMemo()
    const embedded = new URLSearchParams(location.search).get('memo')
    if (embedded) return renderDetailMemo(String(memoReferenceId(embedded) || ''))
    return loadNextPage()
  }

  async function renderDetailMemo(embeddedId) {
    const value = embeddedId || new URLSearchParams(window.location.search).get('id') || ''
    const id = Number(value)
    if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(id)) {
      root.innerHTML = '<p class="bb-empty" role="status">请通过文章中的「查看随想原文」链接打开此页。</p>'
      root.setAttribute('aria-busy', 'false')
      return
    }
    try {

      const memo = await requestJson(endpoint('memo/' + id), true)
      if (!memo || Number(memo.id) !== id || typeof memo.content !== 'string') throw new Error('Unexpected memo response')
      root.replaceChildren()
      // Reuse the timeline wrapper and card renderer, without quotation-specific styles.
      memoCache.set(id, memo)
      const timeline = document.createElement('section')
      timeline.className = 'bb-timeline'
      timeline.setAttribute('aria-label', '随想详情')
      const list = document.createElement('ul')
      list.className = 'bb-list-ul'
      list.appendChild(await renderMemo(memo))
      timeline.appendChild(list)
      root.appendChild(timeline)
      enhanceContent()
    } catch (error) {
      renderError('暂时无法读取这条随想，可能已删除、转为私密或网络不可用。', error)
    } finally {
      root.setAttribute('aria-busy', 'false')
    }
  }

  function isPublicMemo(memo) {
    return memo && memo.visibility === 'PUBLIC' && memo.rowStatus === 'NORMAL' &&
      Number.isSafeInteger(memo.id) && memo.id > 0 && typeof memo.content === 'string'
  }

  function endpoint(path, params) {
    const url = new URL('api/v1/' + path, config.memos)
    Object.keys(params || {}).forEach(function (key) { url.searchParams.set(key, params[key]) })
    return url.toString()
  }

  async function requestJson(url, fresh, signal) {
    const response = await fetch(url, { credentials: 'omit', signal, cache: fresh ? 'no-store' : 'default' })
    if (!response.ok) throw new Error('HTTP ' + response.status + ' ' + response.statusText)
    const data = await response.json()
    const detail = new URL(url).pathname.match(/\/memo\/(\d+)$/)
    if (detail && (!isPublicMemo(data) || data.id !== Number(detail[1]))) throw new Error('Memo unavailable')
    return data
  }

  async function loadNextPage() {
    if (state.loading || state.finished) return
    state.failed = false
    state.loading = true
    setLoadButton(true)
    try {
      const data = await requestJson(endpoint(config.allUsers === true ? 'memo/all' : 'memo', {
        ...(config.allUsers === true ? {} : { creatorId: config.creatorId }), visibility: 'PUBLIC', rowStatus: 'NORMAL', limit: config.limit, offset: state.offset
      }))
      if (!Array.isArray(data)) throw new Error('Unexpected memo response')
      removeLoader()
      if (!data.length && state.offset === 0) {
        root.innerHTML = '<p class="bb-empty">这里暂时还没有公开的随想。</p>'
        state.finished = true
        return
      }
      const batch = new Map()
      for (const memo of data) {
        if (isPublicMemo(memo) && !state.ids.has(memo.id) && !batch.has(memo.id)) batch.set(memo.id, memo)
      }
      await appendMemos([...batch.values()])
      batch.forEach(memo => state.ids.add(memo.id))
      state.offset += data.length
      state.finished = data.length < config.limit
      ensureLoadButton()
      if (state.finished) showTotal(state.ids.size)
      else if (state.offset === data.length && !config.allUsers) loadStats()
    } catch (error) {
      if (state.offset === 0) renderError('暂时无法读取随想，请稍后再试。', error)
      else { state.failed = true; showLoadError(error) }
    } finally {
      state.loading = false
      root.setAttribute('aria-busy', 'false')
      setLoadButton(false)
    }
  }

  function showTotal(count) {
    let footer = document.getElementById('bb-footer')
    if (!footer) {
      footer = document.createElement('div')
      footer.id = 'bb-footer'
      root.insertAdjacentElement('afterend', footer)
    }
    const text = document.createElement('p')
    text.className = 'bb-allnums'
    text.textContent = '共 ' + count + ' 条动态'
    footer.replaceChildren(text)
  }

  async function loadStats() {
    try {
      const stats = await requestJson(endpoint('memo/stats', {
        creatorId: config.creatorId, visibility: 'PUBLIC', rowStatus: 'NORMAL'
      }))
      if (!state.finished && Array.isArray(stats) && stats.every(Number.isFinite) &&
          stats.length >= state.ids.size) showTotal(stats.length)
    } catch (error) {
      console.warn('[Rocky Memos] Unable to load statistics.', error)
    }
  }

  async function appendMemos(memos) {
    let timeline = root.querySelector('.bb-timeline')
    let list = timeline && timeline.querySelector('.bb-list-ul')
    if (!timeline) {
      timeline = document.createElement('section')
      timeline.className = 'bb-timeline'
      timeline.setAttribute('aria-label', '随想时间线')
      list = document.createElement('ul')
      list.className = 'bb-list-ul'
      timeline.appendChild(list)
      root.appendChild(timeline)
    }
    memos.forEach(function (memo) { memoCache.set(Number(memo.id), memo) })
    const items = await Promise.all(memos.map(function (memo) { return renderMemo(memo) }))
    const fragment = document.createDocumentFragment()
    items.forEach(function (item) { fragment.appendChild(item) })
    list.appendChild(fragment)
    enhanceContent()
  }

  async function renderMemo(memo, referenceKey, excerpt) {
    const id = Number(memo.id)
    const item = document.createElement('li')
    item.className = 'memo-' + id
    const card = document.createElement('article')
    card.className = 'bb-item'
    const timeId = 'memo-time-' + id + (referenceKey ? '-' + referenceKey : '')
    card.setAttribute('aria-labelledby', timeId)
    const content = document.createElement('div')
    content.className = 'bb-cont'
    if (excerpt) {
      content.classList.add('bb-excerpt')
      card.classList.add('bb-item-excerpt')
      const paragraph = document.createElement('p')
      paragraph.className = 'bb-excerpt-flow'
      ;['before', 'selected', 'after'].forEach(function (part) {
        if (!excerpt[part]) return
        const segment = document.createElement(part === 'selected' ? 'strong' : 'span')
        segment.className = part === 'selected' ? 'bb-excerpt-selected' : 'bb-excerpt-context'
        if (part === 'selected') {
          segment.textContent = excerpt[part]
        } else {
          const characters = Array.from(excerpt[part])
          const chunkSize = Math.ceil(characters.length / 4)
          for (let offset = 0; offset < characters.length; offset += chunkSize) {
            const run = document.createElement('span')
            const progress = offset / Math.max(1, characters.length - chunkSize)
            const distance = part === 'before' ? 1 - progress : progress
            run.style.setProperty('--context-opacity', String(.7 - distance * .5))
            run.style.setProperty('--context-blur', (.15 + distance * 1.1) + 'px')
            run.textContent = characters.slice(offset, offset + chunkSize).join('')
            segment.appendChild(run)
          }
        }
        paragraph.appendChild(segment)
      })
      content.appendChild(paragraph)
    } else {
      content.appendChild(markdownFragment(String(memo.content || '')))
      appendMemoTags(content, memo)
    }
    if (!excerpt) {
      enhanceMemoLinks(content)
      const neodbCards = await buildNeoDBCards(content)
      neodbCards.forEach(node => card.appendChild(node))
    }
    card.appendChild(content)
    const resourceList = Array.isArray(memo.resourceList) ? memo.resourceList.filter(Boolean) : []
    const resources = excerpt ? null : buildResources(resourceList, isImageOnlyMemo(memo, resourceList))
    if (resources) card.appendChild(resources)
    const relationPreview = referenceKey ? null : await buildRelationPreview(memo)
    if (relationPreview) card.appendChild(relationPreview)
    const reaction = referenceKey ? null : buildMemoReactionElement(id)
    const info = document.createElement('footer')
    info.className = 'bb-info'
    const time = document.createElement('time')
    time.className = 'datatime'
    time.id = timeId
    const timestamp = Number(memo.displayTs || memo.createdTs) * 1000
    const date = new Date(timestamp)
    if (Number.isFinite(date.getTime())) {
      time.dateTime = date.toISOString()
      time.textContent = time.title = date.toLocaleString()
    } else time.textContent = '时间未知'
    info.append('发布于 ', time)
    card.appendChild(info)
    if (reaction) card.appendChild(reaction)
    item.appendChild(card)
    return item
  }

  function markdownFragment(markdown) {
    const result = document.createDocumentFragment()
    if (!markdown.trim()) return result
    if (!window.marked || typeof window.marked.parse !== 'function') {
      const p = document.createElement('p'); p.textContent = markdown; result.appendChild(p); return result
    }
    const template = document.createElement('template')
    template.innerHTML = window.marked.parse(markdown, {
      gfm: true, breaks: true, headerIds: false, mangle: false, langPrefix: 'language-'
    })
    sanitizeMarkdown(template.content)
    decorateMarkdown(template.content)
    result.appendChild(template.content)
    return result
  }

  function sanitizeMarkdown(fragment) {
    fragment.querySelectorAll('script,style,object,embed,form,button,textarea,select,meta,link,base').forEach(function (node) { node.remove() })
    const allowedTags = new Set(['P', 'BR', 'HR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'UL', 'OL', 'LI', 'INPUT', 'PRE', 'CODE', 'EM', 'STRONG', 'DEL', 'A', 'IMG', 'IFRAME', 'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TH', 'TD', 'SUP', 'SUB'])
    const allowedAttributes = {
      A: ['href', 'title'], IMG: ['src', 'alt', 'title'], CODE: ['class'],
      IFRAME: ['src', 'title', 'allow', 'sandbox', 'height', 'frameborder'],
      INPUT: ['type', 'checked', 'disabled'], OL: ['start'], TD: ['colspan', 'rowspan'], TH: ['colspan', 'rowspan']
    }
    Array.from(fragment.querySelectorAll('*')).forEach(function (element) {
      if (!allowedTags.has(element.tagName)) {
        element.replaceWith.apply(element, Array.from(element.childNodes))
        return
      }
      Array.from(element.attributes).forEach(function (attribute) {
        const allowed = allowedAttributes[element.tagName] || []
        if (!allowed.includes(attribute.name.toLowerCase()) || (attribute.name === 'class' && !/^language-[\w+-]+$/.test(attribute.value))) element.removeAttribute(attribute.name)
      })
      if (element.tagName === 'A') secureLink(element)
      if (element.tagName === 'IMG') secureImage(element)
      if (element.tagName === 'IFRAME') secureAppleMusicFrame(element)
      if (element.tagName === 'INPUT') {
        if (element.type !== 'checkbox') element.remove()
        else element.disabled = true
      }
    })
  }

  function secureLink(link) {
    const url = safeUrl(link.getAttribute('href'), false)
    if (!url) return link.replaceWith(document.createTextNode(link.textContent || ''))
    link.href = url; link.target = '_blank'; link.rel = 'noopener noreferrer'
  }

  function secureImage(image) {
    const url = safeUrl(image.getAttribute('src'), true)
    if (!url) return image.remove()
    image.src = url; image.loading = 'lazy'; image.decoding = 'async'; image.classList.add('img')
    if (!image.alt) image.alt = '随想图片'
  }

  function secureAppleMusicFrame(frame) {
    let url
    try { url = new URL(frame.getAttribute('src') || '') } catch (error) { frame.remove(); return }
    if (url.protocol !== 'https:' || url.hostname !== 'embed.music.apple.com') {
      frame.remove()
      return
    }
    frame.src = url.toString()
    frame.className = 'bb-apple-music-embed'
    frame.title = frame.getAttribute('title') || 'Apple Music 播放器'
    frame.loading = 'lazy'
    frame.referrerPolicy = 'strict-origin-when-cross-origin'
    frame.setAttribute('allow', 'autoplay *; encrypted-media *;')
    frame.setAttribute('frameborder', '0')
    frame.setAttribute('height', '150')
    frame.setAttribute('sandbox', 'allow-forms allow-popups allow-same-origin allow-scripts allow-storage-access-by-user-activation allow-top-navigation-by-user-activation')
  }

  function safeUrl(value, image) {
    if (!value) return ''
    try {
      const url = new URL(value, config.memos)
      const allowed = image ? ['http:', 'https:'] : ['http:', 'https:', 'mailto:']
      if (url.username || url.password || !allowed.includes(url.protocol)) return ''
      if (url.protocol === 'data:' && !/^data:image\/(?:png|gif|jpe?g|webp);/i.test(value)) return ''
      return url.toString()
    } catch (error) { return '' }
  }

  function decorateMarkdown(fragment) {
    fragment.querySelectorAll('input[type="checkbox"]').forEach(function (checkbox) {
      const item = checkbox.closest('li')
      const list = item && item.parentElement
      checkbox.classList.add('task-list-item-checkbox')
      if (item) item.classList.add('task-list-item')
      if (list && (list.tagName === 'UL' || list.tagName === 'OL')) list.classList.add('contains-task-list')
    })
    fragment.querySelectorAll('table').forEach(function (table) {
      const wrap = document.createElement('div'); wrap.className = 'bb-table-wrap'
      table.parentNode.insertBefore(wrap, table); wrap.appendChild(table)
    })
    fragment.querySelectorAll('pre').forEach(function (pre) {
      pre.tabIndex = 0
      const code = pre.querySelector('code')
      const cls = code && Array.from(code.classList).find(function (name) { return name.indexOf('language-') === 0 })
      if (cls) pre.dataset.language = cls.replace('language-', '')
    })
    fragment.querySelectorAll('img').forEach(function (image) {
      const figure = document.createElement('figure'); figure.className = 'bb-markdown-image'
      image.parentNode.insertBefore(figure, image); figure.appendChild(image)
      if (image.alt && image.alt !== '随想图片') {
        const caption = document.createElement('figcaption'); caption.textContent = image.alt; figure.appendChild(caption)
      }
    })
    decorateTags(fragment)
  }

  // 0.18.2 normally embeds tags in Markdown. Some forks also send a list.
  function appendMemoTags(content, memo) {
    const seen = new Set(Array.from(content.querySelectorAll('.tag-span'), el => el.textContent.slice(1)))
    const extra = document.createElement('p')
    for (const list of [memo.tags, memo.tagList]) {
      if (!Array.isArray(list)) continue
      for (const entry of list) {
        const raw = typeof entry === 'string' ? entry : entry && entry.name
        if (typeof raw !== 'string') continue
        const name = raw.trim().replace(/^#/, '')
        if (!name || /[\s#<>]/.test(name) || seen.has(name)) continue
        seen.add(name)
        const tag = document.createElement('span')
        tag.className = 'tag-span'
        tag.textContent = '#' + name
        if (extra.childElementCount) extra.append(' ')
        extra.append(tag)
      }
    }
    if (extra.childElementCount) content.append(extra)
  }

  function decorateTags(fragment) {
    const walker = document.createTreeWalker(fragment, NodeFilter.SHOW_TEXT)
    const nodes = []
    while (walker.nextNode()) nodes.push(walker.currentNode)
    nodes.forEach(function (node) {
      if (!node.parentElement || node.parentElement.closest('a,code,pre,h1,h2,h3,h4,h5,h6,.tag-span')) return
      const regex = /(^|\s)#([^#\s!.,;:?"'()[\]{}<>，。！？；：、“”‘’]+)/g
      if (!regex.test(node.nodeValue)) return
      regex.lastIndex = 0
      const replacement = document.createDocumentFragment()
      let last = 0, match
      while ((match = regex.exec(node.nodeValue))) {
        replacement.append(document.createTextNode(node.nodeValue.slice(last, match.index) + match[1]))
        const tag = document.createElement('span'); tag.className = 'tag-span'; tag.textContent = '#' + match[2]
        replacement.appendChild(tag); last = match.index + match[0].length
      }
      replacement.append(document.createTextNode(node.nodeValue.slice(last)))
      node.replaceWith(replacement)
    })
  }

  function isNeoDBSource(link) {
    return /(^|\.)douban\.com$/.test(link.hostname) && /\/(?:game|subject)\/\d+\/?/.test(link.pathname)
  }

  async function buildNeoDBCards(content) {
    const links = Array.from(content.querySelectorAll('a[href]')).filter(isNeoDBSource)
    const cards = await Promise.all(links.map(async function (link) {
      try {
        const response = await fetch('https://neodb-api.yyl125.cc/?url=' + encodeURIComponent(link.href), { credentials: 'omit' })
        if (!response.ok) return null
        const compactData = await response.json()
        return createNeoDBCard(await enrichNeoDBData(compactData), link.href)
      } catch (error) {
        console.warn('[Rocky Memos] NeoDB card failed; keeping the original link.', error); return null
      }
    }))
    return cards.filter(Boolean)
  }

  function enhanceMemoLinks(content) {
    const memoOrigin = new URL(config.memos).origin
    const detail = new URL(config.detailPageUrl, location.href)
    for (const link of content.querySelectorAll('a[href]')) {
      if (!isStandaloneLink(link) || link.children.length || link.origin === memoOrigin ||
          isNeoDBSource(link) || (link.origin === detail.origin && link.pathname === detail.pathname)) continue
      const repository = githubRepository(link.href)
      if (!repository) {
        if (window.RockyLinkCards) window.RockyLinkCards.enhanceMemo(content, link)
        continue
      }
      // Keep the link usable even while both preview providers are unavailable.
      const card = createGitHubCard(repository, {})
      link.parentElement.replaceWith(card)
      githubPreviewMetadata(repository).then(metadata => {
        if (metadata) {
          const enriched = createGitHubCard(repository, metadata)
          card.replaceChildren(...enriched.childNodes)
        }
      }).catch(error => console.warn('[Rocky Memos] Using basic GitHub card.', error))
    }
  }

  function githubRepository(value) {
    try {
      const url = new URL(value)
      const hostname = url.hostname.toLowerCase().replace(/^www\./, '')
      const segments = url.pathname.split('/').filter(Boolean)
      if (url.protocol !== 'https:' || hostname !== 'github.com' || segments.length !== 2) return null
      const owner = decodeURIComponent(segments[0])
      const repository = decodeURIComponent(segments[1]).replace(/\.git$/i, '')
      if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(owner) || !/^[A-Za-z0-9._-]+$/.test(repository)) return null
      url.hostname = 'github.com'
      url.pathname = '/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repository)
      url.search = ''
      url.hash = ''
      return { owner: owner, name: repository, fullName: owner + '/' + repository, url: url.toString() }
    } catch (error) { return null }
  }

  function isStandaloneLink(link) {
    const paragraph = link.parentElement
    if (!paragraph || paragraph.tagName !== 'P') return false
    return Array.from(paragraph.childNodes).every(function (node) {
      return node === link || (node.nodeType === Node.TEXT_NODE && !node.textContent.trim())
    })
  }

  async function fetchPreviewJson(url) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 4500)
    try {
      const response = await fetch(url, { credentials: 'omit', signal: controller.signal })
      if (!response.ok) throw new Error('HTTP ' + response.status)
      return await response.json()
    } finally {
      clearTimeout(timer)
    }
  }

  function githubPreviewMetadata(repository) {
    const { url, fullName } = repository
    if (githubPreviewRequests.has(url)) return githubPreviewRequests.get(url)
    const request = (async function () {
      const cached = readLinkPreviewCache(url)
      if (cached) return cached
      let metadata
      try {
        const repo = await fetchPreviewJson('https://api.github.com/repos/' + fullName)
        if (!repo || !repo.full_name || repo.private !== false) throw new Error('Unexpected repository')
        metadata = {
          description: repo.description,
          language: repo.language,
          stars: repo.stargazers_count,
          avatar: repo.owner && repo.owner.avatar_url
        }
      } catch {
        const preview = await fetchPreviewJson('https://api.microlink.io/?url=' + encodeURIComponent(url))
        if (!preview || preview.status !== 'success' || !preview.data) return null
        metadata = preview.data
      }
      writeLinkPreviewCache(url, metadata)
      return metadata
    })()
    githubPreviewRequests.set(url, request)
    return request
  }

  function readLinkPreviewCache(url) {
    try {
      const cache = JSON.parse(sessionStorage.getItem('linkCardCache') || '{}')
      return cache[url] || null
    } catch (error) { return null }
  }

  function writeLinkPreviewCache(url, metadata) {
    try {
      const cache = JSON.parse(sessionStorage.getItem('linkCardCache') || '{}')
      cache[url] = metadata
      sessionStorage.setItem('linkCardCache', JSON.stringify(cache))
    } catch (error) {
      console.warn('[Rocky Memos] Unable to cache the GitHub preview.', error)
    }
  }

  function createGitHubCard(repository, metadata) {
    const card = document.createElement('a')
    card.className = 'bb-github-card'
    card.href = repository.url
    card.target = '_blank'
    card.rel = 'noopener noreferrer'
    card.setAttribute('aria-label', '在 GitHub 查看仓库：' + repository.fullName)

    const content = document.createElement('span'); content.className = 'bb-github-content'
    const heading = document.createElement('span'); heading.className = 'bb-github-heading'
    const icon = document.createElement('i'); icon.className = 'ri-github-fill'; icon.setAttribute('aria-hidden', 'true')
    const title = document.createElement('strong'); title.className = 'bb-github-title'; title.textContent = repository.fullName
    heading.append(icon, title)
    content.appendChild(heading)

    const descriptionText = String(metadata.description || '').replace(new RegExp('\\s*-\\s*' + escapeRegExp(repository.fullName) + '\\s*$','i'), '').trim()
    if (descriptionText) {
      const description = document.createElement('span'); description.className = 'bb-github-description'; description.textContent = descriptionText
      content.appendChild(description)
    }
    const meta = document.createElement('span')
    meta.className = 'bb-github-meta'
    const parts = ['GitHub', metadata.language || 'Repository']
    if (Number.isSafeInteger(metadata.stars)) parts.push('★ ' + metadata.stars.toLocaleString())
    meta.textContent = parts.join(' · ')
    content.appendChild(meta)

    const imageUrl = safeUrl(metadata.avatar || (metadata.image && metadata.image.url), true)
    if (imageUrl) {
      const image = document.createElement('img'); image.className = 'bb-github-image'; image.src = imageUrl; image.alt = ''; image.loading = 'lazy'; image.decoding = 'async'
      if (metadata.avatar) image.classList.add('bb-github-avatar')
      image.addEventListener('error', () => image.remove(), { once: true })
      card.appendChild(image)
    }
    card.appendChild(content)
    const arrow = document.createElement('i'); arrow.className = 'ri-arrow-right-up-line bb-github-arrow'; arrow.setAttribute('aria-hidden', 'true')
    card.appendChild(arrow)
    return card
  }

  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }

  function normalizedLanguage(language) {
    return String(language || '').trim().toLowerCase().replace(/_/g, '-')
  }

  function preferredNeoDBTitle(data) {
    const localizedTitles = Array.isArray(data && data.localized_title) ? data.localized_title : []
    const languagePriority = ['zh-cn', 'zh-hans', 'zh-sg', 'zh-my', 'zh', 'zh-hant', 'zh-tw', 'zh-hk']
    for (const language of languagePriority) {
      const match = localizedTitles.find(function (title) {
        return normalizedLanguage(title && title.lang) === language && typeof title.text === 'string' && title.text.trim()
      })
      if (match) return match.text.trim()
    }
    const fallback = [data && data.display_title, data && data.title].find(function (title) {
      return typeof title === 'string' && title.trim()
    })
    return fallback ? fallback.trim() : '未命名条目'
  }

  async function enrichNeoDBData(compactData) {
    if (!compactData || typeof compactData !== 'object') return {}
    const path = compactData.api_url || (typeof compactData.url === 'string' ? '/api' + compactData.url : '')
    try {
      const url = new URL(path, 'https://neodb.social')
      if (url.origin !== 'https://neodb.social' || !url.pathname.startsWith('/api/')) return compactData
      const response = await fetch(url.toString(), {
        credentials: 'omit',
        headers: { Accept: 'application/json', 'Accept-Language': 'zh-CN,zh;q=0.9' }
      })
      if (!response.ok) return compactData
      const fullData = await response.json()
      return Object.assign({}, compactData, fullData)
    } catch (error) {
      console.warn('[Rocky Memos] Unable to load localized NeoDB data; using the proxy title.', error)
      return compactData
    }
  }

  function createNeoDBCard(data, sourceUrl) {
    const displayTitle = preferredNeoDBTitle(data)
    const card = document.createElement('a'); card.className = 'db-card'; card.href = sourceUrl; card.target = '_blank'; card.rel = 'noopener noreferrer'
    card.setAttribute('aria-label', '查看条目：' + displayTitle)
    const subject = document.createElement('div'); subject.className = 'db-card-subject'
    const coverUrl = safeUrl(data.cover_image_url, true)
    if (coverUrl) {
      const cover = document.createElement('div'); cover.className = 'db-card-post'
      const image = document.createElement('img'); image.src = coverUrl; image.alt = displayTitle + '封面'; image.loading = 'lazy'
      cover.appendChild(image); subject.appendChild(cover)
    }
    const body = document.createElement('div'); body.className = 'db-card-content'
    const title = document.createElement('div'); title.className = 'db-card-title'
    title.textContent = displayTitle
    body.appendChild(title)
    const rating = Number(data.rating)
    const ratingRow = document.createElement('div'); ratingRow.className = 'rating'
    const stars = document.createElement('span'); stars.className = 'allstardark'
    const fill = document.createElement('span'); fill.className = 'allstarlight'; fill.style.width = Number.isFinite(rating) ? Math.max(0, Math.min(100, rating * 10)) + '%' : '0%'
    stars.append(document.createTextNode('★★★★★'))
    fill.textContent = '★★★★★'
    stars.appendChild(fill)
    const ratingText = document.createElement('span'); ratingText.className = 'rating_nums'; ratingText.textContent = Number.isFinite(rating) ? rating.toFixed(1) : '暂无评分'
    ratingRow.append(stars, ratingText); body.appendChild(ratingRow)
    if (data.brief) { const brief = document.createElement('div'); brief.className = 'db-card-abstract'; brief.textContent = String(data.brief); body.appendChild(brief) }
    subject.appendChild(body)
    if (data.category) { const category = document.createElement('div'); category.className = 'db-card-cate'; category.textContent = String(data.category); subject.appendChild(category) }
    card.appendChild(subject); return card
  }

  function isImageOnlyMemo(memo, resources) {
    return !String(memo.content || '').trim() && resources.length > 0 && resources.every(function (resource) {
      return String(resource.type || '').indexOf('image') === 0 && Boolean(resourceUrl(resource))
    })
  }

  function buildResources(resources, imageOnly) {
    if (!resources.length) return null
    const wrapper = document.createElement('div'); wrapper.className = 'bb-resources'
    const gallery = document.createElement('div'); gallery.className = 'resimg'
    const files = document.createElement('p'); files.className = 'bb-source'
    let imageCount = 0, hasVisual = false, hasFiles = false
    resources.forEach(function (resource) {
      const type = String(resource.type || ''), url = resourceUrl(resource)
      if (!url) return
      if (type.indexOf('image') === 0) {
        const figure = document.createElement('figure'); figure.className = 'gallery-thumbnail'
        const image = document.createElement('img'); image.className = 'img thumbnail-image'; image.src = url; image.alt = String(resource.filename || '随想图片'); image.loading = 'lazy'; image.decoding = 'async'
        figure.appendChild(image); gallery.appendChild(figure); imageCount++; hasVisual = true
      } else if (type.indexOf('video') === 0) {
        const wrap = document.createElement('div'); wrap.className = 'video-wrapper'
        const video = document.createElement('video'); video.controls = true; video.preload = 'metadata'; video.src = url
        wrap.appendChild(video); gallery.appendChild(wrap); hasVisual = true
      } else if (type.indexOf('audio') === 0) {
        const audio = document.createElement('audio'); audio.controls = true; audio.preload = 'metadata'; audio.src = url
        gallery.appendChild(audio); hasVisual = true
      } else {
        const link = document.createElement('a'); link.href = url; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.textContent = String(resource.filename || '下载附件')
        files.appendChild(link); hasFiles = true
      }
    })
    if (imageOnly && imageCount) initializeImageCarousel(wrapper, gallery, imageCount)
    else if (imageCount > 1) gallery.classList.add('grid', 'grid-' + Math.min(imageCount, 4))
    if (hasVisual) wrapper.appendChild(gallery)
    if (hasFiles) wrapper.appendChild(files)
    return wrapper.childNodes.length ? wrapper : null
  }

  function initializeImageCarousel(wrapper, gallery, imageCount) {
    wrapper.classList.add('bb-image-only')
    gallery.classList.add('bb-image-carousel')
    gallery.setAttribute('role', 'region')
    gallery.setAttribute('aria-label', imageCount + ' 张随想图片，可横向滑动')
    gallery.tabIndex = 0

    if (imageCount === 1) {
      gallery.classList.add('is-single')
      gallery.setAttribute('aria-label', '随想图片')
      return
    }

    const indicator = document.createElement('div')
    indicator.className = 'bb-image-indicator'
    indicator.setAttribute('aria-hidden', 'true')
    const segments = []
    for (let index = 0; index < imageCount; index++) {
      const segment = document.createElement('i')
      if (index === 0) segment.className = 'is-active'
      indicator.appendChild(segment)
      segments.push(segment)
    }
    const status = document.createElement('span')
    status.className = 'sr-only bb-image-status'
    status.setAttribute('aria-live', 'polite')
    status.textContent = '当前第 1 张，共 ' + imageCount + ' 张'
    wrapper.append(indicator, status)

    let frame = 0
    gallery.addEventListener('scroll', function () {
      window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(function () {
        const viewportCenter = gallery.scrollLeft + gallery.clientWidth / 2
        let activeIndex = 0
        let nearestDistance = Infinity
        Array.from(gallery.children).forEach(function (item, index) {
          const itemCenter = item.offsetLeft + item.offsetWidth / 2
          const distance = Math.abs(itemCenter - viewportCenter)
          if (distance < nearestDistance) {
            nearestDistance = distance
            activeIndex = index
          }
        })
        segments.forEach(function (segment, index) { segment.classList.toggle('is-active', index === activeIndex) })
        status.textContent = '当前第 ' + (activeIndex + 1) + ' 张，共 ' + imageCount + ' 张'
      })
    }, { passive: true })
  }

  function resourceUrl(resource) {
    const external = String(resource.externalLink || '').trim()
    if (/^https?:\/\//i.test(external)) {
      const url = safeUrl(external, false)
      if (url) return url
    }
    return Number.isSafeInteger(resource.id) && resource.id > 0
      ? new URL('o/r/' + resource.id, config.memos).href : ''
  }

  function outgoingRelations(memo) {
    if (!Array.isArray(memo.relationList)) return []
    return Array.from(new Set(memo.relationList.filter(function (r) {
      return isReferenceRelation(r) && Number(r.memoId) === Number(memo.id) && r.relatedMemoId
    }).map(function (r) { return Number(r.relatedMemoId) }).filter(Number.isFinite)))
  }

  function incomingRelations(memo) {
    if (!Array.isArray(memo.relationList)) return []
    return Array.from(new Set(memo.relationList.filter(function (r) {
      return isReferenceRelation(r) && Number(r.relatedMemoId) === Number(memo.id) && r.memoId
    }).map(function (r) { return Number(r.memoId) }).filter(Number.isFinite)))
  }

  function isReferenceRelation(relation) {
    return relation && (!relation.type || String(relation.type).toUpperCase() === 'REFERENCE')
  }

  function buildMemoReactionElement(memoId) {
    if (!config.reactions) return null
    if (!window.customElements || !customElements.get('emoji-reaction')) {
      if (!state.reactionWarningShown) {
        console.warn('[Rocky Memos] Reactions are enabled, but the emoji-reaction component is unavailable.')
        state.reactionWarningShown = true
      }
      return null
    }
    const reaction = document.createElement('emoji-reaction')
    reaction.setAttribute('endpoint', config.reactionEndpoint || defaults.reactionEndpoint)
    reaction.setAttribute('target-id', memoReactionTarget(memoId))
    reaction.setAttribute('aria-label', '对此条随想作出反馈')
    return reaction
  }

  function memoReactionTarget(memoId) {
    let instance = 'memos'
    try { instance = new URL(config.memos).hostname } catch (error) {}
    return '/memos/' + instance + '/' + memoId
  }

  async function buildRelationPreview(memo) {
    const relations = outgoingRelations(memo).map(function (memoId) {
      return { memoId: memoId, direction: 'outgoing' }
    }).concat(incomingRelations(memo).map(function (memoId) {
      return { memoId: memoId, direction: 'incoming' }
    }))
    if (!relations.length) return null
    const container = document.createElement('div')
    container.className = 'bb-relations'
    container.setAttribute('aria-label', '关联随想')

    const previews = await Promise.all(relations.map(async function (relation) {
      const relatedMemo = await getRelatedMemo(relation.memoId)
      const excerptText = relationExcerpt(relatedMemo)
      const link = document.createElement('a')
      link.className = 'bb-relation-preview bb-relation-' + relation.direction
      link.href = memoDetailUrl(relation.memoId)
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      link.title = relation.direction === 'incoming' ? '查看引用此随想的内容' : '查看被引用的随想'
      link.setAttribute('aria-label', link.title + '：' + excerptText)

      const icon = document.createElement('i')
      icon.className = relation.direction === 'incoming' ? 'ri-share-forward-line' : 'ri-link'
      icon.setAttribute('aria-hidden', 'true')
      const excerpt = document.createElement('span')
      excerpt.className = 'bb-relation-excerpt'
      excerpt.textContent = excerptText
      link.append(icon, excerpt)
      return link
    }))
    container.append(...previews)
    return container
  }

  async function getRelatedMemo(id) {
    if (!Number.isSafeInteger(id) || id < 1) return null
    if (memoCache.has(id)) return memoCache.get(id)
    if (!pendingRelations.has(id)) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 5000)
      pendingRelations.set(id, requestJson(endpoint('memo/' + id), false, controller.signal).then(memo => {
        memoCache.set(id, memo)
        return memo
      }).catch(() => null).finally(() => {
        clearTimeout(timer)
        pendingRelations.delete(id)
      }))
    }
    return pendingRelations.get(id)
  }

  function relationExcerpt(memo) {
    if (!memo) return '关联内容暂时无法读取'
    const markdown = String(memo.content || '').trim()
    if (!markdown) return Array.isArray(memo.resourceList) && memo.resourceList.length ? '包含附件的随想' : '这条随想没有文字内容'
    const template = document.createElement('template')
    if (window.marked && typeof window.marked.parse === 'function') template.innerHTML = window.marked.parse(markdown, { gfm: true, breaks: false })
    else template.textContent = markdown
    sanitizeMarkdown(template.content)
    const plain = (template.content.textContent || '').replace(/\s+/g, ' ').trim()
    const characters = Array.from(plain)
    return characters.length > 82 ? characters.slice(0, 82).join('') + '…' : plain
  }

  function enhanceContent() {
    if (window.ViewImage && typeof window.ViewImage.init === 'function') window.ViewImage.init('.bb-cont img, .bb-resources img, .db-card img')
    if (window.Lately && typeof window.Lately.init === 'function') window.Lately.init({ target: '.datatime' })
    if (window.lazyLoadInstance && typeof window.lazyLoadInstance.update === 'function') window.lazyLoadInstance.update()
  }

  function ensureLoadButton() {
    let load = document.querySelector('.bb-load')
    if (state.finished) { if (load) load.remove(); return }
    if (!load) {
      load = document.createElement('div'); load.className = 'bb-load'
      const button = document.createElement('button'); button.className = 'load-btn button-load'; button.type = 'button'; button.textContent = '加载更多'; button.addEventListener('click', loadNextPage)
      load.appendChild(button); root.insertAdjacentElement('afterend', load)
    }
  }

  function setLoadButton(loading) {
    const button = document.querySelector('.button-load')
    if (button) { button.disabled = loading; button.textContent = loading ? '加载中…' : state.failed ? '加载失败，点击重试' : '加载更多' }
  }
  function showLoadError(error) {
    console.error('[Rocky Memos] Unable to load more.', error)
    const button = document.querySelector('.button-load'); if (button) button.textContent = '加载失败，点击重试'
  }
  function removeLoader() { const loader = root.querySelector('.loader'); if (loader) loader.remove() }
  function loadingMarkup() { return '<div class="loader" role="status"><span class="sr-only">正在加载随想</span><svg class="circular" viewBox="25 25 50 50" aria-hidden="true"><circle class="path" cx="50" cy="50" r="20" fill="none" stroke-width="2"></circle></svg></div>' }

  function renderError(message, error) {
    console.error('[Rocky Memos] ' + message, error)
    root.setAttribute('aria-busy', 'false')
    root.innerHTML = '<div class="bb-error" role="alert"><p>' + message + '</p><button type="button" class="bb-retry">重新加载</button></div>'
    root.querySelector('.bb-retry').addEventListener('click', function () {
      state.offset = 0; state.finished = false; root.setAttribute('aria-busy', 'true'); root.innerHTML = loadingMarkup(); start()
    })
  }

  function injectStyles() {
    if (document.getElementById('rocky-memos-styles')) return
    const style = document.createElement('style'); style.id = 'rocky-memos-styles'
    style.textContent = `
/* Inline excerpt emphasis follows the paragraph's natural wrapping. */
#post-content .bb-excerpt {
  padding: .35rem 0;
}
#post-content .bb-excerpt .bb-excerpt-flow {
  margin: 0;
  font-size: 1rem;
  line-height: 1.9;
  white-space: pre-line;
}
#post-content .bb-excerpt-context > span {
  color: transparent;
  text-shadow: 0 0 var(--context-blur) rgba(153, 153, 153, var(--context-opacity));
}
#post-content .bb-excerpt .bb-excerpt-selected {
  display: inline;
  margin: 0;
  padding: 0;
  color: #333;
  font-size: inherit;
  font-weight: 600;
  line-height: inherit;
  background: none;
}
#post-content .bb-excerpt-notice{margin:.65rem 0 0;color:#888;font-size:.8125rem}
.dark #post-content .bb-excerpt .bb-excerpt-selected{color:#ccc}
@media(prefers-color-scheme:dark){#post-content .bb-excerpt .bb-excerpt-selected{color:#ccc}}


#post-content .bb-article-reference{margin:1.5rem 0}#post-content .bb-article-reference .bb-item{margin:0}#post-content .bb-article-reference .bb-info{display:block;padding:0;border:0;background:none;text-align:left}#post-content .bb-article-reference .bb-info a{color:inherit;font-size:inherit;border:0}#post-content .bb-reference-heading{margin:1rem 0 .55rem;font-weight:600;line-height:1.45}#post-content .bb-reference-h1{font-size:1.55rem}#post-content .bb-reference-h2{font-size:1.4rem}#post-content .bb-reference-h3{font-size:1.25rem}#post-content .bb-reference-h4,#post-content .bb-reference-h5,#post-content .bb-reference-h6{font-size:1.1rem}

#memos{margin-top:1rem;width:auto!important}.bb-timeline ul.bb-list-ul{margin:0;padding:1.25rem}.bb-timeline ul.bb-list-ul>li{margin:0 0 1.25rem;list-style:none}.bb-timeline ul.bb-list-ul>li::before{content:none}.bb-timeline .bb-item{padding:.8rem 1rem;border:1px solid rgba(0,0,0,.125);border-radius:.5rem;background:rgb(250,249,247);box-shadow:0 6px 14px rgba(0,0,0,.04);font-size:16px}.bb-cont{overflow-wrap:anywhere}.bb-cont>:first-child{margin-top:0}.bb-cont>:last-child{margin-bottom:0}.bb-cont p{margin:0 0 .7rem;letter-spacing:.02em;line-height:1.75}.bb-cont ul,.bb-cont ol{margin:.5rem 0 .75rem;padding-left:1.6rem}.bb-cont li{margin:.25rem 0;list-style:revert}.bb-cont li::before{content:none}.bb-cont .task-list-item{list-style:none}.bb-cont input[type=checkbox]{margin:0 .5rem 0 -1.4rem;accent-color:#0f61ff}.bb-cont h1,.bb-cont h2,.bb-cont h3,.bb-cont h4,.bb-cont h5,.bb-cont h6{margin:1rem 0 .55rem;color:#333;font-weight:600;line-height:1.45}.bb-cont h1{font-size:1.55rem}.bb-cont h2{font-size:1.4rem}.bb-cont h3{font-size:1.25rem}.bb-cont h4,.bb-cont h5,.bb-cont h6{font-size:1.1rem}.bb-cont blockquote{position:relative;margin:.75rem 0;padding:.35rem 1rem .35rem 2.25rem;border:0;border-radius:0 .35rem .35rem 0;background:rgba(0,0,0,.035);font-family:KaiTi,STKaiti,STFangsong,serif}.bb-cont blockquote::before{position:absolute;top:.2rem;left:.7rem;content:'“';color:#999;font:700 28px/1.4 Georgia,serif}.bb-cont a,.bb-relations a{border-bottom:.2rem solid rgba(15,97,255,.1);color:#0f61ff;text-decoration:none}.bb-cont a:hover,.bb-relations a:hover{border-color:rgba(15,97,255,.5)}.bb-cont code{padding:.1em .35em;border-radius:.25rem;background:rgba(0,0,0,.06);font-size:.9em}.bb-cont pre{position:relative;margin:.75rem 0;padding:1rem;overflow:auto;border-radius:.4rem;background:#282c34;color:#abb2bf;line-height:1.55;tab-size:2}.bb-cont pre code{padding:0;background:transparent;color:inherit;white-space:pre}.bb-cont pre[data-language]::before{position:absolute;top:.3rem;right:.55rem;content:attr(data-language);color:#777;font:11px monospace}.bb-table-wrap{max-width:100%;margin:.75rem 0;overflow-x:auto;border:1px solid rgba(0,0,0,.1);border-radius:.4rem}.bb-table-wrap table{width:100%;border-collapse:collapse}.bb-table-wrap th,.bb-table-wrap td{padding:.55rem .7rem;border:1px solid rgba(0,0,0,.08);text-align:left;white-space:nowrap}.bb-table-wrap th{background:rgba(0,0,0,.045)}.tag-span{display:inline-block;margin:.15rem .25rem .15rem 0;padding:.08rem .5rem;border-radius:999px;background:rgba(15,97,255,.08);color:#0f61ff;font-size:.9em}.bb-markdown-image{margin:.75rem 0;text-align:center}.bb-markdown-image img{display:block;max-width:100%;max-height:70vh;margin:auto;border-radius:.35rem;cursor:zoom-in}.bb-markdown-image figcaption{margin-top:.35rem;color:#888;font-size:.85rem}.bb-info{margin-top:.7rem;color:#888;font-size:14px}.bb-load{margin:1rem auto;text-align:center}.bb-load button,.bb-retry{padding:.65rem 1.25rem;border:1px solid #d1d5db;border-radius:4px;background:#f3f4f6;color:#333;cursor:pointer}.bb-load button:disabled{cursor:wait;opacity:.65}.resimg{display:flex;flex-wrap:wrap;gap:4px;margin:.7rem 0}.resimg figure{margin:0}.resimg img{display:block;max-width:100%;max-height:70vh;border-radius:4px;cursor:zoom-in}.resimg.grid{display:grid;width:min(100%,680px);grid-template-columns:repeat(2,minmax(0,1fr))}.resimg.grid figure{position:relative;padding-top:100%;height:0}.resimg.grid img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}.resimg.grid-3{grid-template-columns:repeat(3,minmax(0,1fr))}.bb-resources audio{width:100%}.video-wrapper{position:relative;width:100%;margin:.7rem 0;padding-bottom:56.25%;height:0}.video-wrapper video{position:absolute;inset:0;width:100%;height:100%}.bb-source{display:flex;flex-wrap:wrap;gap:.45rem}.bb-source a{padding:.2rem .6rem;border:0;border-radius:.3rem;background:#3b3d42;color:#fafafa}#bb-footer,.bb-empty,.bb-error{margin:1rem auto;text-align:center}.bb-allnums,.bb-empty,.bb-error{color:#888}.bb-memo-frame{width:100%;height:100vh;border:0}.loader{position:relative;width:64px;margin:3rem auto}.loader::before{display:block;padding-top:100%;content:''}.circular{position:absolute;inset:0;width:100%;height:100%;animation:bb-rotate 2s linear infinite}.path{animation:bb-dash 1.5s ease-in-out infinite;stroke:#0f61ff;stroke-dasharray:1,200}@keyframes bb-rotate{to{transform:rotate(360deg)}}@keyframes bb-dash{50%{stroke-dasharray:89,200;stroke-dashoffset:-35px}100%{stroke-dasharray:89,200;stroke-dashoffset:-124px}}.sr-only{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0,0,0,0)}.db-card{margin:-.8rem -1rem .8rem;border-bottom:1px solid #eaeaea}.db-card-subject{position:relative;display:flex;padding:12px}.db-card-post{flex:0 0 96px;margin-right:15px}.db-card-post img{width:96px!important;height:96px!important;border-radius:4px;object-fit:cover}.db-card-content{min-width:0}.db-card-title{font-size:18px}.db-card-abstract{max-height:3rem;overflow:hidden;font-size:14px}.db-card-cate{position:absolute;top:0;right:0;padding:1px 8px;border-radius:0 .5rem 0 .5rem;background:#f99b01;color:#111;font-size:small}.rating{display:flex;align-items:center;font-size:14px}.allstardark{position:relative;width:80px;height:16px;margin-right:8px;background:#ddd;mask:repeating-linear-gradient(90deg,#000 0 12px,transparent 12px 16px)}.allstarlight{position:absolute;inset:0 auto 0 0;background:#f99b01}@media(max-width:640px){.bb-timeline ul.bb-list-ul{padding:.75rem}.bb-timeline .bb-item{padding:.7rem .8rem}.resimg.grid-3{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(prefers-color-scheme:dark){.bb-timeline .bb-item{border-color:#3b3d42;background:#333;box-shadow:none}.bb-cont h1,.bb-cont h2,.bb-cont h3,.bb-cont h4,.bb-cont h5,.bb-cont h6{color:#ccc}.bb-cont blockquote{background:rgba(255,255,255,.04)}.bb-cont a,.bb-relations a,.tag-span{color:#81a5f8}.tag-span{background:rgba(129,165,248,.1)}.bb-cont code{background:rgba(255,255,255,.08)}.bb-load button,.bb-retry{border-color:#5a5a5a;background:#4a4a4a;color:#eee}.db-card{border-color:rgba(0,0,0,.125)}}@media(prefers-reduced-motion:reduce){.circular,.path{animation:none}}
.bb-cont:empty{display:none}.bb-image-only{position:relative;width:100%;margin:0;overflow:hidden}.bb-image-only .bb-image-carousel{display:flex;flex-wrap:nowrap;gap:0;width:100%;margin:0;padding:0;overflow-x:auto;overflow-y:hidden;overscroll-behavior-x:contain;scroll-snap-type:x mandatory;scrollbar-width:none;-ms-overflow-style:none;-webkit-overflow-scrolling:touch}.bb-image-only .bb-image-carousel::-webkit-scrollbar{display:none;width:0;height:0}.bb-image-only .bb-image-carousel figure{position:relative;flex:0 0 min(78%,34rem);height:clamp(15rem,48vw,25rem);margin:0;padding:0;overflow:hidden;scroll-snap-align:center;scroll-snap-stop:always;background:#e5e5e5}.bb-image-only .bb-image-carousel figure:only-child{flex-basis:100%}.bb-image-only .bb-image-carousel figure:first-child{scroll-snap-align:start}.bb-image-only .bb-image-carousel img{position:absolute;inset:-2%;display:block;width:104%;max-width:none;height:104%;max-height:none;margin:0;border:0;border-radius:0;object-fit:cover;transform:scale(1.025);cursor:zoom-in}.bb-image-only .bb-image-carousel figure::after{position:absolute;inset:0;content:'';background:linear-gradient(180deg,rgba(18,18,18,.015),rgba(18,18,18,.13));pointer-events:none}.bb-image-indicator{position:absolute;top:.75rem;left:.75rem;z-index:2;display:flex;height:2rem;padding:0 .75rem;align-items:center;gap:.44rem;background:rgba(250,249,247,.88);border:1px solid rgba(234,234,234,.92);border-radius:9999px;box-shadow:0 2px 8px rgba(0,0,0,.1);pointer-events:none;backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px)}.bb-image-indicator i{display:block;flex:0 0 .5rem;width:.5rem;height:2px;background:#9ca3af;border-radius:2px;opacity:.9;transition:flex-basis .3s cubic-bezier(.16,1,.3,1),width .3s cubic-bezier(.16,1,.3,1),background-color .25s ease,opacity .25s ease}.bb-image-indicator i.is-active{flex-basis:1.125rem;width:1.125rem;background:#333;opacity:1}.bb-image-only+.bb-info{margin-top:.7rem}@media(prefers-color-scheme:dark){.bb-image-only .bb-image-carousel figure{background:#444}.bb-image-indicator{background:rgba(51,51,51,.88);border-color:rgba(102,102,102,.9);box-shadow:0 2px 8px rgba(0,0,0,.28)}.bb-image-indicator i{background:#8a8a8a;opacity:.9}.bb-image-indicator i.is-active{background:#f1f1f1}}@media(max-width:640px){.bb-image-only .bb-image-carousel figure{flex-basis:84%;height:clamp(14rem,72vw,21rem)}.bb-image-only .bb-image-carousel figure:only-child{flex-basis:100%}.bb-image-indicator{top:.625rem;left:.625rem}}@media(prefers-reduced-motion:reduce){.bb-image-indicator i{transition:none}}
.bb-relations{display:flex;flex-direction:column;align-items:flex-start;gap:.35rem;margin-top:.65rem}.bb-relations a.bb-relation-preview{display:inline-flex;align-items:center;box-sizing:border-box;max-width:100%;padding:.18rem .55rem;border:1px solid rgba(0,0,0,.11);border-radius:.35rem;background:rgba(255,255,255,.45);color:#777;text-decoration:none;font-size:13px;line-height:1.45;transition:border-color .2s,background-color .2s,color .2s}.bb-relations a.bb-relation-preview:hover{border-color:rgba(15,97,255,.28);background:rgba(15,97,255,.04);color:#555}.bb-relation-preview i{flex:0 0 auto;margin-right:.3rem;color:#999;font-size:14px}.bb-relation-excerpt{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bb-reactions{display:flex;flex-wrap:wrap;align-items:center;gap:.4rem;margin-top:.75rem}.bb-reaction{display:inline-flex;align-items:center;justify-content:center;min-width:3.05rem;height:1.8rem;padding:0 .55rem;border:1px solid rgba(0,0,0,.12);border-radius:999px;background:rgba(255,255,255,.55);color:#777;font:inherit;font-size:13px;line-height:1;cursor:pointer;box-shadow:none;transition:transform .16s ease,background-color .16s ease,border-color .16s ease,color .16s ease}.bb-reaction:hover:not(:disabled),.bb-reaction:focus-visible{border-color:rgba(0,0,0,.22);background:#fff;color:#444}.bb-reaction:focus-visible{outline:2px solid rgba(15,97,255,.34);outline-offset:2px}.bb-reaction-emoji{font-size:15px;line-height:1}.bb-reaction-count{min-width:.8em;margin-left:.32rem;font-variant-numeric:tabular-nums}.bb-reaction.is-reacted{border-color:rgba(255,190,0,.58);background:rgba(255,214,2,.14);color:#665100;cursor:default}.bb-reaction:disabled:not(.is-reacted){cursor:wait;opacity:.55}.bb-reaction.is-loading{opacity:.7}.bb-reaction.is-bouncing{animation:bb-reaction-bounce .34s ease}@keyframes bb-reaction-bounce{0%,100%{transform:scale(1)}45%{transform:scale(1.13)}}.bb-timeline a.db-card{display:block;color:inherit;text-decoration:none;border-bottom:1px solid #eaeaea;transition:background-color .2s ease}.bb-timeline a.db-card:hover,.bb-timeline a.db-card:focus-visible{color:inherit;text-decoration:none;border-bottom-color:#eaeaea;background:rgba(0,0,0,.025)}.bb-timeline a.db-card:focus-visible{outline:2px solid rgba(15,97,255,.45);outline-offset:-2px}.db-card-title{color:inherit}.rating .allstardark{position:relative;display:inline-block;width:auto;height:auto;margin-right:.5rem;background:none;mask:none;-webkit-mask:none;color:#d4d4d4;font:15px/1 Arial,sans-serif;letter-spacing:1px;white-space:nowrap}.rating .allstarlight{position:absolute;top:0;bottom:auto;left:0;display:block;height:1em;overflow:hidden;background:none;color:#f99b01;line-height:1;white-space:nowrap}.rating_nums{color:#777;font-size:13px;line-height:1}@media(prefers-color-scheme:dark){.bb-relations a.bb-relation-preview{border-color:rgba(255,255,255,.13);background:rgba(255,255,255,.035);color:#aaa}.bb-relations a.bb-relation-preview:hover{border-color:rgba(129,165,248,.35);background:rgba(129,165,248,.07);color:#ccc}.bb-relation-preview i{color:#999}.bb-reaction{border-color:rgba(255,255,255,.13);background:rgba(255,255,255,.035);color:#aaa}.bb-reaction:hover:not(:disabled),.bb-reaction:focus-visible{border-color:rgba(255,255,255,.25);background:rgba(255,255,255,.075);color:#ddd}.bb-reaction.is-reacted{border-color:rgba(255,214,2,.42);background:rgba(255,214,2,.09);color:#e4cf70}.bb-timeline a.db-card{border-bottom-color:rgba(0,0,0,.125)}.bb-timeline a.db-card:hover,.bb-timeline a.db-card:focus-visible{border-bottom-color:rgba(0,0,0,.125);background:rgba(255,255,255,.035)}.db-card-title{color:inherit}.rating .allstardark{color:#666}.rating_nums{color:#aaa}}@media(max-width:640px){.bb-relations a.bb-relation-preview{width:100%}.bb-reactions{gap:.35rem}.bb-reaction{min-width:2.85rem;padding:0 .45rem}}@media(prefers-reduced-motion:reduce){.bb-reaction{transition:none}.bb-reaction.is-bouncing{animation:none}}
.bb-image-only .bb-image-carousel.is-single{display:block;overflow:visible;scroll-snap-type:none}.bb-image-only .bb-image-carousel.is-single figure{display:flex;width:100%;height:auto;min-height:0;align-items:center;justify-content:center;overflow:visible;background:transparent}.bb-image-only .bb-image-carousel.is-single img{position:static;inset:auto;width:auto;max-width:100%;height:auto;max-height:70vh;margin:0 auto;object-fit:contain;transform:none}.bb-image-only .bb-image-carousel.is-single figure::after{content:none}@media(max-width:640px){.bb-image-only .bb-image-carousel.is-single figure{height:auto}.bb-image-only .bb-image-carousel.is-single img{max-height:72vh}}
.bb-apple-music-embed{display:block;width:100%;max-width:660px;height:150px;margin:.75rem auto;overflow:hidden;background:transparent;border:0}
.bb-cont ol{list-style-type:decimal;list-style-position:outside}.bb-cont ul{list-style-type:disc;list-style-position:outside}.bb-cont ol ol{list-style-type:lower-alpha}.bb-cont ol ol ol{list-style-type:lower-roman}.bb-cont ul ul{list-style-type:circle}.bb-cont ul ul ul{list-style-type:square}.bb-cont ol ol,.bb-cont ol ul,.bb-cont ul ol,.bb-cont ul ul{margin:.3rem 0 .3rem;padding-left:1.4rem}.bb-cont li{display:list-item}.bb-cont li::marker{color:#777;font-variant-numeric:tabular-nums}.bb-cont li>p{margin:.25rem 0}.bb-cont .contains-task-list{list-style:none}.bb-cont .contains-task-list>.task-list-item{display:list-item;list-style:none}@media(prefers-color-scheme:dark){.bb-cont li::marker{color:#aaa}}
.bb-cont a.bb-github-card{position:relative;display:flex;min-height:7rem;margin:.75rem 0;padding:.85rem 1rem;align-items:center;overflow:hidden;color:#333!important;text-decoration:none!important;background:rgba(255,255,255,.48);border:1px solid rgba(0,0,0,.12)!important;border-radius:.5rem;box-shadow:0 4px 12px rgba(0,0,0,.035);transition:background-color .18s ease,border-color .18s ease,box-shadow .18s ease}.bb-cont a.bb-github-card:hover,.bb-cont a.bb-github-card:focus-visible{color:#222!important;background:rgba(255,255,255,.78);border-color:rgba(0,0,0,.22)!important;box-shadow:0 6px 16px rgba(0,0,0,.07)}.bb-cont a.bb-github-card:focus-visible{outline:2px solid rgba(15,97,255,.4);outline-offset:2px}.bb-github-content{display:flex;min-width:0;flex:1;flex-direction:column}.bb-github-heading{display:flex;min-width:0;align-items:center;gap:.45rem}.bb-github-heading>i{flex:0 0 auto;font-size:1.2rem}.bb-github-title{min-width:0;overflow:hidden;font-size:1rem;font-weight:600;line-height:1.4;text-overflow:ellipsis;white-space:nowrap}.bb-github-description{display:-webkit-box;margin-top:.35rem;overflow:hidden;color:#666;font-size:.875rem;line-height:1.5;-webkit-box-orient:vertical;-webkit-line-clamp:2}.bb-github-meta{margin-top:.5rem;color:#888;font-size:.75rem;line-height:1.2}.bb-github-image{flex:0 0 8.5rem;width:8.5rem;height:5.5rem;margin-right:1rem;border-radius:.35rem;object-fit:cover}.bb-github-arrow{position:absolute;top:.55rem;right:.6rem;display:grid;width:1.55rem;height:1.55rem;place-items:center;color:#777;background:rgba(250,249,247,.82);border-radius:9999px;font-size:.9rem;backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px)}@media(prefers-color-scheme:dark){.bb-cont a.bb-github-card{color:#ddd!important;background:rgba(255,255,255,.035);border-color:rgba(255,255,255,.13)!important;box-shadow:none}.bb-cont a.bb-github-card:hover,.bb-cont a.bb-github-card:focus-visible{color:#f1f1f1!important;background:rgba(255,255,255,.075);border-color:rgba(255,255,255,.25)!important;box-shadow:none}.bb-github-description{color:#aaa}.bb-github-meta{color:#888}.bb-github-arrow{color:#ccc;background:rgba(51,51,51,.82)}}@media(max-width:640px){.bb-cont a.bb-github-card{min-height:6.25rem;padding:.75rem}.bb-github-image{flex-basis:6.5rem;width:6.5rem;height:4.5rem;margin-right:.7rem}.bb-github-description{-webkit-line-clamp:2}.bb-github-arrow{top:.4rem;right:.45rem}}
.bb-cont a.bb-github-card img.bb-github-image{margin:0 1.15rem 0 0}@media(max-width:640px){.bb-cont a.bb-github-card img.bb-github-image{margin:0 .8rem 0 0}}
.bb-cont a.bb-github-card img.bb-github-avatar{flex:0 0 3.5rem;width:3.5rem;height:3.5rem;border-radius:50%}
.bb-cont a.bb-github-card .bb-github-title{white-space:normal;overflow-wrap:anywhere}
@media(max-width:540px){.bb-cont a.bb-github-card img.bb-github-avatar{display:none}}
`
    document.head.appendChild(style)
  }
})()
