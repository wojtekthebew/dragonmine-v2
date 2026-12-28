/* DragonMine v2 — Inline Monochrome Geometric Icon Library */
(function(global) {
  'use strict';

  var ICONS = {
    home:
      '<path d="M3.5 10.5 12 3.8l8.5 6.7"/>' +
      '<path d="M6 9.8V19.5a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V9.8"/>' +
      '<path d="M10 20.5V15a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v5.5"/>',
    scenes:
      '<rect x="3" y="4.5" width="18" height="15" rx="3"/>' +
      '<circle cx="8.5" cy="9.5" r="1.4"/>' +
      '<path d="M3.8 17.5 8.5 13a1 1 0 0 1 1.4 0l2.1 2 3-3.1a1 1 0 0 1 1.4 0l4.1 4.1"/>',
    words:
      '<path d="M12 6.5c-1.8-1.4-4.4-2-7.5-1.6a1 1 0 0 0-.9 1v12.2a1 1 0 0 0 1.1 1c2.8-.4 5.4.2 7.3 1.4 1.9-1.2 4.5-1.8 7.3-1.4a1 1 0 0 0 1.1-1V5.9a1 1 0 0 0-.9-1c-3.1-.4-5.7.2-7.5 1.6Z"/>' +
      '<path d="M12 6.5v14"/>' +
      '<path d="M6.8 9.8h2.6M6.8 13h2.6M14.6 9.8h2.6M14.6 13h2.6"/>',
    sentences:
      '<path d="M5.5 5h13A2.5 2.5 0 0 1 21 7.5V15a2.5 2.5 0 0 1-2.5 2.5H10l-4.2 3.3a.5.5 0 0 1-.8-.4v-2.9A2.5 2.5 0 0 1 3 15V7.5A2.5 2.5 0 0 1 5.5 5Z"/>' +
      '<path d="M8 9.8h8M8 13.3h5"/>',
    collections:
      '<path d="M6.5 7.5V6A1.5 1.5 0 0 1 8 4.5h8A1.5 1.5 0 0 1 17.5 6v1.5"/>' +
      '<rect x="3.5" y="7.5" width="17" height="12" rx="2.5"/>' +
      '<path d="M9 13h6"/>',
    mine:
      '<path d="M4 8.5V6a2 2 0 0 1 2-2h2.5M15.5 4H18a2 2 0 0 1 2 2v2.5M20 15.5V18a2 2 0 0 1-2 2h-2.5M8.5 20H6a2 2 0 0 1-2-2v-2.5"/>' +
      '<path d="M12 7.5c.35 2.4 2.1 4.15 4.5 4.5-2.4.35-4.15 2.1-4.5 4.5-.35-2.4-2.1-4.15-4.5-4.5 2.4-.35 4.15-2.1 4.5-4.5Z"/>',
    search:
      '<circle cx="11" cy="11" r="6.5"/>' +
      '<path d="m16 16 4 4"/>',
    settings:
      '<path d="M4 7h3.5M11.5 7H20M4 12h8.5M16.5 12H20M4 17h2M10 17h10"/>' +
      '<circle cx="9.5" cy="7" r="2"/>' +
      '<circle cx="14.5" cy="12" r="2"/>' +
      '<circle cx="8" cy="17" r="2"/>',
    flame:
      '<path d="M12 2.8c.9 2.9 4.6 5.2 5.4 9.1.7 3.7-1.6 8.3-5.4 8.3s-6.1-4.6-5.4-8.3c.3-1.6 1-3 2-4.2.1 1.4.8 2.4 1.6 2.9-.5-2.6.2-5.4 1.8-7.8Z"/>' +
      '<path d="M12 20.2c-1.5 0-2.5-1.2-2.5-2.6 0-1.6 1.2-2.8 2.5-4.1 1.3 1.3 2.5 2.5 2.5 4.1 0 1.4-1 2.6-2.5 2.6Z"/>',
    volume:
      '<path d="M11 5.5 6.5 9H4a1 1 0 0 0-1 1v4a1 1 0 0 0 1 1h2.5L11 18.5a.6.6 0 0 0 1-.45V5.95a.6.6 0 0 0-1-.45Z"/>' +
      '<path d="M15.4 9.2a4 4 0 0 1 0 5.6"/>' +
      '<path d="M18.2 6.8a7.6 7.6 0 0 1 0 10.4"/>',
    play:
      '<path d="M7.5 5.4c0-.8.9-1.3 1.6-.85l10.2 6.6c.6.4.6 1.3 0 1.7l-10.2 6.6c-.7.45-1.6-.05-1.6-.85Z" fill="currentColor" stroke="none"/>',
    copy:
      '<rect x="9" y="9" width="11" height="11" rx="2.2"/>' +
      '<path d="M15 9V6.2A2.2 2.2 0 0 0 12.8 4H6.2A2.2 2.2 0 0 0 4 6.2v6.6A2.2 2.2 0 0 0 6.2 15H9"/>',
    edit:
      '<path d="M4.5 19.5h3.2l10.6-10.6a1.8 1.8 0 0 0 0-2.6l-.6-.6a1.8 1.8 0 0 0-2.6 0L4.5 16.3Z"/>' +
      '<path d="m13.2 7.6 3.2 3.2"/>',
    export:
      '<path d="M12 15.5V4.5"/>' +
      '<path d="m7.8 8.7 4.2-4.2 4.2 4.2"/>' +
      '<path d="M4.5 14.5v3A2.5 2.5 0 0 0 7 20h10a2.5 2.5 0 0 0 2.5-2.5v-3"/>',
    ocr:
      '<path d="M4 8.5V6a2 2 0 0 1 2-2h2.5M15.5 4H18a2 2 0 0 1 2 2v2.5M20 15.5V18a2 2 0 0 1-2 2h-2.5M8.5 20H6a2 2 0 0 1-2-2v-2.5"/>' +
      '<path d="M8 10h8M8 14h5.5"/>',
    carousel:
      '<rect x="6" y="6.5" width="12" height="11" rx="2"/>' +
      '<path d="M3.2 9.2v5.6M20.8 9.2v5.6"/>',
    grid:
      '<rect x="4" y="4" width="6.5" height="6.5" rx="1.6"/>' +
      '<rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6"/>' +
      '<rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6"/>' +
      '<rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.6"/>',
    list:
      '<path d="M4.5 7h15M4.5 12h11.5M4.5 17h14"/>',
    back:
      '<path d="m14.5 5.5-6.5 6.5 6.5 6.5"/>',
    close:
      '<path d="m6.5 6.5 11 11M17.5 6.5l-11 11"/>',
    ext:
      '<path d="M7 17 17 7"/>' +
      '<path d="M8.5 7H17v8.5"/>',
    arrowRight:
      '<path d="M5 12h14"/>' +
      '<path d="m13 6 6 6-6 6"/>',
    check:
      '<path d="m5 12.5 4.8 4.8L19 7"/>',
    plus:
      '<path d="M12 5v14M5 12h14"/>',
    spark:
      '<path d="M12 3.5c.6 4.4 4.1 7.9 8.5 8.5-4.4.6-7.9 4.1-8.5 8.5-.6-4.4-4.1-7.9-8.5-8.5 4.4-.6 7.9-4.1 8.5-8.5Z"/>',
    trash:
      '<path d="M4.5 7h15"/>' +
      '<path d="M9.5 7V5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v2"/>' +
      '<path d="m6.5 7 .8 11.6a2 2 0 0 0 2 1.9h5.4a2 2 0 0 0 2-1.9L17.5 7"/>' +
      '<path d="M10.2 11.2v5M13.8 11.2v5"/>',
    star:
      '<path d="m12 3.8 2.45 5.1 5.6.75-4.1 3.9 1.02 5.55L12 16.4l-4.97 2.7 1.02-5.55-4.1-3.9 5.6-.75Z"/>',
    archive:
      '<rect x="3.5" y="4.5" width="17" height="4" rx="1.2"/>' +
      '<path d="M5.2 8.5v9a2 2 0 0 0 2 2h9.6a2 2 0 0 0 2-2v-9"/>' +
      '<path d="M10 12.8h4"/>',
    target:
      '<circle cx="12" cy="12" r="7.5"/>' +
      '<circle cx="12" cy="12" r="3"/>' +
      '<circle cx="12" cy="12" r="0.7" fill="currentColor" stroke="none"/>',
    note:
      '<path d="M6.5 4h8L19 8.5V19a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19V5.5A1.5 1.5 0 0 1 6.5 4Z"/>' +
      '<path d="M14 4v4.5h5"/>' +
      '<path d="M8.5 12.5h7M8.5 16h4.5"/>'
  };

  function escAttr(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function DMIcon(name, size, cls) {
    if (!Object.prototype.hasOwnProperty.call(ICONS, name)) return '';
    var n = Number(size);
    var s = (n > 0 && isFinite(n)) ? n : 16;
    var safeCls = cls ? ' ' + escAttr(String(cls).trim()) : '';
    return '<svg class="dm-ico' + safeCls + '" width="' + s + '" height="' + s +
      '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"' +
      ' stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      ICONS[name] + '</svg>';
  }

  global.DMIcon = DMIcon;
  global.DM_ICON_NAMES = Object.freeze(Object.keys(ICONS));
})(typeof window !== 'undefined' ? window : globalThis);
