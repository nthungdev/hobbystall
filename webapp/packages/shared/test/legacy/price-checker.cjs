/** Pure price-checker logic shared by its Apps Script endpoints, its sidebar client and Node tests. */
var PriceCheckerLogic = (function () {
  'use strict';

  var MIN_QUERY_LENGTH = 3;
  var HISTORY_SHEETS = ['Buy History', 'Sell History'];
  var FIRST_DATA_ROW = 4;
  var PRODUCT_COLUMN = 3;
  var MISSING = '—';
  var MARKET_LABEL = 'Market';

  // Headline price = first TCGplayer market price found in this order; otherwise the first market price listed.
  var VARIANT_PRIORITY = [
    'Normal',
    'Holofoil',
    'Reverse Holofoil',
    '1st Edition',
    '1st Edition Normal',
    '1st Edition Holofoil',
    'Unlimited',
    'Unlimited Normal',
    'Unlimited Holofoil',
    'Shadowless'
  ];

  // Variant names a seeded cell may carry as a " (Variant)" suffix: Trade Form variants plus VARIANT_PRIORITY.
  var SEED_VARIANT_SUFFIXES = (function () {
    var seen = {};
    return ['Normal', 'Reverse Holo', 'Holofoil', 'Poké Ball', 'Master Ball'].concat(VARIANT_PRIORITY).filter(function (v) {
      var key = v.toLowerCase();
      if (seen[key]) return false;
      seen[key] = true;
      return true;
    });
  })();
  var MAX_SEED_LENGTH = 200;

  var CURRENCY_SYMBOLS = { USD: '$' };

  var coreModule = null;
  // Resolved at call time so file load order never matters: global in Apps Script/browser, require() in Node.
  function core() {
    if (!coreModule) coreModule = typeof CoreLogic !== 'undefined' ? CoreLogic : require('./core.cjs');
    return coreModule;
  }
  function userError(message) { return core().userError(message); }
  function toNumber(value) { return core().toNumber(value); }
  function toInt(value) { return core().toInt(value); }
  function toText(value) { return core().toText(value); }
  function asArray(value) { return core().asArray(value); }
  function foldText(value) { return core().foldText(value); }

  /** True when the client should send the query (trimmed length >= 3). */
  function isQueryReady(text) {
    return toText(text).trim().length >= MIN_QUERY_LENGTH;
  }

  /** Human label for a set dropdown option. */
  function setLabel(set) {
    var label = set.name;
    if (set.code) label += ' (' + set.code + ')';
    if (set.language) label += ' · ' + set.language;
    return label;
  }

  var TCG_PRICE_FIELDS = ['market', 'low', 'mid', 'high', 'directLow'];

  function isPresent(value) {
    return value !== null && value !== undefined;
  }

  function hasAnyTcgValue(price) {
    return TCG_PRICE_FIELDS.some(function (key) { return isPresent(price[key]); });
  }

  /** True when the card carries any TCGplayer price. */
  function hasPrices(card) {
    var tcg = card && card.tcgplayer ? card.tcgplayer.prices : [];
    return tcg.some(hasAnyTcgValue);
  }

  /** Returns {variant, value} for the headline TCGplayer market price (see VARIANT_PRIORITY), or null. */
  function headlinePrice(card) {
    var prices = card && card.tcgplayer ? card.tcgplayer.prices : [];
    for (var i = 0; i < VARIANT_PRIORITY.length; i++) {
      var wanted = VARIANT_PRIORITY[i].toLowerCase();
      for (var j = 0; j < prices.length; j++) {
        if (isPresent(prices[j].market) && prices[j].variant.toLowerCase() === wanted) {
          return { variant: prices[j].variant, value: prices[j].market };
        }
      }
    }
    for (var k = 0; k < prices.length; k++) {
      if (isPresent(prices[k].market)) return { variant: prices[k].variant, value: prices[k].market };
    }
    return null;
  }

  /** Variant names with a TCGplayer price; falls back to the card's listed variants. */
  function cardVariantNames(card) {
    var prices = card && card.tcgplayer ? card.tcgplayer.prices : [];
    var names = prices.filter(hasAnyTcgValue).map(function (p) { return p.variant; });
    return names.length ? names : asArray(card && card.variants);
  }

  function uniqueSorted(values) {
    var seen = Object.create(null);
    var out = [];
    for (var i = 0; i < values.length; i++) {
      if (values[i] && !seen[values[i]]) {
        seen[values[i]] = true;
        out.push(values[i]);
      }
    }
    return out.sort(function (a, b) { return a.localeCompare(b); });
  }

  /** Distinct rarities, card types and variants across cards, for filter dropdowns. */
  function facets(cards) {
    var list = asArray(cards);
    var variants = [];
    for (var i = 0; i < list.length; i++) variants = variants.concat(cardVariantNames(list[i]));
    return {
      rarities: uniqueSorted(list.map(function (c) { return c.rarity; })),
      cardTypes: uniqueSorted(list.map(function (c) { return c.cardType; })),
      variants: uniqueSorted(variants)
    };
  }

  /** A min/max price bound: a number >= 0, else null (ignored), so the list and the filter tags agree. */
  function priceBound(value) {
    var n = toNumber(value);
    return n !== null && n >= 0 ? n : null;
  }

  /** Applies {rarity, cardType, variant, productType ('all'|'card'|'sealed'), minPrice, maxPrice}. */
  function filterCards(cards, filters) {
    var f = filters || {};
    var min = priceBound(f.minPrice);
    var max = priceBound(f.maxPrice);
    return asArray(cards).filter(function (card) {
      if (f.rarity && card.rarity !== f.rarity) return false;
      if (f.cardType && card.cardType !== f.cardType) return false;
      if (f.productType && f.productType !== 'all' && card.productType !== f.productType) return false;
      if (f.variant && cardVariantNames(card).indexOf(f.variant) === -1) return false;
      if (min !== null || max !== null) {
        var headline = headlinePrice(card);
        if (!headline) return false;
        if (min !== null && headline.value < min) return false;
        if (max !== null && headline.value > max) return false;
      }
      return true;
    });
  }

  /** Removable tags [{key, label}] for the active client-side filters, in panel order. */
  function activeFilterTags(filters) {
    var f = filters || {};
    var tags = [];
    ['rarity', 'cardType', 'variant'].forEach(function (key) {
      var value = toText(f[key]);
      if (value) tags.push({ key: key, label: value });
    });
    if (f.productType === 'card') tags.push({ key: 'productType', label: 'Cards only' });
    if (f.productType === 'sealed') tags.push({ key: 'productType', label: 'Sealed only' });
    [['minPrice', 'Min '], ['maxPrice', 'Max ']].forEach(function (pair) {
      var n = priceBound(f[pair[0]]);
      if (n !== null) tags.push({ key: pair[0], label: pair[1] + formatPrice(n, 'USD') });
    });
    return tags;
  }

  /** Natural compare: "2" < "10", "010" < "010a" < "011", "062/088" by leading number. */
  function naturalCompare(a, b) {
    var ax = foldText(a).match(/\d+|\D+/g) || [];
    var bx = foldText(b).match(/\d+|\D+/g) || [];
    for (var i = 0; i < Math.min(ax.length, bx.length); i++) {
      var aDigit = /^\d/.test(ax[i]);
      var bDigit = /^\d/.test(bx[i]);
      if (aDigit && bDigit) {
        var diff = parseInt(ax[i], 10) - parseInt(bx[i], 10);
        if (diff !== 0) return diff < 0 ? -1 : 1;
      } else if (aDigit !== bDigit) {
        return aDigit ? -1 : 1;
      } else if (ax[i] !== bx[i]) {
        return ax[i] < bx[i] ? -1 : 1;
      }
    }
    return ax.length - bx.length;
  }

  /** Returns a sorted copy; sortKey is 'relevance' | 'price-desc' | 'price-asc' | 'number' | 'name'. */
  function sortCards(cards, sortKey) {
    var list = asArray(cards).slice();
    var byName = function (a, b) {
      return a.name.localeCompare(b.name) || naturalCompare(a.number, b.number);
    };
    if (sortKey === 'name') return list.sort(byName);
    if (sortKey === 'number') {
      return list.sort(function (a, b) { return naturalCompare(a.number, b.number) || byName(a, b); });
    }
    if (sortKey === 'price-desc' || sortKey === 'price-asc') {
      var sign = sortKey === 'price-desc' ? -1 : 1;
      return list.sort(function (a, b) {
        var pa = headlinePrice(a);
        var pb = headlinePrice(b);
        if (!pa || !pb) return pa ? -1 : pb ? 1 : byName(a, b);
        return (pa.value - pb.value) * sign || byName(a, b);
      });
    }
    return list;
  }

  /** Formats a price like "$1.23", or "—" when missing. */
  function formatPrice(value, currency) {
    var n = toNumber(value);
    if (n === null) return MISSING;
    return (CURRENCY_SYMBOLS[currency] || '') + n.toFixed(2);
  }

  /** Muted line under a variant's market price: "Low $1.00 · Mid — · High $5.00". */
  function secondaryPriceLine(price) {
    var p = price || {};
    return 'Low ' + formatPrice(p.low, 'USD') + ' · Mid ' + formatPrice(p.mid, 'USD') + ' · High ' + formatPrice(p.high, 'USD');
  }

  /** Muted line below the secondary line: "Direct Low $1.00" or "Direct Low —". */
  function directLowLine(price) {
    return 'Direct Low ' + formatPrice((price || {}).directLow, 'USD');
  }

  /** Plain text placed on the clipboard for a price. */
  function priceToClipboard(value) {
    var n = toNumber(value);
    return n === null ? '' : n.toFixed(2);
  }

  var SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var ISO_DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?(?:(Z)|([+-]\d{2})(?::?(\d{2}))?)?$/i;

  /** Parses an ISO date string or Date; strings without timezone offset are treated as UTC. Returns a Date or null. */
  function parseIsoDate(value) {
    if (!value) return null;
    if (Object.prototype.toString.call(value) === '[object Date]') {
      return isNaN(value.getTime()) ? null : value;
    }
    if (typeof value !== 'string') return null;
    var s = value.trim();
    if (!s) return null;
    var m = ISO_DATETIME_RE.exec(s);
    if (!m) return null;
    var year = parseInt(m[1], 10);
    var month = parseInt(m[2], 10) - 1;
    var day = parseInt(m[3], 10);
    var hour = m[4] ? parseInt(m[4], 10) : 0;
    var min = m[5] ? parseInt(m[5], 10) : 0;
    var sec = m[6] ? parseInt(m[6], 10) : 0;
    var millis = m[7] ? parseInt(m[7].slice(0, 3).padEnd(3, '0'), 10) : 0;
    if (month < 0 || month > 11 || day < 1 || day > 31 || hour > 23 || min > 59 || sec > 59) return null;
    var utc = Date.UTC(year, month, day, hour, min, sec, millis);
    var check = new Date(utc);
    if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month || check.getUTCDate() !== day) return null;
    var offsetMinutes = 0;
    if (m[8]) {
      offsetMinutes = 0;
    } else if (m[9]) {
      var sign = m[9].charAt(0) === '-' ? -1 : 1;
      var offHours = parseInt(m[9].slice(1), 10);
      var offMins = m[10] ? parseInt(m[10], 10) : 0;
      if (offHours > 23 || offMins > 59) return null;
      offsetMinutes = sign * (offHours * 60 + offMins);
    }
    return new Date(utc - (offsetMinutes * 60 * 1000));
  }

  /** Formats a date string into local "Nov 6, 2026"; null when missing or invalid. */
  function formatPriceDate(value) {
    var date = parseIsoDate(value);
    if (!date) return null;
    var month = SHORT_MONTHS[date.getMonth()];
    var day = date.getDate();
    var year = date.getFullYear();
    return month + ' ' + day + ', ' + year;
  }

  /** Line under variant prices: "Prices as of Nov 6, 2026", or null when missing/invalid. */
  function priceAsOfLine(price) {
    if (!price) return null;
    var raw = typeof price === 'object' && Object.prototype.toString.call(price) !== '[object Date]' ? price.updatedAt : price;
    var formatted = formatPriceDate(raw);
    return formatted ? 'Prices as of ' + formatted : null;
  }

  /** Validates a price to write into a cell: finite number >= 0. */
  function validateInsertValue(value) {
    var n = typeof value === 'number' || typeof value === 'string' ? toNumber(value) : null;
    if (n === null || n < 0) throw userError('Price must be a number of 0 or more.');
    return n;
  }

  /** Cell to read for a seed: column C of a history data row, otherwise the active cell itself. */
  function resolveSeedCell(sheetName, row, column) {
    var r = toInt(row);
    var c = toInt(column);
    if (r === null || c === null || r < 1 || c < 1) throw userError('Select a cell with a card name.');
    var historyRow = HISTORY_SHEETS.indexOf(sheetName) !== -1 && r >= FIRST_DATA_ROW;
    return { row: r, column: historyRow ? PRODUCT_COLUMN : c };
  }

  /** Search text from a cell's raw and display values, without a trailing " (Variant)" suffix. */
  function cleanSeedText(value, displayText) {
    // Apps Script Dates may come from another realm, so instanceof is unreliable.
    if (typeof value === 'number' || typeof value === 'boolean' || Object.prototype.toString.call(value) === '[object Date]') {
      throw userError('Select a cell with a card name.');
    }
    var text = toText(displayText).replace(/\s+/g, ' ').trim();
    // Leading space lets a cell holding only "(Variant)" match too, leaving it empty.
    var padded = ' ' + text;
    var open = padded.lastIndexOf(' (');
    if (open !== -1 && padded.charAt(padded.length - 1) === ')') {
      var variant = padded.slice(open + 2, -1).toLowerCase();
      var known = SEED_VARIANT_SUFFIXES.some(function (v) { return v.toLowerCase() === variant; });
      if (known) text = padded.slice(0, open).trim();
    }
    if (!text) throw userError('The selected cell is empty.');
    return text.slice(0, MAX_SEED_LENGTH).trim();
  }

  return {
    MIN_QUERY_LENGTH: MIN_QUERY_LENGTH,
    HISTORY_SHEETS: HISTORY_SHEETS,
    FIRST_DATA_ROW: FIRST_DATA_ROW,
    PRODUCT_COLUMN: PRODUCT_COLUMN,
    VARIANT_PRIORITY: VARIANT_PRIORITY,
    SEED_VARIANT_SUFFIXES: SEED_VARIANT_SUFFIXES,
    MAX_SEED_LENGTH: MAX_SEED_LENGTH,
    MISSING: MISSING,
    MARKET_LABEL: MARKET_LABEL,
    isQueryReady: isQueryReady,
    setLabel: setLabel,
    hasPrices: hasPrices,
    headlinePrice: headlinePrice,
    cardVariantNames: cardVariantNames,
    facets: facets,
    filterCards: filterCards,
    activeFilterTags: activeFilterTags,
    naturalCompare: naturalCompare,
    sortCards: sortCards,
    formatPrice: formatPrice,
    secondaryPriceLine: secondaryPriceLine,
    directLowLine: directLowLine,
    priceToClipboard: priceToClipboard,
    validateInsertValue: validateInsertValue,
    resolveSeedCell: resolveSeedCell,
    cleanSeedText: cleanSeedText,
    parseIsoDate: parseIsoDate,
    formatPriceDate: formatPriceDate,
    priceAsOfLine: priceAsOfLine
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = PriceCheckerLogic;
