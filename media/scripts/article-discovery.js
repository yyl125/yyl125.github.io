(function () {
  const filter = document.querySelector('[data-cross-filter]');
  if (!filter) return;
  const original = document.querySelector('[data-original-list]');
  const results = filter.querySelector('section');
  const links = filter.querySelectorAll('[data-value]');
  const rows = Array.from(results.querySelectorAll('li'), node => ({
    node, labels: JSON.parse(node.dataset.labels)
  }));

  function update() {
    const value = new URLSearchParams(location.hash.slice(1)).get('filter') || '';
    let matches = 0;
    for (const { node, labels } of rows) {
      node.hidden = !labels.includes(value);
      if (!node.hidden) matches++;
    }
    for (const link of links) {
      if (link.dataset.value === value) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }
    original.hidden = Boolean(value);
    results.hidden = !value;
    results.querySelector('p').textContent = matches ? '找到 ' + matches + ' 篇文章' : '没有符合条件的文章。';
  }
  window.addEventListener('hashchange', update);
  filter.hidden = false;
  update();
}());
