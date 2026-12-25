(function () {
  'use strict';

  const categoryIndex = document.querySelector('[data-category-index]');
  if (categoryIndex) {
    const groups = Array.from(categoryIndex.querySelectorAll('[data-category-group]'));
    const links = categoryIndex.querySelectorAll('[data-category-link]');

    function hrefId(hash) {
      try {
        return decodeURIComponent(hash.slice(1));
      } catch (error) {
        return '';
      }
    }

    function showCategory() {
      const selectedId = hrefId(window.location.hash);
      const selected = groups.find((group) => group.id === selectedId);
      groups.forEach((group) => { group.hidden = Boolean(selected && group !== selected); });
      links.forEach((link) => {
        if (hrefId(link.hash) === (selected ? selected.id : 'all-categories')) {
          link.setAttribute('aria-current', 'location');
        } else {
          link.removeAttribute('aria-current');
        }
      });
      if (selected) selected.scrollIntoView({ block: 'start' });
    }

    window.addEventListener('hashchange', showCategory);
    showCategory();
  }
}());
