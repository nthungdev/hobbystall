/** Pure helpers shared by every feature and integration (server, sidebar clients and Node tests). */
var CoreLogic = (function () {
  'use strict';

  var DECIMAL_PATTERN = /^\s*-?\d+(\.\d+)?\s*$/;
  // Unsigned decimal as an HTML number input may send it: "12", "12.", ".5", "1e3".
  var AMOUNT_PATTERN = /^\+?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;
  var ISO_DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
  // Leading characters Sheets evaluates as a formula when a string is written with setValue(s).
  var FORMULA_PREFIX_PATTERN = /^[=+\-@]/;
  var MAX_AMOUNT = 1e9;

  /** Creates an Error whose message is safe to show to the user. */
  function userError(message) {
    var error = new Error(message);
    error.isUserError = true;
    return error;
  }

  /** Returns a finite number from a number or plain decimal string (no hex/exponent), else null. */
  function toNumber(value) {
    if (typeof value === 'number') return isFinite(value) ? value : null;
    if (typeof value === 'string' && DECIMAL_PATTERN.test(value)) return Number(value);
    return null;
  }

  function toInt(value) {
    var n = toNumber(value);
    return n !== null && Math.floor(n) === n ? n : null;
  }

  function toText(value) {
    if (value === null || value === undefined) return '';
    return typeof value === 'string' ? value : String(value);
  }

  function asArray(value) {
    return Array.isArray(value) ? value : [];
  }

  function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  /** Lowercases and strips diacritics for loose text matching. */
  function foldText(value) {
    var text = toText(value);
    if (typeof text.normalize === 'function') text = text.normalize('NFD');
    return text.replace(/[̀-ͯ]/g, '').toLowerCase();
  }

  /**
   * Groups feature menu items in registration order. Features without `submenu` add top-level
   * {label, handler} entries; features sharing a `submenu` name merge into one {submenu, items} entry
   * placed where that name first appears.
   */
  function menuLayout(features) {
    var entries = [];
    var groups = Object.create(null);
    asArray(features).forEach(function (feature) {
      var items = asArray(feature && feature.menuItems);
      var name = feature && feature.submenu;
      if (!name) {
        items.forEach(function (item) { entries.push({ label: item.label, handler: item.handler }); });
        return;
      }
      if (!groups[name]) {
        groups[name] = { submenu: name, items: [] };
        entries.push(groups[name]);
      }
      items.forEach(function (item) { groups[name].items.push({ label: item.label, handler: item.handler }); });
    });
    return entries;
  }

  /** True when a lowercased, trimmed header cell equals or contains any keyword. */
  function matchesKeyword(cellText, keywords) {
    return keywords.some(function (kw) { return cellText === kw || cellText.indexOf(kw) !== -1; });
  }

  /** Lowercased, trimmed text of a sheet cell value. */
  function headerText(cell) {
    return toText(cell).toLowerCase().trim();
  }

  /**
   * Adaptive header detection over the first maxRows (default 15) rows of a values grid. For each row,
   * every key of expectedKeys ({key: [keywords]}) maps to the first matching column (or -1); the row with
   * the most matched keys wins (first row on ties). Returns {headerRowIdx, indices, totalColumns}.
   */
  function detectColumns(values, expectedKeys, maxRows) {
    var data = asArray(values);
    var limit = Math.min(data.length, maxRows || 15);
    var bestRow = 0;
    var maxScore = -1;
    var bestIndices = null;
    for (var r = 0; r < limit; r++) {
      var row = asArray(data[r]).map(headerText);
      var current = {};
      var score = 0;
      for (var key in expectedKeys) {
        if (!Object.prototype.hasOwnProperty.call(expectedKeys, key)) continue;
        var keywords = expectedKeys[key];
        var idx = row.findIndex(function (cellText) { return matchesKeyword(cellText, keywords); });
        current[key] = idx;
        if (idx !== -1) score++;
      }
      if (score > maxScore) {
        maxScore = score;
        bestRow = r;
        bestIndices = current;
      }
    }
    if (!bestIndices) {
      bestIndices = {};
      for (var k in expectedKeys) {
        if (Object.prototype.hasOwnProperty.call(expectedKeys, k)) bestIndices[k] = -1;
      }
    }
    return {
      headerRowIdx: bestRow,
      indices: bestIndices,
      totalColumns: Math.max(data[bestRow] ? data[bestRow].length : 10, 10)
    };
  }

  /** Prefixes text that Sheets would evaluate as a formula with an apostrophe so it is stored as text. */
  function cellText(value) {
    var text = toText(value);
    return FORMULA_PREFIX_PATTERN.test(text) ? "'" + text : text;
  }

  /** Validates a trimmed text input of at most max characters; '' when absent unless required. */
  function readText(value, label, max, required) {
    if (value !== null && value !== undefined && typeof value !== 'string') throw userError(label + ' is invalid.');
    var text = toText(value).trim();
    if (required && !text) throw userError(label + ' is required.');
    if (text.length > max) throw userError(label + ' must be ' + max + ' characters or fewer.');
    return text;
  }

  /** Validates a number from 0 to MAX_AMOUNT (number or decimal string); null when blank unless required. */
  function readAmount(value, label, required) {
    var blank = value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
    if (blank) {
      if (required) throw userError(label + ' is required.');
      return null;
    }
    var n = null;
    if (typeof value === 'number') n = value;
    else if (typeof value === 'string' && AMOUNT_PATTERN.test(value.trim())) n = Number(value.trim());
    if (n === null || !isFinite(n) || n < 0) throw userError(label + ' must be a number of 0 or more.');
    if (n > MAX_AMOUNT) throw userError(label + ' must be ' + MAX_AMOUNT + ' or less.');
    return n;
  }

  /** True when text is "YYYY-MM-DD" naming a real Gregorian day; plain arithmetic avoids Date/timezone parsing. */
  function isCalendarDay(text) {
    if (!ISO_DAY_PATTERN.test(text)) return false;
    var year = Number(text.slice(0, 4));
    var month = Number(text.slice(5, 7));
    var day = Number(text.slice(8, 10));
    if (month < 1 || month > 12 || day < 1) return false;
    var leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    var monthDays = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return day <= monthDays[month - 1];
  }

  /** Validates an optional "YYYY-MM-DD" date (as a date input sends it); '' when blank. */
  function readIsoDay(value, label) {
    var text = readText(value, label, 10, false);
    if (text && !isCalendarDay(text)) throw userError(label + ' must be a date (YYYY-MM-DD).');
    return text;
  }

  /** Formats a Date as "YYYY-MM-DD" in the local timezone (toISOString would use UTC). */
  function localIsoDay(date) {
    var pad = function (n) { return (n < 10 ? '0' : '') + n; };
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
  }

  return {
    MAX_AMOUNT: MAX_AMOUNT,
    userError: userError,
    toNumber: toNumber,
    toInt: toInt,
    toText: toText,
    asArray: asArray,
    isObject: isObject,
    foldText: foldText,
    menuLayout: menuLayout,
    matchesKeyword: matchesKeyword,
    detectColumns: detectColumns,
    cellText: cellText,
    readText: readText,
    readAmount: readAmount,
    readIsoDay: readIsoDay,
    localIsoDay: localIsoDay
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = CoreLogic;
