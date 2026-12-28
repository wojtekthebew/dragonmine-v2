/* DragonMine v2 — Inline Monochrome Geometric Icon Library (Unified 1.55px Architectural Stroke) */
(function(global) {
  'use strict';

  var ICONS = {
    home:
      '<path d="M3.5 10.5 12 3.5l8.5 7"/>' +
      '<path d="M5.5 9.5V20h13V9.5"/>' +
      '<path d="M10 20v-5.5h4V20"/>',
    scenes:
      '<rect x="3" y="4.5" width="18" height="15"/>' +
      '<rect x="7" y="8" width="2.5" height="2.5"/>' +
      '<path d="M3 16.5 8 12l3.8 3.2L15.5 12l5.5 4.8"/>',
    words:
      '<path d="M12 6c-2-1.2-5-1.6-8.5-1.1v13.6c3.5-.5 6.5-.1 8.5 1.1 2-1.2 5-1.6 8.5-1.1V4.9c-3.5-.5-6.5-.1-8.5 1.1Z"/>' +
      '<path d="M12 6v13.6"/>' +
      '<path d="M6.5 9.5h3M6.5 12.5h3M14.5 9.5h3M14.5 12.5h3"/>',
    book:
      '<path d="M12 6c-2-1.2-5-1.6-8.5-1.1v13.6c3.5-.5 6.5-.1 8.5 1.1 2-1.2 5-1.6 8.5-1.1V4.9c-3.5-.5-6.5-.1-8.5 1.1Z"/>' +
      '<path d="M12 6v13.6"/>',
    sentences:
      '<path d="M3.5 5h17v11.5h-9l-5 4v-4h-3Z"/>' +
      '<path d="M7.5 9.5h9M7.5 12.5h5.5"/>',
    collections:
      '<rect x="3.5" y="4.5" width="17" height="4.5"/>' +
      '<path d="M5 9v10.5h14V9"/>' +
      '<path d="M9.5 13.5h5"/>',
    mine:
      '<path d="M4 8.5V4h4.5M15.5 4H20v4.5M20 15.5V20h-4.5M8.5 20H4v-4.5"/>' +
      '<path d="M12 8.5v7M8.5 12h7"/>',
    capture:
      '<path d="M4 8.5V4h4.5M15.5 4H20v4.5M20 15.5V20h-4.5M8.5 20H4v-4.5"/>' +
      '<path d="M12 8.5v7M8.5 12h7"/>',
    search:
      '<circle cx="10.5" cy="10.5" r="6"/>' +
      '<path d="m15 15 5 5"/>',
    settings:
      '<path d="M4 7h3.5M11.5 7H20M4 12h8.5M16.5 12H20M4 17h2M10 17h10"/>' +
      '<rect x="7.5" y="5" width="4" height="4"/>' +
      '<rect x="12.5" y="10" width="4" height="4"/>' +
      '<rect x="6" y="15" width="4" height="4"/>',
    sliders:
      '<path d="M4 7h3.5M11.5 7H20M4 12h8.5M16.5 12H20M4 17h2M10 17h10"/>' +
      '<rect x="7.5" y="5" width="4" height="4"/>' +
      '<rect x="12.5" y="10" width="4" height="4"/>' +
      '<rect x="6" y="15" width="4" height="4"/>',
    moon:
      '<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10Z"/>',
    sun:
      '<circle cx="12" cy="12" r="4"/>' +
      '<path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1"/>',
    flame:
      '<path d="M12 3c1 2.8 4.6 5.1 5.4 9 .7 3.7-1.6 8.2-5.4 8.2s-6.1-4.5-5.4-8.2c.3-1.6 1-3 2-4.2.1 1.4.8 2.4 1.6 2.9-.5-2.6.2-5.3 1.8-7.7Z"/>',
    volume:
      '<path d="M10.5 5.5 6 9H3v6h3l4.5 3.5Z"/>' +
      '<path d="M14.5 9.2a4 4 0 0 1 0 5.6"/>' +
      '<path d="M17.5 6.8a7.8 7.8 0 0 1 0 10.4"/>',
    play:
      '<path d="M7.5 5.5 18 12l-10.5 6.5Z" fill="currentColor" stroke="none"/>',
    copy:
      '<rect x="9" y="9" width="11" height="11"/>' +
      '<path d="M15 9V4H4v11h5"/>',
    edit:
      '<path d="M4.5 19.5h3.2L18.5 8.7l-3.2-3.2L4.5 16.3Z"/>' +
      '<path d="m13.2 7.6 3.2 3.2"/>',
    export:
      '<path d="M12 15.5V4"/>' +
      '<path d="m7.5 8.5 4.5-4.5 4.5 4.5"/>' +
      '<path d="M4 15v4.5h16V15"/>',
    ocr:
      '<path d="M4 8.5V4h4.5M15.5 4H20v4.5M20 15.5V20h-4.5M8.5 20H4v-4.5"/>' +
      '<path d="M8 10h8M8 14h5.5"/>',
    carousel:
      '<rect x="6" y="6.5" width="12" height="11"/>' +
      '<path d="M3 9v6M21 9v6"/>',
    grid:
      '<rect x="3.5" y="3.5" width="7" height="7"/>' +
      '<rect x="13.5" y="3.5" width="7" height="7"/>' +
      '<rect x="3.5" y="13.5" width="7" height="7"/>' +
      '<rect x="13.5" y="13.5" width="7" height="7"/>',
    list:
      '<path d="M4 6.5h16M4 12h12M4 17.5h15"/>',
    back:
      '<path d="M14.5 5 7.5 12l7 7"/>',
    close:
      '<path d="m6 6 12 12M18 6 6 18"/>',
    ext:
      '<path d="M7 17 17 7M9 7h8v8"/>',
    arrowRight:
      '<path d="M4.5 12h15"/>' +
      '<path d="m13.5 6 6 6-6 6"/>',
    chevronDown:
      '<path d="m6 9 6 6 6-6"/>',
    check:
      '<path d="m4.5 12.5 5 5L19.5 7"/>',
    plus:
      '<path d="M12 4.5v15M4.5 12h15"/>',
    shuffle:
      '<path d="M4 7h4l8 10h4"/>' +
      '<path d="M4 17h4l2-2.5M14 9.5 16 7h4"/>' +
      '<path d="m17.5 4.5 2.5 2.5-2.5 2.5M17.5 14.5 20 17l-2.5 2.5"/>',
    eye:
      '<path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z"/>' +
      '<circle cx="12" cy="12" r="2.75"/>',
    eyeOff:
      '<path d="M3.5 3.5 20.5 20.5"/>' +
      '<path d="M9.9 5.7A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-3.1 4.1"/>' +
      '<path d="M6.1 6.7A16.8 16.8 0 0 0 2.5 12s3.5 6.5 9.5 6.5a9.4 9.4 0 0 0 4.3-1"/>' +
      '<path d="M10.1 10.1a2.75 2.75 0 0 0 3.8 3.8"/>',
    spark:
      '<path d="M12 3.5c.6 4.4 4.1 7.9 8.5 8.5-4.4.6-7.9 4.1-8.5 8.5-.6-4.4-4.1-7.9-8.5-8.5 4.4-.6 7.9-4.1 8.5-8.5Z"/>',
    trash:
      '<path d="M4.5 7h15"/>' +
      '<path d="M9.5 7V4.5h5V7"/>' +
      '<path d="M6.5 7l.8 12.5h9.4L17.5 7"/>' +
      '<path d="M10.2 11v5M13.8 11v5"/>',
    star:
      '<path d="m12 3.8 2.45 5.1 5.6.75-4.1 3.9 1.02 5.55L12 16.4l-4.97 2.7 1.02-5.55-4.1-3.9 5.6-.75Z"/>',
    archive:
      '<rect x="3.5" y="4.5" width="17" height="4.5"/>' +
      '<path d="M5 9v10.5h14V9"/>' +
      '<path d="M9.5 13.5h5"/>',
    target:
      '<circle cx="12" cy="12" r="7.5"/>' +
      '<circle cx="12" cy="12" r="3"/>' +
      '<rect x="11" y="11" width="2" height="2" fill="currentColor" stroke="none"/>',
    note:
      '<path d="M6 4h8.5L19 8.5V20H6Z"/>' +
      '<path d="M14 4v5h5"/>' +
      '<path d="M9 12.5h6.5M9 16h4.5"/>'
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
      '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55"' +
      ' stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true">' +
      ICONS[name] + '</svg>';
  }

  global.DMIcon = DMIcon;
  global.DM_ICON_NAMES = Object.freeze(Object.keys(ICONS));
})(typeof window !== 'undefined' ? window : globalThis);
